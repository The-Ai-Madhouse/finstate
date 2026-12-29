/** Telefonens data: hentes fra Google Drev og ligger kun i hukommelsen. Koden (krypteret) og evt. nøglen huskes på telefonen. */
import { DriveApi } from '../../server/google';
import { setClientBackend } from '../store/clientStore';
import { receiveData } from '../store/store';
import { PairError, accessOf, openFile, unlockKey } from './pairing';

const CODE = 'finstate:phone:code';
/** Koden i den adresse, hjemmeskærmen åbner – den kan være ældre end den, der bruges. */
const OPENED = 'finstate:phone:opened';

export const savedCode = () => { try { return localStorage.getItem(CODE) ?? undefined; } catch { return undefined; } };

// ------------------------------------------------------------------ Nøglen huskes i IndexedDB (kan bruges, men ikke læses ud)

function store<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((ok, no) => {
    const o = indexedDB.open('finstate-phone', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('k');
    o.onerror = () => no(o.error);
    o.onsuccess = () => {
      const t = o.result.transaction('k', mode);
      const r = f(t.objectStore('k'));
      t.oncomplete = () => { ok(r.result); o.result.close(); };
      t.onerror = t.onabort = () => { no(t.error); o.result.close(); };
    };
  });
}
export const savedKey = () => store<CryptoKey | undefined>('readonly', (s) => s.get('key')).catch(() => undefined);
const forgetKey = () => store('readwrite', (s) => s.delete('key')).catch(() => {});

/** Koden i adressen, hvis den ikke er set før. */
export function newCode(fromUrl: string | undefined): string | undefined {
  if (!fromUrl) return undefined;
  try {
    if (localStorage.getItem(OPENED) === fromUrl && savedCode()) return undefined;
    localStorage.setItem(OPENED, fromUrl);
  } catch { /* privat vindue */ }
  return fromUrl;
}

/** Ny kode fra QR-koden: en husket nøgle hører til den gamle. */
export async function saveCode(code: string) {
  if (savedCode() === code) return;
  await forgetKey();
  try { localStorage.setItem(CODE, code); } catch { /* privat vindue – så huskes den ikke */ }
}
/** Lås: glem nøglen (koden bliver, så kun adgangskoden skal skrives igen). all: fjern det hele fra telefonen. */
export async function lock(all = false) {
  await forgetKey();
  if (all) try { localStorage.removeItem(CODE); localStorage.removeItem(OPENED); } catch { /* ok */ }
}

// ------------------------------------------------------------------ Data fra Drev

let api: DriveApi | undefined;
let key: CryptoKey | undefined;
let seen: string | undefined;

/** Nyeste datafil i Drev – eller undefined, når den er uændret. */
async function latest(): Promise<string | undefined> {
  if (!api || !key) throw new PairError('Finstate er låst.');
  // Samme regel som på computeren: er der to, gælder den ældste (server/drive.ts).
  const file = (await api.list()).find((f) => f.path === 'data' && !f.trashed);
  if (!file) throw new PairError('Der ligger ingen Finstate-data i dit Google Drev endnu. Tryk "Synkronisér nu" på computeren.');
  if (file.md5 && file.md5 === seen) return undefined;
  const text = await openFile(key, await api.download(file.id), 'data');
  seen = file.md5;
  return text;
}

/** Lås op med adgangskoden (eller en husket nøgle), og gør dataene klar til appen. */
export async function unlock(code: string, by: { password: string; remember: boolean } | { key: CryptoKey }): Promise<void> {
  const k = 'key' in by ? by.key : await unlockKey(code, by.password);
  const { refreshToken, ...cred } = await accessOf(code, k);
  api = new DriveApi((...a) => fetch(...a), cred, refreshToken);
  key = k; seen = undefined;
  const first = await latest();
  if ('remember' in by && by.remember) await store('readwrite', (s) => s.put(k, 'key')).catch(() => {});
  setClientBackend({
    kind: 'phone', label: 'Google Drev',
    read: async () => first ?? null,
    write: async () => {},
    listVersions: async () => [], getVersion: async () => null, putVersion: async () => {}, deleteVersion: async () => {},
  });
}

/** Er der kommet noget nyt fra computeren? */
export async function refresh(): Promise<void> {
  const text = await latest();
  if (text !== undefined) receiveData(text);
}
