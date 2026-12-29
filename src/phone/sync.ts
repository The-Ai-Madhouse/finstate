/**
 * Telefonens synkronisering med Google Drev – samme regler som på computeren (server/drive.ts), men uden server:
 *
 *  · Data ligger også krypteret på telefonen (IndexedDB), så ændringer uden net ikke går tabt.
 *  · Intet overskrives stiltiende: hver udgave har en liste over sine forgængere (history). Er begge sider ændret, vælger
 *    brugeren, og den fravalgte udgave gemmes altid som en automatisk version.
 *  · Versioner og bilag hentes først, når de skal bruges.
 */
import { md5 as md5Bytes } from '@noble/hashes/legacy.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { DriveStatus } from '../../server/drive';
import { DriveError, type DriveApi, type RemoteFile } from '../../server/google';
import { emptyData } from '../domain/defaults';
import { versionSummary } from '../domain/diff';
import type { AppData } from '../domain/types';
import { PairError, fromBase64, openBytes, openFile, sealBytes, sealFile, toBase64 } from './pairing';

const HISTORY = 200;
const md5 = (s: string) => bytesToHex(md5Bytes(utf8ToBytes(s)));

/** Lille nøgle/værdi-lager på telefonen (IndexedDB – i test et Map). */
export interface Db { get(k: string): Promise<unknown>; set(k: string, v: unknown): Promise<unknown>; del(k: string): Promise<unknown> }

/** Data her, og den udgave i Drev de bygger på. */
interface Local { text: string; base?: string; baseHash?: string; history: string[] }
type Saved = Omit<Local, 'text'> & { sealed: Uint8Array };
type VersionInfo = Record<string, unknown> & { id: string };

/** Regnskabsdata uden valgt periode og tidsstempler – de må ikke ligne en ændring (som contentHash på serveren). */
function contentHash(text: string): string {
  const d = (JSON.parse(text) as { state?: { data?: Record<string, unknown> } }).state?.data;
  if (!d) return md5(text);
  const { lastChangeAt: _c, lastExportAt: _e, ...settings } = (d.settings ?? {}) as Record<string, unknown>; void _c; void _e;
  return md5(JSON.stringify(Object.fromEntries(Object.entries({ ...d, settings }).sort(([a], [b]) => (a < b ? -1 : 1)))));
}

const KIND = { v: { aad: 'version', folder: 'vfolder', name: 'versions' }, a: { aad: 'attachment', folder: 'afolder', name: 'attachments' } } as const;
type Kind = keyof typeof KIND;
const aadOf = (path: string) => `${KIND[path[0] as Kind].aad}:${path.slice(2)}`;

export interface PhoneSyncOptions {
  device?: string;
  onStatus?: (s: DriveStatus) => void;
  /** Drevs udgave blev taget i brug. */
  onData?: (text: string) => void;
  /** Vent, til det, der er rettet på skærmen, er skrevet hertil. */
  settle?: () => Promise<unknown>;
}

export class PhoneSync {
  private key: CryptoKey;
  private api: DriveApi;
  private db: Db;
  private opts: PhoneSyncOptions;
  private local?: Local;
  private live = new Map<string, RemoteFile>();
  private ids = new Map<string, string>();
  private queue: Promise<unknown> = Promise.resolve();
  private saving: Promise<unknown> = Promise.resolve();
  private error?: DriveError | Error;
  private conflict?: DriveStatus['conflict'];
  private lastSyncAt?: string;

  constructor(key: CryptoKey, api: DriveApi, db: Db, opts: PhoneSyncOptions = {}) { this.key = key; this.api = api; this.db = db; this.opts = opts; }

  /** Kopien på telefonen. false: der er ingen (eller den hører til en anden kode). */
  async load(): Promise<boolean> {
    const s = (await this.db.get('local')) as Saved | undefined;
    if (!s) return false;
    try {
      const { sealed, ...rest } = s;
      this.local = { ...rest, text: new TextDecoder().decode(await openBytes(this.key, sealed, 'phone-local')) };
      return true;
    } catch { return false; }
  }
  get text() { return this.local?.text; }
  /** Er der ændringer her, som ikke er i Drev endnu? */
  get dirty() { return !!this.local && (this.local.base === undefined || contentHash(this.local.text) !== this.local.baseHash); }

  /** Skriv kopien på telefonen – én ad gangen, altid den nyeste. */
  private persist(): Promise<unknown> {
    const run = async () => {
      if (!this.local) return;
      const { text, ...rest } = this.local;
      await this.db.set('local', { ...rest, sealed: await sealBytes(this.key, utf8ToBytes(text), 'phone-local') } satisfies Saved);
    };
    return (this.saving = this.saving.catch(() => {}).then(run));
  }

  /** Gem data fra appen (sendes til Drev ved næste synkronisering). */
  async write(text: string) {
    JSON.parse(text);
    this.local = { history: [], ...this.local, text };
    await this.persist();
  }

