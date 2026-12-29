/**
 * Synkronisering med dit eget Google Drev, så flere enheder kan bruge de samme data.
 *
 * I Drev ligger mappen "Finstate": finstate.json (nuværende data), versions/, attachments/ (bilag) og key.json.
 *
 * Alt i Drev er krypteret (AES-256-GCM) med en nøgle, der kun hører til Drev. key.json indeholder den nøgle, låst med en
 * adgangskode, brugeren vælger – den kender Google ikke. Hver enhed beholder sin egen datanøgle (local.key eller login) på
 * disken; filerne omkrypteres på vejen. Bankforbindelsen (bank.json) hører til den enkelte enhed og sendes aldrig.
 *
 * Intet overskrives stiltiende: hver udgave i Drev har en liste over sine forgængere (history). Er begge sider ændret,
 * vælger brugeren – og den fravalgte udgave gemmes altid som en automatisk version.
 */
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { newDataKey, newKdf, open, passwordKey, seal, type KdfParams, type Sealed } from './crypto.ts';
import { contentHash, decrypt, encrypt, isEmptyData, isEncrypted, md5, Mutex, readIf, revOf, safeId, saveAutoVersion, writeAtomic } from './files.ts';
import { pairingCode } from './pairing.ts';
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
  /** Nøglen til filerne i Drev (base64) – og key.json, som den ligger der. */
  key: string;
  keyText: string;
  /** Versioner og bilag: kontrolsum her og i Drev, da de sidst var ens (de er krypteret forskelligt). */
  items: Record<string, { local: string; remote: string }>;
  /** Slettet her, men endnu ikke i Drev (stier). */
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

const device = () => hostname().replace(/\.local$/, '').replace(/[^\x20-\x7e]/g, '').slice(0, 60);

interface KeyFile { finstate: 'drive-key-v1'; kdf: KdfParams; key: Sealed }

function openKey(text: string, password: string): Buffer {
  let k: KeyFile;
  try { k = JSON.parse(text) as KeyFile; } catch { throw new DriveError('Nøglefilen (key.json) i Google Drev kan ikke læses.'); }
  if (k?.finstate !== 'drive-key-v1' || !k.kdf?.salt || !k.key?.ct) throw new DriveError('Nøglefilen (key.json) i Google Drev kan ikke læses.');
  try { return open(passwordKey(password, k.kdf), k.key, 'drive-key'); } catch { throw new DriveError('Forkert adgangskode. Brug den, du valgte, da du forbandt din første enhed.', 'password'); }
}
function newKey(password: string): { key: Buffer; text: string } {
  if (password.length < 10) throw new DriveError('Adgangskoden skal være mindst 10 tegn.', 'password');
  const kdf = newKdf(), key = newDataKey();
  return { key, text: JSON.stringify({ finstate: 'drive-key-v1', kdf, key: seal(passwordKey(password, kdf), key, 'drive-key') } satisfies KeyFile) };
}

/** Det, der synkroniseres fil for fil: sti i Drev → mappe her og navnet, krypteringen er bundet til. */
const KINDS = {
  v: { dir: 'versions', aad: 'version', folder: 'vfolder' },
  a: { dir: 'attachments', aad: 'attachment', folder: 'afolder' },
} as const;
type Kind = keyof typeof KINDS;
const kindOf = (path: string) => KINDS[path[0] as Kind];
const idOf = (path: string) => path.slice(2);
const isItem = (path: string) => /^[va]:/.test(path) && safeId(idOf(path));

