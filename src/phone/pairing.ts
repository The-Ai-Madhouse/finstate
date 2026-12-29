/** Telefonens side af server/pairing.ts og server/files.ts: lås koden og filerne fra Drev op med browserens egen kryptering. */
import { scryptAsync } from '@noble/hashes/scrypt.js';
import type { Credentials } from '../../server/google';

type Bytes = Uint8Array<ArrayBuffer>;
const text = (s: string): Bytes => new TextEncoder().encode(s) as Bytes;

export function toBase64(b: Uint8Array): string {
  let s = '';
  // I bidder: et bilag kan være flere MB.
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromBase64 = (s: string) => bytes(s);

function bytes(b64: string): Bytes {
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class PairError extends Error {}

/** Find koden i en adresse (…#pair=…) eller i det, man har indsat. */
export function findCode(s: string): string | undefined {
  const t = s.trim();
  const code = /#pair=([\w-]+)/.exec(t)?.[1] ?? (/^[\w-]{200,}$/.test(t) ? t : undefined);
  if (!code) return undefined;
  try { const b = bytes(code); return b[0] === 1 && b.length > 120 ? code : undefined; } catch { return undefined; }
}

/** AES-256-GCM. Node og filerne har mærket (tag) for sig – browseren vil have det til sidst. */
async function open(key: CryptoKey, iv: Bytes, tag: Bytes, ct: Bytes, aad: string): Promise<Bytes> {
  const all = new Uint8Array(ct.length + tag.length);
  all.set(ct); all.set(tag, ct.length);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: text(aad) }, key, all));
}
/** Nøglen kan bruges, men ikke læses ud igen (extractable = false). */
const importKey = (raw: Bytes) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
const openFlat = (key: CryptoKey, b: Bytes, aad: string) => open(key, b.slice(0, 12), b.slice(12, 28), b.slice(28), aad);

/** Drev-nøglen ud fra adgangskoden til Drev. */
export async function unlockKey(code: string, password: string): Promise<CryptoKey> {
  const b = bytes(code);
  const [, logN, r, p] = b;
  if (logN > 17 || r > 16 || p > 4) throw new PairError('Koden kan ikke læses. Lav en ny på computeren.');
  const pw = await importKey(await scryptAsync(text(password.normalize('NFKC')), b.slice(4, 20), { N: 2 ** logN, r, p, dkLen: 32 }) as Bytes);
  try { return await importKey(await openFlat(pw, b.slice(20, 80), 'drive-key')); } catch { throw new PairError('Forkert adgangskode. Brug adgangskoden til Drev, som du valgte på computeren.'); }
}

/** Adgangen til Drev. */
export async function accessOf(code: string, key: CryptoKey): Promise<Credentials & { refreshToken: string }> {
  try {
    const [clientId, clientSecret, refreshToken] = JSON.parse(new TextDecoder().decode(await openFlat(key, bytes(code).slice(80), 'phone'))) as string[];
    return { clientId, clientSecret, refreshToken };
  } catch { throw new PairError('Koden kan ikke læses. Lav en ny på computeren.'); }
}

/** En krypteret fil fra Drev ({finstate:"encrypted-v1", iv, tag, ct}). */
export async function openFile(key: CryptoKey, raw: string, aad: string): Promise<string> {
  try {
    const o = JSON.parse(raw) as { finstate?: string; iv: string; tag: string; ct: string };
    if (o.finstate !== 'encrypted-v1') throw new Error();
    return new TextDecoder().decode(await open(key, bytes(o.iv), bytes(o.tag), bytes(o.ct), aad));
  } catch { throw new PairError('Data i Google Drev kan ikke låses op med denne kode. Lav en ny på computeren.'); }
}

/** Som encrypt() på serveren (server/files.ts), så computeren kan læse den. */
export async function sealFile(key: CryptoKey, plain: string, aad: string): Promise<{ finstate: string; iv: string; tag: string; ct: string }> {
  const b = await sealBytes(key, text(plain), aad);
  return { finstate: 'encrypted-v1', iv: toBase64(b.subarray(0, 12)), tag: toBase64(b.subarray(b.length - 16)), ct: toBase64(b.subarray(12, b.length - 16)) };
}

/** Til telefonens egen kopi: iv + indhold + mærke som rå bytes. */
export async function sealBytes(key: CryptoKey, plain: Uint8Array, aad: string): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text(aad) }, key, plain as Bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}
export async function openBytes(key: CryptoKey, b: Uint8Array, aad: string): Promise<Uint8Array> {
  const c = new Uint8Array(b);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: c.slice(0, 12), additionalData: text(aad) }, key, c.slice(12)));
}