  private run<T>(f: () => Promise<T>): Promise<T> {
    const r = this.queue.then(f);
    this.queue = r.catch(() => {});
    return r;
  }

  status(): DriveStatus {
    const folder = this.live.get('folder')?.id;
    return {
      connected: true, folderUrl: folder && `https://drive.google.com/drive/folders/${folder}`, lastSyncAt: this.lastSyncAt,
      error: this.error?.message, needsReconnect: (this.error instanceof DriveError && this.error.kind === 'reconnect') || undefined,
      conflict: this.conflict, rev: this.local?.base ?? '',
      versionsKey: [...this.live].filter(([p]) => p.startsWith('v:')).map(([p, f]) => p + f.md5).sort().join(),
    };
  }

  private async list() {
    const live = new Map<string, RemoteFile>();
    // Dubletter: den ældste vinder – ens på alle enheder.
    for (const f of await this.api.list()) if (!f.trashed && !live.has(f.path)) live.set(f.path, f);
    this.live = live;
    for (const [p, f] of live) this.ids.set(p, f.id);
  }

  /** Fejl kastes ikke, men står i status. keep: brugerens valg ved en konflikt. */
  sync(keep?: 'local' | 'drive'): Promise<void> {
    return this.run(async () => {
      try {
        await this.list();
        this.conflict = undefined;
        await this.syncData(keep);
        this.lastSyncAt = new Date().toISOString();
        this.error = undefined;
      } catch (e) { this.error = e as Error; }
      this.opts.onStatus?.(this.status());
    });
  }

  // ------------------------------------------------------------------ Nuværende data

  private agree(sum: string, hash: string, history: string[]) {
    this.local = { ...this.local!, base: sum, baseHash: hash, history: [...new Set([sum, ...history])].slice(0, HISTORY) };
  }

  private async syncData(keep?: 'local' | 'drive') {
    for (let i = 0; i < 6; i++) {
      const mine = this.local;
      const hash = mine && contentHash(mine.text);
      const clean = !!mine && mine.base !== undefined && hash === mine.baseHash;
      // Listen fra Drev kan være lidt bagud: spørg direkte på filen.
      const id = this.live.get('data')?.id ?? this.ids.get('data');
      let remote = id ? await this.api.meta(id) : undefined;
      if (remote?.trashed) remote = undefined;
      if (!remote) {
        if (!mine) throw new PairError('Der ligger ingen Finstate-data i dit Google Drev endnu. Tryk "Synkronisér nu" på computeren.');
        this.live.delete('data'); this.ids.delete('data');
        return this.push(mine, hash!, mine.history);
      }
      if (mine && remote.md5 === mine.base) return clean ? undefined : this.push(mine, hash!, mine.history);
      if (mine && mine.history.includes(remote.md5)) return this.push(mine, hash!, mine.history);

      const raw = await this.api.download(remote.id);
      const sum = md5(raw);
      if (sum !== remote.md5) continue; // ændret i samme øjeblik – se igen
      const text = await openFile(this.key, raw, 'data');
      const h = (JSON.parse(raw) as { history?: unknown }).history;
      const theirs = { text, hash: contentHash(text), history: Array.isArray(h) ? h.filter((x): x is string => typeof x === 'string') : [] };

      if (mine && theirs.hash === hash) { this.agree(sum, theirs.hash, theirs.history); return void await this.persist(); }
      if (mine && !clean && !keep) { this.conflict = { device: remote.device, modifiedAt: remote.modifiedAt }; return; }
      if (mine && !clean && keep === 'local') {
        await this.autoVersion(theirs.text, 'Fra Google Drev (fravalgt)', `Lavet${remote.device ? ` på ${remote.device}` : ''}, samtidig med at du ændrede data på telefonen.`);
        return this.push(mine, hash!, [sum, ...theirs.history, ...mine.history]);
      }
      // Hent kun uden videre, når Drevs udgave bygger på vores – ellers gemmes vores først som version.
      if (mine && (!clean || !theirs.history.includes(mine.base!))) {
        await this.autoVersion(mine.text, 'Fra telefonen (før hentning)', 'Gemt automatisk, fordi udgaven i Google Drev blev brugt i stedet.');
      }
      await this.opts.settle?.();
      if (mine && contentHash(this.local!.text) !== hash) { keep = undefined; continue; } // rettet imens – vurdér igen
      this.local = { text, history: [] };
      this.agree(sum, theirs.hash, theirs.history);
      this.opts.onData?.(text);
      return void await this.persist();
    }
    throw new DriveError('Data ændrer sig hele tiden i Google Drev. Prøver igen automatisk.');
  }

  private async push(mine: Local, hash: string, history: string[]) {
    const known = [...new Set(history)].slice(0, HISTORY);
    const text = JSON.stringify({ ...await sealFile(this.key, mine.text, 'data'), history: known });
    this.agree(await this.put('data', 'finstate.json', text), hash, known);
    await this.persist();
  }

  // ------------------------------------------------------------------ Filer i Drev