/** Nyeste liste pr. sti. Dubletter (to enheder oprettede samtidig): den ældste vinder – ens på alle enheder. */
function index(files: RemoteFile[]) {
  const live = new Map<string, RemoteFile>();
  const deleted = new Set<string>();
  for (const f of files) {
    if (!f.trashed) { if (!live.has(f.path)) live.set(f.path, f); } else if (f.deleted) deleted.add(f.path);
  }
  return { live, deleted };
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
  private itemFile(path: string) { return join(this.dir, kindOf(path).dir, `${idOf(path)}.json`); }
  private get driveKey() { return Buffer.from(this.state!.key, 'base64'); }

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

  /** Koden til telefonen (QR). Uden adgangskoden til Drev kan den ikke bruges. */
  async phoneCode(dek: Buffer): Promise<string | undefined> {
    const s = await this.load(dek);
    return s && pairingCode(this.driveKey, JSON.parse(s.keyText) as KeyFile, s);
  }

  async status(dek: Buffer): Promise<DriveStatus> {
    const s = await this.load(dek);
    const rev = revOf(await readIf(this.dataFile));
    if (!s) return { connected: false, rev, versionsKey: '' };
    return {
      connected: true, email: s.email, folderUrl: s.files.folder && `https://drive.google.com/drive/folders/${s.files.folder}`, lastSyncAt: s.lastSyncAt,
      error: this.error?.message, needsReconnect: this.error?.kind === 'reconnect' || undefined, conflict: this.conflict,
      rev, versionsKey: md5(JSON.stringify(Object.entries(await this.localItems('v')).sort())),
    };
  }

  /**
   * Forbind (eller forbind igen) og synkronisér. Mangler adgangskoden til Drev, forbindes der ikke endnu:
   * 'new' = Drev er tomt, vælg en · 'join' = der ligger data fra en anden enhed, brug samme adgangskode som dér.
   */
  connect(dek: Buffer, cred: Credentials, refreshToken: string, email?: string, password?: string): Promise<'connected' | 'new' | 'join'> {
    return this.queue.run(async () => {
      const old = await this.load(dek);
      const api = new DriveApi(this.fetch, cred, refreshToken);
      const remote = index(await api.list()).live.get('key');
      const access = { clientId: cred.clientId, clientSecret: cred.clientSecret, refreshToken, email };
      let next: DriveState;
      if (old && old.email === email && (!remote || remote.md5 === md5(old.keyText))) next = { ...old, ...access };
      else if (password === undefined) return remote ? 'join' : 'new';
      else {
        const text = remote && await api.download(remote.id);
        const k = text ? { key: openKey(text, password), text } : newKey(password);
        next = { ...access, files: {}, history: [], items: {}, deletes: [], key: k.key.toString('base64'), keyText: k.text };
      }
      this.state = next; this.api = api; this.saved = ''; this.conflict = undefined; this.error = undefined; this.remoteCache = undefined;
      await this.save(dek);
      await this.syncOnce(dek);
      return 'connected';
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

  /** Kaldes, når en version eller et bilag slettes her (inden for files-låsen). */
  async deleted(path: string, dek: Buffer) {
    const s = await this.load(dek);
    if (!s) return;
    if (!s.deletes.includes(path)) s.deletes.push(path);
    await this.save(dek);
  }

  private async syncOnce(dek: Buffer, keep?: 'local' | 'drive') {
    const s = this.state!;
    const api = (this.api ??= new DriveApi(this.fetch, s, s.refreshToken));
    try {
      const { live, deleted } = index(await api.list());
      for (const [path, f] of live) s.files[path] = f.id;
      await this.syncKey(api, live);
      this.conflict = undefined;
      await this.syncData(api, dek, live, keep);
      await this.syncItems(api, dek, live, deleted);
      s.lastSyncAt = new Date().toISOString();
      this.error = undefined;
    } catch (e) {
      this.error = e instanceof DriveError ? e : new DriveError(`Synkronisering fejlede (${(e as Error).message}).`);
    } finally {
      await this.save(dek);
    }
  }

  // ------------------------------------------------------------------ Filer i Drev

  private async folder(api: DriveApi, live: Map<string, RemoteFile>, path: 'folder' | 'vfolder' | 'afolder'): Promise<string> {
    const known = live.get(path) ?? await this.lookup(api, path);
    if (known) return known.id;
    const id = path === 'folder' ? await api.createFolder('Finstate', path) : await api.createFolder(path === 'vfolder' ? 'versions' : 'attachments', path, await this.folder(api, live, 'folder'));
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
    const parent = id ? '' : await this.folder(api, live, isItem(path) ? kindOf(path).folder : 'folder');
    this.state!.files[path] = await api.upload({ id, name, path, parent, text, md5: sum, device: device() });
    return sum;
  }

  // ------------------------------------------------------------------ Nøgle

  private async syncKey(api: DriveApi, live: Map<string, RemoteFile>) {
    const text = this.state!.keyText;
    const remote = live.get('key') ?? await this.lookup(api, 'key');
    if (!remote) await this.put(api, live, 'key', 'key.json', text);
    // Drev er sat op forfra fra en anden enhed: send ikke noget, den ikke kan læse.
    else if (remote.md5 !== md5(text)) throw new DriveError('Google Drev er sat op på ny fra en anden enhed – forbind igen med den adgangskode, du valgte dér.', 'reconnect');
  }

  // ------------------------------------------------------------------ Nuværende data

  private open(raw: string): { text: string; hash: string; history: string[] } {
    try {
      if (!isEncrypted(raw)) throw new Error();
      const text = decrypt(this.driveKey, raw, 'data');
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
      // Helt ny enhed: en tom opstart er ikke en ændring, der skal vælges imellem.
      const blank = !!local && s.base === undefined && isEmptyData(local.text);
      const listed = live.get('data');
      if (clean && listed?.md5 === s.base) return;

      const remote = await this.lookup(api, 'data');
      if (!remote || remote.md5 === s.base || s.history.includes(remote.md5)) {
        if (local && clean && remote?.md5 === s.base) return;
        if (local) return this.pushData(api, live, local, s.history);
        if (!remote) return;
      }

      const raw = this.remoteCache?.md5 === remote.md5 ? this.remoteCache.raw : await api.download(remote.id);
      const sum = md5(raw);
      if (sum !== remote.md5) continue; // ændret i samme øjeblik – se igen
      this.remoteCache = { md5: sum, raw };
      const theirs = this.open(raw);
      if (local && theirs.hash === local.hash) return this.agree(sum, theirs.hash, theirs.history);

      if (local && !clean && !blank && !keep && isEmptyData(theirs.text) && s.base === undefined) return this.pushData(api, live, local, [sum, ...theirs.history]);
      if (local && !clean && !blank && !keep) { this.conflict = { device: remote.device, modifiedAt: remote.modifiedAt }; return; }
      if (local && !clean && keep === 'local') {
        await saveAutoVersion(this.dir, dek, theirs.text, 'Fra Google Drev (fravalgt)', `Lavet${remote.device ? ` på ${remote.device}` : ''}, samtidig med at du ændrede data på ${device()}.`);
        return this.pushData(api, live, local, [sum, ...theirs.history, ...s.history]);
      }
      const done = await this.files.run(async () => {
        if (revOf(await readIf(this.dataFile)) !== revOf(localRaw)) return false;
        // Hent kun uden videre, når Drevs udgave bygger på vores – ellers gemmes vores først som version.
        if (local && !blank && (!clean || !theirs.history.includes(s.base!))) {
          await saveAutoVersion(this.dir, dek, local.text, `Fra ${device()} (før hentning)`, 'Gemt automatisk, fordi udgaven i Google Drev blev brugt i stedet.');
        }
        if (local) await copyFile(this.dataFile, `${this.dataFile}.bak`);
        await writeAtomic(this.dataFile, encrypt(dek, theirs.text, 'data'));
        return true;
      });
      if (done) return this.agree(sum, theirs.hash, theirs.history);
      keep = undefined; // der er nye ændringer – spørg igen i stedet for at gætte
    }
  }

  private async pushData(api: DriveApi, live: Map<string, RemoteFile>, local: { text: string; hash: string }, history: string[]) {
    const known = [...new Set(history)].slice(0, HISTORY);
    const text = JSON.stringify({ ...JSON.parse(encrypt(this.driveKey, local.text, 'data')), history: known });
    this.agree(await this.put(api, live, 'data', 'finstate.json', text), local.hash, known);
  }

  // ------------------------------------------------------------------ Versioner og bilag

  /** Filer på disken: sti → kontrolsum (kun ændrede filer læses igen). */
  private async localItems(kind: Kind): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const names = await readdir(join(this.dir, KINDS[kind].dir)).catch(() => [] as string[]);
    for (const n of names) {
      const path = `${kind}:${n.slice(0, -5)}`;
      if (!n.endsWith('.json') || !isItem(path)) continue;
      const st = await stat(this.itemFile(path)).catch(() => undefined);
      if (!st) continue;
      const sig = `${st.mtimeMs}:${st.size}:${st.ino}`;
      let c = this.md5s.get(path);
      if (c?.sig !== sig) {
        const raw = await readIf(this.itemFile(path));
        if (raw === undefined) continue;
        c = { sig, md5: md5(raw) };
        this.md5s.set(path, c);
      }
      out[path] = c.md5;
    }
    return out;
  }

  private async syncItems(api: DriveApi, dek: Buffer, live: Map<string, RemoteFile>, deleted: Set<string>) {
    const s = this.state!;
    for (const path of [...s.deletes]) {
      const f = live.get(path) ?? await this.lookup(api, path);
      if (f) await api.trash(f.id);
      live.delete(path);
      delete s.items[path]; delete s.files[path];
      s.deletes = s.deletes.filter((x) => x !== path);
    }
    const local = { ...await this.localItems('v'), ...await this.localItems('a') };
    let broken = 0;
    for (const path of new Set([...Object.keys(local), ...[...live.keys()].filter(isItem)])) {
      const f = live.get(path);
      const mine = local[path], known = s.items[path];
      const aad = `${kindOf(path).aad}:${idOf(path)}`;
      if (mine && f && known?.local === mine && known.remote === f.md5) continue;
      if (!f && deleted.has(path)) { // slettet på en anden enhed
        await this.files.run(() => rm(this.itemFile(path), { force: true }));
        delete s.items[path];
      } else if (mine && (!f || f.md5 === known?.remote)) { // ny eller omdøbt her
        const raw = await readIf(this.itemFile(path));
        if (raw === undefined) continue;
        const sent = await this.put(api, live, path, `${idOf(path)}.json`, encrypt(this.driveKey, decrypt(dek, raw, aad), aad));
        s.items[path] = { local: md5(raw), remote: sent };
        await this.save(dek); // mange store bilag: en afbrydelse skal ikke starte forfra
      } else if (f && !s.deletes.includes(path)) { // ny eller omdøbt på en anden enhed
        const raw = await api.download(f.id);
        const sum = md5(raw);
        if (mine && known?.local === mine && known.remote === sum) continue; // listen fra Drev var bagud
        let text: string;
        try { if (!isEncrypted(raw)) throw new Error(); text = decrypt(this.driveKey, raw, aad); JSON.parse(text); } catch { broken++; continue; }
        const next = encrypt(dek, text, aad);
        await this.files.run(async () => {
          if (s.deletes.includes(path)) return;
          await mkdir(join(this.dir, kindOf(path).dir), { recursive: true, mode: 0o700 });
          await writeAtomic(this.itemFile(path), next);
          s.items[path] = { local: md5(next), remote: sum };
        });
      }
    }
    if (broken) throw new DriveError(`${broken} ${broken === 1 ? 'fil' : 'filer'} i Google Drev kan ikke læses og er sprunget over.`);
  }
}
