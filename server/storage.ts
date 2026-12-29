/**
 * Finstates server-del: login med 2FA og krypteret lagring i en mappe på computeren (eller en Raspberry Pi).
 *
 *  · Mappe: $FINSTATE_DIR eller ~/Documents/Finstate – altid UDEN FOR projektet, så data aldrig kan havne i git.
 *  · finstate.json (data) og versions/*.json er krypteret med AES-256-GCM. Nøglen låses kun op med adgangskode + 2FA
 *    eller et gyldigt login (cookie). Ældre ukrypterede filer krypteres, når login sættes op.
 *  · Skrives atomisk (midlertidig fil + omdøbning); forrige udgave gemmes som finstate.json.bak.
 *  · Kun Finstates egen side: Host/Origin skal være 127.0.0.1/localhost – eller et navn i $FINSTATE_ALLOWED_HOSTS
 *    (fx finstate.local – Pi'ens navn på hjemmenetværket).
 *  · Valgfrit: synkronisering af de krypterede filer med dit eget Google Drev (se server/drive.ts).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { copyFile, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';
import QRCode from 'qrcode';
import type { Plugin } from 'vite';
import { Auth, AuthError, SESSION_DAYS } from './auth.ts';
import { otpauthUri } from './crypto.ts';
import { DriveSync, restoreFromDrive } from './drive.ts';
import { contentHash, decrypt, encrypt, exists, isEncrypted, readIf, revOf, safeId, saveAutoVersion, writeAtomic } from './files.ts';
import { DriveApi, DriveError, pollDevice, startDevice, type Credentials, type Fetch } from './google.ts';

const MAX_BODY = 200 * 1024 * 1024;
const COOKIE = 'finstate_session';

export function storageDir(projectRoot: string): string {
  const raw = process.env.FINSTATE_DIR?.trim();
  const dir = raw ? resolve(raw.replace(/^~(?=$|\/)/, homedir())) : join(homedir(), 'Documents', 'Finstate');
  const rel = relative(resolve(projectRoot), dir);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`Datamappen (${dir}) ligger inde i projektet – vælg en mappe udenfor, så dine data aldrig kommer i git.`);
  }
  return dir;
}

const pretty = (dir: string) => dir.replace(homedir(), '~');

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new Error('For stor');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const send = (res: ServerResponse, code: number, body: unknown, headers: Record<string, string> = {}) => {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

const allowedHosts = () => (process.env.FINSTATE_ALLOWED_HOSTS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const hostOk = (h?: string) => {
  if (!h) return false;
  const name = h.toLowerCase().replace(/:\d+$/, '');
  return name === '127.0.0.1' || name === 'localhost' || allowedHosts().includes(name);
};
const isLocal = (h?: string) => !!h && /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(h);

/** Kun Finstate selv: anden Host/Origin (fx en fremmed hjemmeside eller DNS-rebinding) afvises. */
function allowed(req: IncomingMessage): boolean {
  if (!hostOk(req.headers.host)) return false;
  const origin = req.headers.origin;
  if (origin) {
    try { if (!hostOk(new URL(origin).host)) return false; } catch { return false; }
  }
  return true;
}

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/** HttpOnly (kan ikke læses af JavaScript), SameSite=Strict (følger ikke med fra andre sider), Secure ved HTTPS. */
function sessionCookie(req: IncomingMessage, ticket: string, maxAgeSec: number) {
  const secure = !isLocal(req.headers.host) || req.headers['x-forwarded-proto'] === 'https';
  return `${COOKIE}=${encodeURIComponent(ticket)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

const label = (req: IncomingMessage) => {
  const ua = req.headers['user-agent'] ?? '';
  const dev = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Ukendt enhed';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return `${dev}${br ? ` · ${br}` : ''}`;
};

/** Når login sættes op: krypter de data og versioner, der allerede ligger i mappen (fra før kryptering). */
async function encryptExisting(dir: string, dek: Buffer) {
  for (const f of [join(dir, 'finstate.json'), join(dir, 'finstate.json.bak')]) {
    if (!(await exists(f))) continue;
    const raw = await readFile(f, 'utf8');
    if (!isEncrypted(raw)) await writeAtomic(f, encrypt(dek, raw, 'data'));
  }
  const vdir = join(dir, 'versions');
  if (!(await exists(vdir))) return;
  for (const name of (await readdir(vdir)).filter((n) => n.endsWith('.json'))) {
    const f = join(vdir, name);
    const raw = await readFile(f, 'utf8');
    if (!isEncrypted(raw)) await writeAtomic(f, encrypt(dek, raw, `version:${name.slice(0, -5)}`));
  }
}

/** Google-login i gang (kun i hukommelsen): venter på, at koden godkendes på google.com/device. */
interface DriveFlow extends Credentials { deviceCode: string; expires: number }

export function handler(root: string, opts: { fetch?: Fetch } = {}) {
  const auths = new Map<string, Auth>();
  const drives = new Map<string, DriveSync>();
  const flows = new Map<string, DriveFlow>();
  /** Ny enhed hentet fra Drev før login: forbindelsen gemmes (krypteret), når man er logget ind. */
  const restored = new Map<string, { cred: Credentials; refreshToken: string; email?: string }>();
  /** Den fane, der sidst gemte – dens egne gemninger i træk er aldrig i konflikt med hinanden. */
  const lastWriter = new Map<string, { tab: string; rev: string }>();
  const googleFetch: Fetch = opts.fetch ?? ((...a) => fetch(...a));
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!url.pathname.startsWith('/api/')) return next();
    if (!allowed(req)) return send(res, 403, { error: 'Kun Finstate selv har adgang.' });
    let dir: string;
    try { dir = storageDir(root); } catch (e) { return send(res, 500, { error: (e as Error).message }); }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const auth = auths.get(dir) ?? auths.set(dir, new Auth(dir, writeAtomic)).get(dir)!;
    const drive = drives.get(dir) ?? drives.set(dir, new DriveSync(dir, googleFetch)).get(dir)!;
    const dataFile = join(dir, 'finstate.json');
    const vdir = join(dir, 'versions');
    const ticket = cookie(req, COOKIE);
    const json = async <T,>() => JSON.parse(await readBody(req)) as T;
    try {
      // ---------------- Login (åbent – men begrænset af spærring efter forkerte forsøg)
      if (url.pathname === '/api/auth/status' && req.method === 'GET') return send(res, 200, await auth.status(ticket));
      if (url.pathname === '/api/auth/setup/start' && req.method === 'POST') {
        const { password } = await json<{ password: string }>();
        const { setupTicket, secret } = await auth.setupStart(String(password ?? ''));
        const uri = otpauthUri(secret);
        return send(res, 200, { setupTicket, secret, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
      }
      if (url.pathname === '/api/auth/setup/finish' && req.method === 'POST') {
        const { setupTicket, code } = await json<{ setupTicket: string; code: string }>();
        const r = await auth.setupFinish(String(setupTicket ?? ''), String(code ?? ''), label(req));
        await encryptExisting(dir, r.dek);
        return send(res, 200, { recovery: r.recovery, expiresAt: r.expiresAt }, { 'Set-Cookie': sessionCookie(req, r.ticket, SESSION_DAYS * 86400) });
      }
      if (url.pathname === '/api/auth/login' && req.method === 'POST') {
        const { password, code } = await json<{ password: string; code: string }>();
        const r = await auth.login(String(password ?? ''), String(code ?? ''), label(req));
        const link = restored.get(dir);
        const session = link && await auth.unlock(r.ticket);
        if (link && session) { restored.delete(dir); void drive.connect(session.dek, link.cred, link.refreshToken, link.email).catch(() => {}); }
        return send(res, 200, { expiresAt: r.expiresAt, recoveryLeft: r.recoveryLeft }, { 'Set-Cookie': sessionCookie(req, r.ticket, SESSION_DAYS * 86400) });
      }
      if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
        const { everywhere } = await json<{ everywhere?: boolean }>().catch(() => ({ everywhere: false }));
        if (ticket) await auth.logout(ticket, !!everywhere);
        return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
      }

      const unlocked = await auth.unlock(ticket);

      // ---------------- Forbind Google Drev: med login – eller på en ny enhed, hvor der intet login er endnu
      if (url.pathname.startsWith('/api/drive/connect/') && req.method === 'POST' && (unlocked || !(await auth.configured()))) {
        if (!unlocked && await exists(dataFile)) return send(res, 409, { error: 'Der ligger allerede data på denne enhed – vælg en adgangskode for at beskytte dem først.' });
        if (url.pathname === '/api/drive/connect/start') {
          const b = await json<Partial<Credentials>>();
          const stored = unlocked && !b.clientId ? await drive.credentials(unlocked.dek) : undefined;
          const cred = { clientId: String(stored?.clientId ?? b.clientId ?? '').trim(), clientSecret: String(stored?.clientSecret ?? b.clientSecret ?? '').trim() };
          if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(cred.clientId)) return send(res, 400, { error: 'Klient-id\'et skal ende på .apps.googleusercontent.com.' });
          if (!cred.clientSecret) return send(res, 400, { error: 'Klienthemmeligheden mangler.' });
          const d = await startDevice(googleFetch, cred.clientId);
          for (const [k, f] of flows) if (f.expires < Date.now()) flows.delete(k);
          const flow = randomUUID();
          flows.set(flow, { ...cred, deviceCode: d.deviceCode, expires: Date.now() + d.expiresIn * 1000 });
          return send(res, 200, { flow, userCode: d.userCode, url: d.url, interval: d.interval });
        }
        if (url.pathname === '/api/drive/connect/poll') {
          const id = String((await json<{ flow: string }>()).flow ?? '');
          const f = flows.get(id);
          if (!f || f.expires < Date.now()) return send(res, 400, { error: 'Koden er udløbet – start forfra.' });
          const cred = { clientId: f.clientId, clientSecret: f.clientSecret };
          const token = await pollDevice(googleFetch, cred, f.deviceCode);
          if (!token || token === 'slow_down') return send(res, 200, { state: 'pending', slowDown: token === 'slow_down' });
          flows.delete(id);
          const api = new DriveApi(googleFetch, cred, token);
          const email = await api.email().catch(() => undefined);
          if (unlocked) {
            await drive.connect(unlocked.dek, cred, token, email);
            return send(res, 200, { state: 'connected' });
          }
          if (!(await restoreFromDrive(dir, api))) return send(res, 404, { error: `Der er ingen Finstate-data i ${email ? `Google Drev for ${email}` : 'dette Google Drev'}. Forbind først Drev på den enhed, hvor dine data ligger – med samme klient-id.` });
          restored.set(dir, { cred, refreshToken: token, email });
          return send(res, 200, { state: 'restored' });
        }
      }

      // ---------------- Alt herunder kræver login – og datanøglen fra login'et
      if (!unlocked) return send(res, 401, { error: 'Log ind for at fortsætte.', configured: await auth.configured() });
      const { dek } = unlocked;

      if (url.pathname === '/api/auth/recovery' && req.method === 'POST') {
        const recovery = await auth.newRecovery();
        await drive.schedule(dek);
        return send(res, 200, { recovery });
      }
      if (url.pathname === '/api/drive' && req.method === 'GET') return send(res, 200, await drive.status(dek));
      if (url.pathname === '/api/drive/sync' && req.method === 'POST') {
        const { keep } = await json<{ keep?: string }>().catch(() => ({ keep: undefined }));
        await drive.sync(dek, keep === 'local' || keep === 'drive' ? keep : undefined);
        return send(res, 200, await drive.status(dek));
      }
      if (url.pathname === '/api/drive/disconnect' && req.method === 'POST') { await drive.disconnect(); return send(res, 200, { ok: true }); }
      if (url.pathname === '/api/storage' && req.method === 'GET') {
        const has = await exists(dataFile);
        const st = has ? await stat(dataFile) : undefined;
        return send(res, 200, { dir: pretty(dir), exists: has, savedAt: st?.mtime.toISOString(), encrypted: true, drive: !!(await drive.credentials(dek)) });
      }
      if (url.pathname === '/api/data') {
        if (req.method === 'GET') {
          const raw = await readIf(dataFile);
          if (raw === undefined) return send(res, 404, { error: 'Ingen datafil endnu' });
          return send(res, 200, decrypt(dek, raw, 'data'), { 'X-Finstate-Rev': revOf(raw) });
        }
        if (req.method === 'PUT' || req.method === 'POST') {
          const body = await readBody(req);
          JSON.parse(body); // gem aldrig noget, der ikke er gyldig JSON
          // base: udgaven, ændringerne bygger på · tab: hvilken fane · force: brugeren har valgt sin egen · last: fanen lukkes
          const base = url.searchParams.get('base'), tab = url.searchParams.get('tab') ?? '';
          const r = await drive.files.run(async () => {
            const raw = await readIf(dataFile);
            const cur = revOf(raw);
            const w = lastWriter.get(dir);
            if (raw !== undefined && base !== null && base !== cur && !(w && w.tab === tab && w.rev === cur)) {
              const theirs = decrypt(dek, raw, 'data');
              if (contentHash(theirs) !== contentHash(body)) {
                if (url.searchParams.has('force')) await saveAutoVersion(dir, dek, theirs, 'Anden enheds ændringer (fravalgt)', 'Gemt automatisk, fordi du beholdt dine egne ændringer.');
                else if (url.searchParams.has('last')) { await saveAutoVersion(dir, dek, body, 'Ændringer, der ikke nåede med', 'Siden blev lukket, mens en anden enhed havde gemt en nyere udgave.'); return { rev: cur }; }
                else return { conflict: true, rev: cur };
              }
            }
            if (raw !== undefined) await copyFile(dataFile, `${dataFile}.bak`);
            const next = encrypt(dek, body, 'data');
            await writeAtomic(dataFile, next);
            const rev = revOf(next);
            lastWriter.set(dir, { tab, rev });
            return { rev };
          });
          if ('conflict' in r) return send(res, 409, { error: 'Data er ændret på en anden enhed siden sidst.', ...r });
          await drive.schedule(dek);
          return send(res, 200, { ok: true, savedAt: new Date().toISOString(), rev: r.rev });
        }
      }
      if (url.pathname === '/api/versions') {
        await mkdir(vdir, { recursive: true, mode: 0o700 });
        if (req.method === 'GET') {
          const files = (await readdir(vdir)).filter((f) => f.endsWith('.json'));
          const metas = await Promise.all(files.map(async (f) => {
            const v = JSON.parse(decrypt(dek, await readFile(join(vdir, f), 'utf8'), `version:${f.slice(0, -5)}`)) as Record<string, unknown>;
            const { data: _d, ...meta } = v; void _d;
            return meta;
          }));
          return send(res, 200, metas.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const v = JSON.parse(body) as { id?: string };
          if (!v.id || !safeId(v.id)) return send(res, 400, { error: 'Ugyldigt id' });
          await writeAtomic(join(vdir, `${v.id}.json`), encrypt(dek, body, `version:${v.id}`));
          await drive.schedule(dek);
          return send(res, 200, { ok: true });
        }
      }
      const m = url.pathname.match(/^\/api\/versions\/([^/]+)$/);
      if (m && safeId(m[1])) {
        const f = join(vdir, `${m[1]}.json`);
        const aad = `version:${m[1]}`;
        if (!(await exists(f))) return send(res, 404, { error: 'Versionen findes ikke' });
        if (req.method === 'GET') return send(res, 200, decrypt(dek, await readFile(f, 'utf8'), aad));
        if (req.method === 'DELETE') {
          await drive.files.run(async () => { await rm(f, { force: true }); await drive.versionDeleted(m[1], dek); });
          await drive.schedule(dek);
          return send(res, 200, { ok: true });
        }
        if (req.method === 'PATCH') {
          const patch = await json<{ name?: string; note?: string }>();
          const v = JSON.parse(decrypt(dek, await readFile(f, 'utf8'), aad)) as Record<string, unknown>;
          if (typeof patch.name === 'string' && patch.name.trim()) v.name = patch.name.trim();
          if (typeof patch.note === 'string') v.note = patch.note;
          await writeAtomic(f, encrypt(dek, JSON.stringify(v), aad));
          await drive.schedule(dek);
          return send(res, 200, { ok: true });
        }
      }
      // Krypteret backup: hele mappen (data, versioner og login – uden aktive logins) i én fil.
      // Kan pakkes ud med scripts/unpack-backup.mjs og åbnes med samme adgangskode + 2FA.
      if (url.pathname === '/api/backup' && req.method === 'GET') {
        const files: Record<string, string> = {};
        const authFile = await auth.load();
        if (authFile) files['auth.json'] = JSON.stringify({ ...authFile, sessions: [], failures: undefined }, null, 2);
        if (await exists(dataFile)) files['finstate.json'] = await readFile(dataFile, 'utf8');
        if (await exists(vdir)) for (const n of (await readdir(vdir)).filter((x) => x.endsWith('.json'))) files[`versions/${n}`] = await readFile(join(vdir, n), 'utf8');
        const stamp = new Date().toISOString().slice(0, 10);
        return send(res, 200, { format: 'finstate-encrypted-backup', version: 1, createdAt: new Date().toISOString(), files },
          { 'Content-Disposition': `attachment; filename="finstate-krypteret-backup-${stamp}.json"` });
      }
      return send(res, 404, { error: 'Ukendt' });
    } catch (e) {
      if (e instanceof AuthError) return send(res, e.status, { error: e.message, retryAfter: e.retryAfter }, e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {});
      if (e instanceof DriveError) return send(res, e.kind === 'mismatch' ? 409 : 502, { error: e.message });
      return send(res, 500, { error: (e as Error).message });
    }
  };
}

export function finstateStorage(): Plugin {
  let root = process.cwd();
  return {
    name: 'finstate-storage',
    configResolved(c) { root = c.root; },
    configureServer(server) { server.middlewares.use(handler(root)); },
    configurePreviewServer(server) { server.middlewares.use(handler(root)); },
  };
}
