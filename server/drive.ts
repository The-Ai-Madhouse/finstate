/**
 * Synkronisering med dit eget Google Drev, så flere enheder kan bruge de samme data.
 *
 * I Drev ligger mappen "Finstate": finstate.json (nuværende data), versions/ og auth.json (login uden aktive logins).
 * Alt er de samme krypterede filer som på disken – Google ser aldrig indholdet. Alle enheder deler adgangskode og 2FA.
 *
 * Intet overskrives stiltiende: hver udgave i Drev har en liste over sine forgængere (history). Er begge sider ændret,
 * vælger brugeren – og den fravalgte udgave gemmes altid som en automatisk version.
 */
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { AuthFile } from './auth.ts';
import { contentHash, decrypt, encrypt, isEncrypted, md5, Mutex, readIf, revOf, safeId, saveAutoVersion, writeAtomic } from './files.ts';
import { DriveApi, DriveError, type Credentials, type Fetch, type RemoteFile } from './google.ts';

const HISTORY = 200;

/** drive.json – hele filen er krypteret med datanøglen (indeholder adgangen til Drev). */
interface DriveState extends Credentials {
  refreshToken: string;
  email?: string;
  /** Vores sti → fil-id i Drev. */
  files: Record<string, string>;
  /** Kontrolsum og indhold af den udgave, denne enhed og Drev sidst var enige om – og dens forgængere. */
  base?: string;
  baseHash?: string;
  history: string[];
  authMd5?: string;
  recoverySig?: string;
  versions: Record<string, string>;
  /** Slettet her, men endnu ikke i Drev. */
  deletes: string[];
  lastSyncAt?: string;
}

export interface DriveStatus {
  connected: boolean;
  email?: string;
  folderUrl?: string;
  lastSyncAt?: string;
  error?: string;
  needsReconnect?: boolean;
  /** Ændret både her og i Drev siden sidst. */
  conflict?: { device?: string; modifiedAt?: string };
  /** Udgaven af datafilen på disken – en anden end browserens betyder "hent igen". */
  rev: string;
  /** Skifter, når listen af versioner ændres. */
  versionsKey: string;
}

/** Det login, der lægges i Drev: uden aktive logins og lokale tællere. */
const portableAuth = (a: AuthFile) => JSON.stringify({ version: a.version, createdAt: a.createdAt, kdf: a.kdf, dekByPassword: a.dekByPassword, totp: a.totp, recovery: a.recovery, sessions: [] }, null, 2);

const device = () => hostname().replace(/\.local$/, '').replace(/[^\x20-\x7e]/g, '').slice(0, 60);

function parseAuth(text: string): AuthFile {
  const bad = () => new DriveError('Login-filen i Google Drev kan ikke læses.');
  let a: AuthFile;
  try { a = JSON.parse(text) as AuthFile; } catch { throw bad(); }
  if (a?.version !== 1 || !a.kdf?.salt || !a.dekByPassword?.ct || !a.totp?.ct || !Array.isArray(a.recovery)) throw bad();
  return a;
}

/** Nyeste liste pr. sti. Dubletter (to enheder oprettede samtidig): den ældste vinder – ens på alle enheder. */
function index(files: RemoteFile[]) {
  const live = new Map<string, RemoteFile>();
  const deleted = new Set<string>();
  for (const f of files) {
    if (!f.trashed) { if (!live.has(f.path)) live.set(f.path, f); } else if (f.deleted) deleted.add(f.path);
  }
  return { live, deleted };
}