  private async folder(path: 'folder' | 'vfolder' | 'afolder', name: string): Promise<string> {
    const known = this.live.get(path)?.id ?? this.ids.get(path);
    if (known) return known;
    const id = await this.api.createFolder(name, path, path === 'folder' ? undefined : await this.folder('folder', 'Finstate'));
    this.ids.set(path, id);
    return id;
  }

  private async put(path: string, name: string, text: string): Promise<string> {
    const sum = md5(text);
    const id = this.live.get(path)?.id ?? this.ids.get(path);
    const k = KIND[path[0] as Kind];
    const parent = id ? '' : path[1] === ':' ? await this.folder(k.folder, k.name) : await this.folder('folder', 'Finstate');
    const device = this.opts.device ?? 'telefonen';
    const done = await this.api.upload({ id, name, path, parent, text, md5: sum, device });
    this.ids.set(path, done);
    this.live.set(path, { id: done, path, md5: sum, modifiedAt: new Date().toISOString(), trashed: false, deleted: false, device });
    return sum;
  }

  private async find(path: string): Promise<RemoteFile | undefined> {
    if (!this.live.has(path)) await this.list();
    return this.live.get(path);
  }

  private putItem = async (path: string, text: string) => { await this.put(path, `${path.slice(2)}.json`, JSON.stringify(await sealFile(this.key, text, aadOf(path)))); };

  private async getItem(path: string): Promise<string | null> {
    const f = await this.find(path);
    return f ? openFile(this.key, await this.api.download(f.id), aadOf(path)) : null;
  }

  private async deleteItem(path: string) {
    const f = await this.find(path);
    if (f) await this.api.trash(f.id);
    this.live.delete(path); this.ids.delete(path);
  }

  // ------------------------------------------------------------------ Versioner

  /** Oplysninger om versionerne (uden data). Hver fil hentes kun én gang – derefter huskes de krypteret. */
  listVersions(): Promise<string[]> {
    return this.run(async () => {
      await this.list();
      const files = [...this.live].filter(([p]) => p.startsWith('v:'));
      type Cache = Record<string, { md5: string; info: VersionInfo }>;
      const old = await this.readCache<Cache>('versions') ?? {};
      const next: Cache = {};
      const todo = files.filter(([p, f]) => { if (old[p]?.md5 === f.md5) next[p] = old[p]; return !next[p]; });
      const worker = async () => {
        for (let job = todo.pop(); job; job = todo.pop()) {
          const [p, f] = job;
          const raw = await this.api.download(f.id);
          try {
            const { data: _d, ...info } = JSON.parse(await openFile(this.key, raw, aadOf(p))) as VersionInfo; void _d;
            next[p] = { md5: md5(raw), info: info as VersionInfo };
          } catch { /* kan ikke læses – springes over */ }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      await this.writeCache('versions', next);
      return Object.values(next).map((x) => JSON.stringify(x.info));
    });
  }
  getVersion(id: string) { return this.run(() => this.getItem(`v:${id}`)); }
  putVersion(id: string, text: string) { return this.run(() => this.putItem(`v:${id}`, text)).then(() => this.opts.onStatus?.(this.status())); }
  deleteVersion(id: string) { return this.run(() => this.deleteItem(`v:${id}`)).then(() => this.opts.onStatus?.(this.status())); }

  /** Inde i en synkronisering (køen er allerede taget). */
  private async autoVersion(text: string, name: string, note: string) {
    const data = (JSON.parse(text) as { state?: { data?: AppData } }).state?.data;
    if (!data) return;
    const now = new Date().toISOString();
    const id = `${now.replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-auto-${crypto.randomUUID().slice(0, 8)}`;
    await this.putItem(`v:${id}`, JSON.stringify({ id, name, note, createdAt: now, auto: true, summary: versionSummary({ ...emptyData(), ...data }), data }));
  }

  private async readCache<T>(k: string): Promise<T | undefined> {
    const b = (await this.db.get(k)) as Uint8Array | undefined;
    if (!b) return undefined;
    try { return JSON.parse(new TextDecoder().decode(await openBytes(this.key, b, `phone-${k}`))) as T; } catch { return undefined; }
  }
  private async writeCache(k: string, v: unknown) { await this.db.set(k, await sealBytes(this.key, utf8ToBytes(JSON.stringify(v)), `phone-${k}`)); }

  // ------------------------------------------------------------------ Bilag

  putFile(id: string, file: Blob) {
    return this.run(async () => {
      const data = toBase64(new Uint8Array(await file.arrayBuffer()));
      await this.putItem(`a:${id}`, JSON.stringify({ type: file.type || 'application/octet-stream', data }));
    });
  }
  getFile(id: string): Promise<Blob | null> {
    return this.run(async () => {
      const t = await this.getItem(`a:${id}`);
      if (t === null) return null;
      const { type, data } = JSON.parse(t) as { type: string; data: string };
      return new Blob([fromBase64(data)], { type });
    });
  }
  deleteFile(id: string) { return this.run(() => this.deleteItem(`a:${id}`)); }
}
