/**
 * Koden, der giver telefonen adgang til dit Google Drev (vises som QR-kode på computeren).
 *
 * Den indeholder adgangen til Drev krypteret med Drev-nøglen – og Drev-nøglen låst med adgangskoden til Drev (som i key.json).
 * Uden adgangskoden kan koden altså ikke bruges til noget. Læses af src/phone/pairing.ts.
 *
 * Format (base64url): version, log2(N), r, p · salt 16 · iv 12, tag 16, nøgle 32 · iv 12, tag 16, adgang (JSON)
 */
import { seal, type KdfParams, type Sealed } from './crypto.ts';

const flat = (s: Sealed) => Buffer.concat([s.iv, s.tag, s.ct].map((x) => Buffer.from(x, 'base64')));

export function pairingCode(driveKey: Buffer, keyFile: { kdf: KdfParams; key: Sealed }, access: { clientId: string; clientSecret: string; refreshToken: string }): string {
  const { salt, N, r, p } = keyFile.kdf;
  const plain = Buffer.from(JSON.stringify([access.clientId, access.clientSecret, access.refreshToken]));
  return Buffer.concat([Buffer.from([1, Math.log2(N), r, p]), Buffer.from(salt, 'base64'), flat(keyFile.key), flat(seal(driveKey, plain, 'phone'))]).toString('base64url');
}
