/** Fælles hjælpere til datamappen: atomisk skrivning, kryptering af filer og server-lavede versioner. */
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { open, seal } from './crypto.ts';

const ENC = 'encrypted-v1';

export const exists = (p: string) => stat(p).then(() => true, () => false);
export const readIf = (p: string) => readFile(p, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e; });

export async function writeAtomic(file: string, text: string) {
  // Unikt navn, så to samtidige gemninger ikke deler samme midlertidige fil.
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${randomUUID()}`;
  await writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 });
  await rename(tmp, file);
}

/** Krypteret fil: {finstate:"encrypted-v1", iv, tag, ct}. aad binder den til sin plads (data / en bestemt version). */
export const encrypt = (dek: Buffer, text: string, aad: string) => JSON.stringify({ finstate: ENC, ...seal(dek, Buffer.from(text, 'utf8'), aad) });
export const isEncrypted = (raw: string) => { try { return (JSON.parse(raw) as { finstate?: string }).finstate === ENC; } catch { return false; } };
export function decrypt(dek: Buffer, raw: string, aad: string): string {
  const o = JSON.parse(raw) as { finstate?: string; iv: string; tag: string; ct: string };
  if (o.finstate !== ENC) return raw; // ældre ukrypteret fil (krypteres ved næste gemning)
  return open(dek, o, aad).toString('utf8');
}

export const safeId = (id: string) => /^[a-z0-9-]{1,80}$/.test(id);
export const md5 = (s: string) => createHash('md5').update(s).digest('hex');

/** Udgaven af datafilen, som browseren har indlæst ('' = ingen fil). Ny ved hver gemning. */
export const revOf = (raw?: string) => (raw === undefined ? '' : md5(raw));

/** Er regnskabsdata de samme? Valgt periode og tidsstempler tæller ikke – de må ikke ligne en ændring på en anden enhed. */
export function contentHash(text: string): string {
  const o = JSON.parse(text) as { state?: { data?: Record<string, unknown> } };
  const d = o.state?.data;
  if (!d) return md5(JSON.stringify(o));
  const { lastChangeAt: _c, lastExportAt: _e, ...settings } = (d.settings ?? {}) as Record<string, unknown>; void _c; void _e;
  const sorted = Object.fromEntries(Object.entries({ ...d, settings }).sort(([a], [b]) => (a < b ? -1 : 1)));
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

/** Er der slet ikke lavet noget endnu (en ny enhed)? */
export function isEmptyData(text: string): boolean {
  const d = (JSON.parse(text) as { state?: { data?: Record<string, unknown> } }).state?.data;
  if (!d) return true;
  const { settings: _s, version: _v, ...rest } = d; void _s; void _v;
  return Object.values(rest).every((v) => v === undefined || v === null || (typeof v === 'object' && Object.keys(v).length === 0));
}

/** Gem en datafil (klartekst fra lagringen) som automatisk version, så intet går tabt, når en anden udgave vinder. */
export async function saveAutoVersion(dir: string, dek: Buffer, text: string, name: string, note: string) {
  const data = (JSON.parse(text) as { state?: { data?: { txs?: unknown[]; categories?: unknown[]; accounts?: unknown[]; periods?: { name: string }[] } } }).state?.data;
  if (!data) return;
  const now = new Date().toISOString();
  const id = `${now.replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-auto-${randomUUID().slice(0, 8)}`;
  const summary = { txs: data.txs?.length ?? 0, categories: data.categories?.length ?? 0, accounts: data.accounts?.length ?? 0, periods: (data.periods ?? []).map((p) => p.name) };
  await mkdir(join(dir, 'versions'), { recursive: true, mode: 0o700 });
  await writeAtomic(join(dir, 'versions', `${id}.json`), encrypt(dek, JSON.stringify({ id, name, note, createdAt: now, auto: true, summary, data }), `version:${id}`));
}

/** Én ad gangen: funktionerne køres i den rækkefølge, de kommer. */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(f: () => Promise<T>): Promise<T> {
    const r = this.tail.then(f);
    this.tail = r.catch(() => {});
    return r;
  }
}