/** Ny enhed uden login: hent alt fra Drev. auth.json skrives til sidst, så en afbrudt hentning bare kan startes forfra. */
export async function restoreFromDrive(dir: string, api: DriveApi): Promise<boolean> {
  const { live } = index(await api.list());
  const auth = live.get('auth');
  if (!auth) return false;
  const a = parseAuth(await api.download(auth.id));
  const get = async (f: RemoteFile) => {
    const raw = await api.download(f.id);
    if (!isEncrypted(raw)) throw new DriveError('En fil i Google Drev kan ikke læses – intet er hentet.');
    return raw;
  };
  await mkdir(join(dir, 'versions'), { recursive: true, mode: 0o700 });
  for (const [path, f] of live) {
    const id = path.startsWith('v:') ? path.slice(2) : undefined;
    if (id && safeId(id)) await writeAtomic(join(dir, 'versions', `${id}.json`), await get(f));
  }
  const data = live.get('data');
  if (data) await writeAtomic(join(dir, 'finstate.json'), await get(data));
  await writeAtomic(join(dir, 'auth.json'), portableAuth(a));
  return true;
}

export class DriveSync {
  /** Kort lås om læs/skriv af datamappen – deles med gemning fra browseren. */
  readonly files = new Mutex();
  /** Én synkronisering ad gangen. */
  private queue = new Mutex();
  private dir: string;
  private fetch: Fetch;
  private state?: DriveState;
  private saved = '';
  private api?: DriveApi;
  private error?: DriveError;
  private conflict?: DriveStatus['conflict'];
  private timer?: ReturnType<typeof setTimeout>;
  private due = 0;
  private md5s = new Map<string, { sig: string; md5: string }>();
  private remoteCache?: { md5: string; raw: string };

  constructor(dir: string, fetch: Fetch) { this.dir = dir; this.fetch = fetch; }

  private get file() { return join(this.dir, 'drive.json'); }
  private get dataFile() { return join(this.dir, 'finstate.json'); }
  private versionFile(id: string) { return join(this.dir, 'versions', `${id}.json`); }

  private async load(dek: Buffer): Promise<DriveState | undefined> {
    if (this.state) return this.state;
    const raw = await readIf(this.file);
    if (!raw) return undefined;
    try { this.state = JSON.parse(decrypt(dek, raw, 'drive')) as DriveState; } catch { return undefined; } // fra et andet login – forbind igen
    this.saved = this.signature(this.state);
    return this.state;
  }
  private signature(s: DriveState) { return JSON.stringify({ ...s, lastSyncAt: undefined }); }
  private async save(dek: Buffer) {
    if (!this.state || this.signature(this.state) === this.saved) return;
    await writeAtomic(this.file, encrypt(dek, JSON.stringify(this.state), 'drive'));
    this.saved = this.signature(this.state);
  }

  async credentials(dek: Buffer): Promise<Credentials | undefined> { return this.load(dek); }

  async status(dek: Buffer): Promise<DriveStatus> {
    const s = await this.load(dek);
    const rev = revOf(await readIf(this.dataFile));
    if (!s) return { connected: false, rev, versionsKey: '' };
    return {
      connected: true, email: s.email, folderUrl: s.files.folder && `https://drive.google.com/drive/folders/${s.files.folder}`, lastSyncAt: s.lastSyncAt,
      error: this.error?.message, needsReconnect: this.error?.kind === 'reconnect' || undefined, conflict: this.conflict,
      rev, versionsKey: md5(JSON.stringify(Object.entries(await this.localVersions()).sort())),
    };
  }

  /** Forbind (eller forbind igen) og synkronisér. Hører Drev til et andet Finstate-login, forbindes der ikke. */
  connect(dek: Buffer, cred: Credentials, refreshToken: string, email?: string): Promise<void> {
    return this.queue.run(async () => {
      const old = await this.load(dek);
      const keep = old?.email === email ? old : undefined;
      const next: DriveState = { files: {}, history: [], versions: {}, deletes: [], ...keep, clientId: cred.clientId, clientSecret: cred.clientSecret, refreshToken, email };
      const api = new DriveApi(this.fetch, cred, refreshToken);
      try { await this.checkLogin(api, index(await api.list()).live.get('auth')); } catch (e) { if ((e as DriveError).kind === 'mismatch') throw e; }
      this.state = next; this.api = api; this.saved = ''; this.conflict = undefined;
      await this.save(dek);
      await this.syncOnce(dek);
    });
  }

