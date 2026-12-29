/** Telefonens lager: koden (krypteret), evt. nøglen og en krypteret kopi af data – og forbindelsen mellem appen og synkroniseringen. */
import { DriveApi } from '../../server/google';
import { setClientBackend } from '../store/clientStore';
import { setDriveClient } from '../store/drive';
import { receiveData, saveNow, useStore } from '../store/store';
import { accessOf, unlockKey } from './pairing';
import { PhoneSync, type Db } from './sync';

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
/** En nøgle fra den første udgave kunne kun læse – så skal adgangskoden skrives én gang til. */
export const savedKey = () => store<CryptoKey | undefined>('readonly', (s) => s.get('key')).then((k) => (k?.usages.includes('encrypt') ? k : undefined)).catch(() => undefined);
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
  if (all) await store('readwrite', (s) => s.clear()).catch(() => {});
  if (all) try { localStorage.removeItem(CODE); localStorage.removeItem(OPENED); } catch { /* ok */ }
}

// ------------------------------------------------------------------ Data fra Drev

let sync: PhoneSync | undefined;
export const unsynced = () => !!sync?.dirty;

const db: Db = {
  get: (k) => store<unknown>('readonly', (s) => s.get(k)),
  set: (k, v) => store('readwrite', (s) => s.put(v, k)),
  del: (k) => store('readwrite', (s) => s.delete(k)),
};
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Lås op med adgangskoden (eller en husket nøgle), og gør dataene klar til appen. */
export async function unlock(code: string, by: { password: string; remember: boolean } | { key: CryptoKey }): Promise<void> {
  const key = 'key' in by ? by.key : await unlockKey(code, by.password);
  const { refreshToken, ...cred } = await accessOf(code, key);
  let running = false;
  const s = new PhoneSync(key, new DriveApi((...a) => fetch(...a), cred, refreshToken, true), db, {
    device: /iPhone|iPad/.exec(navigator.userAgent)?.[0] ?? 'telefonen',
    onStatus: (drive) => useStore.setState({ drive }),
    onData: (text) => { if (running) receiveData(text); },
    settle: () => (running ? saveNow() : Promise.resolve()),
  });
  // Er der en kopi på telefonen, ventes der ikke længe på nettet.
  const have = await s.load();
  const first = s.sync();
  await (have ? Promise.race([first, wait(6000)]) : first);
  if (s.text === undefined) throw new Error(s.status().error ?? 'Data kunne ikke hentes fra Google Drev.');
  if ('remember' in by && by.remember) await store('readwrite', (x) => x.put(key, 'key')).catch(() => {});
  sync = s;
  setClientBackend({
    kind: 'phone', label: 'telefonen og Google Drev',
    read: async () => { running = true; return s.text ?? null; },
    write: (text) => s.write(text),
    listVersions: () => s.listVersions(), getVersion: (id) => s.getVersion(id), putVersion: (id, text) => s.putVersion(id, text), deleteVersion: (id) => s.deleteVersion(id),
    putFile: (id, file) => s.putFile(id, file), getFile: (id) => s.getFile(id), deleteFile: (id) => s.deleteFile(id),
  });
  setDriveClient((keep) => s.sync(keep));
}