  disconnect(): Promise<void> {
    return this.queue.run(async () => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = undefined; this.state = undefined; this.api = undefined; this.error = undefined; this.conflict = undefined; this.saved = '';
      await rm(this.file, { force: true });
    });
  }

  /** Synkronisér om lidt (samler hurtige ændringer) – også hvis browseren lukkes imens. */
  async schedule(dek: Buffer, delay = 3000) {
    if (!(await this.load(dek))) return;
    const now = Date.now();
    if (!this.timer) this.due = now + 20_000; // højst så længe kan nye ændringer udskyde det
    else clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.sync(dek).then(() => { if (this.error && !this.error.kind && !this.timer) void this.schedule(dek, 60_000); }).catch(() => {});
    }, Math.max(0, Math.min(delay, delay > 20_000 ? delay : this.due - now)));
    this.timer.unref();
  }

  /** Fejl kastes ikke, men står i status. keep: brugerens valg ved en konflikt. */
  sync(dek: Buffer, keep?: 'local' | 'drive'): Promise<void> {
    return this.queue.run(async () => { if (await this.load(dek)) await this.syncOnce(dek, keep); });
  }

  /** Kaldes, når en version slettes her (inden for files-låsen). */
  async versionDeleted(id: string, dek: Buffer) {
    const s = await this.load(dek);
    if (!s) return;
    if (!s.deletes.includes(id)) s.deletes.push(id);
    await this.save(dek);
  }

  private async syncOnce(dek: Buffer, keep?: 'local' | 'drive') {
    const s = this.state!;
    const api = (this.api ??= new DriveApi(this.fetch, s, s.refreshToken));
    try {
      const { live, deleted } = index(await api.list());
      for (const [path, f] of live) s.files[path] = f.id;
      await this.syncAuth(api, live);
      this.conflict = undefined;
      await this.syncData(api, dek, live, keep);
      await this.syncVersions(api, dek, live, deleted);
      s.lastSyncAt = new Date().toISOString();
      this.error = undefined;
    } catch (e) {
      this.error = e instanceof DriveError ? e : new DriveError(`Synkronisering fejlede (${(e as Error).message}).`);
    } finally {
      await this.save(dek);
    }
  }

  // ------------------------------------------------------------------ Filer i Drev

  private async folder(api: DriveApi, live: Map<string, RemoteFile>, path: 'folder' | 'vfolder'): Promise<string> {
    const known = live.get(path) ?? await this.lookup(api, path);
    if (known) return known.id;
    const id = path === 'folder' ? await api.createFolder('Finstate', path) : await api.createFolder('versions', path, await this.folder(api, live, 'folder'));
    this.state!.files[path] = id;
    return id;
  }

  /** Listen fra Drev kan være lidt bagud: spørg direkte på det id, vi kender, før noget oprettes igen. */
  private async lookup(api: DriveApi, path: string): Promise<RemoteFile | undefined> {
    const id = this.state!.files[path];
    const f = id ? await api.meta(id) : undefined;
    if (f && !f.trashed) return f;
    delete this.state!.files[path];
    return undefined;
  }

  private async put(api: DriveApi, live: Map<string, RemoteFile>, path: string, name: string, text: string): Promise<string> {
    const sum = md5(text);
    const id = (live.get(path) ?? await this.lookup(api, path))?.id;
    const parent = id ? '' : await this.folder(api, live, path.startsWith('v:') ? 'vfolder' : 'folder');
    this.state!.files[path] = await api.upload({ id, name, path, parent, text, md5: sum, device: device() });
    return sum;
  }

  // ------------------------------------------------------------------ Login

  private async checkLogin(api: DriveApi, remote?: RemoteFile) {
    if (!remote) return;
    const mine = await readIf(join(this.dir, 'auth.json'));
    const theirs = parseAuth(await api.download(remote.id));
    if (!mine || parseAuth(mine).dekByPassword.ct !== theirs.dekByPassword.ct) {
      throw new DriveError('Dette Google Drev indeholder allerede Finstate-data med et andet login. Start Finstate med en tom datamappe på denne enhed, og vælg "Hent fra Google Drev" i stedet for at oprette et nyt login.', 'mismatch');
    }
  }

  private async syncAuth(api: DriveApi, live: Map<string, RemoteFile>) {
    const s = this.state!;
    const remote = live.get('auth');
    if (remote && remote.md5 !== s.authMd5) { await this.checkLogin(api, remote); s.authMd5 = remote.md5; }
    const text = portableAuth(parseAuth((await readIf(join(this.dir, 'auth.json')))!));
    const sig = md5(text);
    // Kun når gendannelseskoderne er ændret HER siden sidst – ellers ville to enheder skiftes til at overskrive hinanden.
    if (!remote || (s.recoverySig !== undefined && s.recoverySig !== sig)) s.authMd5 = await this.put(api, live, 'auth', 'auth.json', text);
    s.recoverySig = sig;
  }

  // ------------------------------------------------------------------ Nuværende data

  private open(dek: Buffer, raw: string): { text: string; hash: string; history: string[] } {
    try {
      const text = decrypt(dek, raw, 'data');
      const h = (JSON.parse(raw) as { history?: unknown }).history;
      return { text, hash: contentHash(text), history: Array.isArray(h) ? h.filter((x): x is string => typeof x === 'string') : [] };
    } catch { throw new DriveError('Datafilen i Google Drev kan ikke låses op eller er beskadiget. Dine data her er ikke rørt.'); }
  }

  private agree(sum: string, hash: string, history: string[]) {
    const s = this.state!;
    s.base = sum; s.baseHash = hash;
    s.history = [...new Set([sum, ...history])].slice(0, HISTORY);
  }

  private async syncData(api: DriveApi, dek: Buffer, live: Map<string, RemoteFile>, keep?: 'local' | 'drive') {
    const s = this.state!;
    // Gentages, hvis browseren gemmer noget nyt, mens vi henter.
    for (let i = 0; i < 5; i++) {
      const localRaw = await readIf(this.dataFile);
      const local = localRaw === undefined ? undefined : (() => { const text = decrypt(dek, localRaw, 'data'); return { text, hash: contentHash(text) }; })();
      const clean = !!local && s.base !== undefined && local.hash === s.baseHash;
      const listed = live.get('data');
      if (clean && listed?.md5 === s.base) return;

      const remote = await this.lookup(api, 'data');
      if (!remote || remote.md5 === s.base || s.history.includes(remote.md5)) {
        if (local && clean && remote?.md5 === s.base) return;
        if (local) return this.pushData(api, dek, live, local, s.history);
        if (!remote) return;
      }

      const raw = this.remoteCache?.md5 === remote.md5 ? this.remoteCache.raw : await api.download(remote.id);
      const sum = md5(raw);
      if (sum !== remote.md5) continue; // ændret i samme øjeblik – se igen
      this.remoteCache = { md5: sum, raw };
      const theirs = this.open(dek, raw);
      if (local && theirs.hash === local.hash) return this.agree(sum, theirs.hash, theirs.history);

      if (local && !clean && !keep) { this.conflict = { device: remote.device, modifiedAt: remote.modifiedAt }; return; }
      if (local && !clean && keep === 'local') {
        await saveAutoVersion(this.dir, dek, theirs.text, 'Fra Google Drev (fravalgt)', `Lavet${remote.device ? ` på ${remote.device}` : ''}, samtidig med at du ændrede data på ${device()}.`);
        return this.pushData(api, dek, live, local, [sum, ...theirs.history, ...s.history]);
      }
      const done = await this.files.run(async () => {
        if (revOf(await readIf(this.dataFile)) !== revOf(localRaw)) return false;
        // Hent kun uden videre, når Drevs udgave bygger på vores – ellers gemmes vores først som version.
        if (local && (!clean || !theirs.history.includes(s.base!))) {
          await saveAutoVersion(this.dir, dek, local.text, `Fra ${device()} (før hentning)`, 'Gemt automatisk, fordi udgaven i Google Drev blev brugt i stedet.');
        }
        if (local) await copyFile(this.dataFile, `${this.dataFile}.bak`);
        await writeAtomic(this.dataFile, raw);
        return true;
      });
      if (done) return this.agree(sum, theirs.hash, theirs.history);
      keep = undefined; // der er nye ændringer – spørg igen i stedet for at gætte
    }
  }

  private async pushData(api: DriveApi, dek: Buffer, live: Map<string, RemoteFile>, local: { text: string; hash: string }, history: string[]) {
    const known = [...new Set(history)].slice(0, HISTORY);
    const text = JSON.stringify({ ...JSON.parse(encrypt(dek, local.text, 'data')), history: known });
    this.agree(await this.put(api, live, 'data', 'finstate.json', text), local.hash, known);
  }

  // ------------------------------------------------------------------ Versioner

  /** Versioner på disken: id → kontrolsum (kun ændrede filer læses igen). */
  private async localVersions(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const names = await readdir(join(this.dir, 'versions')).catch(() => [] as string[]);
    for (const n of names) {
      const id = n.slice(0, -5);
      if (!n.endsWith('.json') || !safeId(id)) continue;
      const st = await stat(this.versionFile(id)).catch(() => undefined);
      if (!st) continue;
      const sig = `${st.mtimeMs}:${st.size}:${st.ino}`;
      let c = this.md5s.get(id);
      if (c?.sig !== sig) {
        const raw = await readIf(this.versionFile(id));
        if (raw === undefined) continue;
        c = { sig, md5: md5(raw) };
        this.md5s.set(id, c);
      }
      out[id] = c.md5;
    }
    return out;
  }

  private async syncVersions(api: DriveApi, dek: Buffer, live: Map<string, RemoteFile>, deleted: Set<string>) {
    const s = this.state!;
    for (const id of [...s.deletes]) {
      const f = live.get(`v:${id}`) ?? await this.lookup(api, `v:${id}`);
      if (f) await api.trash(f.id);
      live.delete(`v:${id}`);
      delete s.versions[id]; delete s.files[`v:${id}`];
      s.deletes = s.deletes.filter((x) => x !== id);
    }
    const local = await this.localVersions();
    const remoteIds = [...live.keys()].filter((p) => p.startsWith('v:')).map((p) => p.slice(2)).filter(safeId);
    let broken = 0;
    for (const id of new Set([...Object.keys(local), ...remoteIds])) {
      const f = live.get(`v:${id}`);
      const mine = local[id];
      if (!f && deleted.has(`v:${id}`)) { // slettet på en anden enhed
        await this.files.run(() => rm(this.versionFile(id), { force: true }));
        delete s.versions[id];
      } else if (mine && f?.md5 === mine) {
        s.versions[id] = mine;
      } else if (mine && (!f || f.md5 === s.versions[id])) { // ny eller omdøbt her
        const raw = await readIf(this.versionFile(id));
        if (raw === undefined) continue;
        s.versions[id] = await this.put(api, live, `v:${id}`, `${id}.json`, raw);
      } else if (f && !s.deletes.includes(id)) { // ny eller omdøbt på en anden enhed
        const raw = await api.download(f.id);
        try { JSON.parse(decrypt(dek, raw, `version:${id}`)); } catch { broken++; continue; }
        await this.files.run(async () => {
          if (s.deletes.includes(id)) return;
          await mkdir(join(this.dir, 'versions'), { recursive: true, mode: 0o700 });
          await writeAtomic(this.versionFile(id), raw);
        });
        s.versions[id] = md5(raw);
      }
    }
    if (broken) throw new DriveError(`${broken} ${broken === 1 ? 'version' : 'versioner'} i Google Drev kan ikke læses og er sprunget over.`);
  }
}
