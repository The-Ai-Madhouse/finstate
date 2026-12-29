/**
 * Finstates server-del: krypteret lagring i en mappe på din computer.
 *
 *  · Lokalt (npm start / npm run app / Mac-appen – kun 127.0.0.1): intet login. Datanøglen ligger i local.key i datamappen
 *    (kun din bruger kan læse den). Har mappen et login (auth.json, fx fra en ældre backup), låses den op én gang med
 *    adgangskode + 2FA – derefter aldrig igen.
 *  · FINSTATE_LOGIN=on kræver login med adgangskode + 2FA.
 *
 *  · Mappe: $FINSTATE_DIR eller ~/Documents/Finstate – altid UDEN FOR projektet, så data aldrig kan havne i git.
 *  · finstate.json (data) og versions/*.json er krypteret med AES-256-GCM. Nøglen låses kun op med adgangskode + 2FA
 *    eller et gyldigt login (cookie). Ældre ukrypterede filer krypteres, når login sættes op.
 *  · Skrives atomisk (midlertidig fil + omdøbning); forrige udgave gemmes som finstate.json.bak.
 *  · Kun Finstates egen side: Host/Origin skal være 127.0.0.1/localhost – eller et navn i $FINSTATE_ALLOWED_HOSTS
 *  · Valgfrit: synkronisering med dit eget Google Drev – krypteret med en nøgle for sig (se server/drive.ts).
 */
import { fetchKommuneskat, StatbankError } from './statbank.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { copyFile, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';
import QRCode from 'qrcode';
import type { Plugin } from 'vite';
import { Auth, AuthError, SESSION_DAYS } from './auth.ts';
import { newDataKey, otpauthUri } from './crypto.ts';
import { BankError, EnableBanking, parseKey, toBankTxs, type BankConfig } from './bank.ts';
import { PriceError, fetchHistory, fetchIntraday, searchSecurities } from './prices.ts';
import { APP_COOKIE, AppLock } from './applock.ts';
import { DriveSync } from './drive.ts';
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

async function readBytes(req: IncomingMessage, max = MAX_BODY): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new Error('For stor');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}
const readBody = async (req: IncomingMessage) => (await readBytes(req)).toString('utf8');
/** Vedhæftninger (fx en lønseddel som PDF): højst 15 MB. */
const MAX_ATTACHMENT = 15 * 1024 * 1024;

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

const KEY_FILE = 'local.key';

/** Datanøglen til lokal brug (uden login) – eller undefined, hvis mappen har et login, der først skal låses op én gang. */
async function localKey(dir: string, auth: Auth): Promise<Buffer | undefined> {
  const f = join(dir, KEY_FILE);
  if (await exists(f)) return Buffer.from((await readFile(f, 'utf8')).trim(), 'base64');
  if (await auth.configured()) return undefined;
  const dek = newDataKey();
  await writeAtomic(f, dek.toString('base64'));
  await encryptExisting(dir, dek);
  return dek;
}
const saveLocalKey = (dir: string, dek: Buffer) => writeAtomic(join(dir, KEY_FILE), dek.toString('base64'));

/** Google-login i gang (kun i hukommelsen): venter på, at koden godkendes på google.com/device – og så på adgangskoden til Drev. */
interface DriveFlow extends Credentials { deviceCode: string; expires: number; token?: string; email?: string }

export interface HandlerOptions {
  /**
   * Kræv login med adgangskode + 2FA. Uden: intet login – men kun for forespørgsler til 127.0.0.1/localhost
   * (et navn fra FINSTATE_ALLOWED_HOSTS kræver altid login).
   */
  requireLogin?: boolean;
  /** Applås (Mac-appen: Touch ID / Mac-adgangskode). Standard: fra miljøet (FINSTATE_APP_LOCK). */
  appLock?: AppLock;
  /** Kun til test: et falskt Google. */
  googleFetch?: Fetch;
}

/** FINSTATE_LOGIN=on|off overstyrer standarden. */
export function loginRequired(fallback: boolean): boolean {
  const v = (process.env.FINSTATE_LOGIN ?? '').trim().toLowerCase();
  return v === 'on' || v === '1' || v === 'true' ? true : v === 'off' || v === '0' || v === 'false' ? false : fallback;
}

export function handler(root: string, opts: HandlerOptions = {}) {
  const requireLogin = opts.requireLogin ?? true;
  const auths = new Map<string, Auth>();
  const appLock = opts.appLock ?? new AppLock();
  // Bank-login i gang: state → (når banken har sendt brugeren tilbage) koden. Kun i hukommelsen, højst 15 minutter.
  const bankPending = new Map<string, { at: number; code?: string; error?: string }>();
  const drives = new Map<string, DriveSync>();
  const flows = new Map<string, DriveFlow>();
  /** Den fane, der sidst gemte – dens egne gemninger i træk er aldrig i konflikt med hinanden. */
  const lastWriter = new Map<string, { tab: string; rev: string }>();
  const googleFetch: Fetch = opts.googleFetch ?? ((...a) => fetch(...a));
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!url.pathname.startsWith('/api/')) return next();
    if (!allowed(req)) return send(res, 403, { error: 'Kun Finstate selv har adgang.' });

    // ---------------- Applås (Mac-appen): kun vinduer, der er låst op med Touch ID / Mac-adgangskode
    const appId = cookie(req, APP_COOKIE);
    if (url.pathname === '/api/app/ping' && req.method === 'GET') {
      return send(res, 200, { lock: appLock.enabled, unlocked: !appLock.enabled || appLock.touch(appId), anyUnlocked: appLock.enabled && appLock.anyUnlocked(), idleMinutes: appLock.idleMs / 60_000 });
    }
    if (appLock.enabled) {
      if (url.pathname === '/api/app/grant' && req.method === 'POST') {
        const { code } = JSON.parse(await readBody(req) || '{}') as { code?: string };
        const h = req.headers['x-finstate-launcher'];
        return appLock.grant(Array.isArray(h) ? h[0] : h, String(code ?? '')) ? send(res, 200, { ok: true }) : send(res, 403, { error: 'Nej.' });
      }
      if (url.pathname === '/api/app/unlock' && req.method === 'GET') {
        const id = appLock.redeem(url.searchParams.get('code'));
        res.statusCode = 302;
        if (id) res.setHeader('Set-Cookie', `${APP_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Strict`);
        res.setHeader('Location', id ? '/' : '/?locked=1');
        res.setHeader('Cache-Control', 'no-store');
        return res.end();
      }
      if (url.pathname === '/api/app/lock' && req.method === 'POST') {
        appLock.lock(appId);
        return send(res, 200, { ok: true }, { 'Set-Cookie': `${APP_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
      }
      // Banken sender dig tilbage hertil efter bank-login – den gemmer kun en kode (se nedenfor), ingen data.
      // Den automatiske synkronisering i baggrunden er ikke aktivitet – ellers ville Finstate aldrig låse.
      const open = url.pathname === '/api/drive/sync' ? appLock.peek(appId) : url.pathname === '/api/bank/callback' || appLock.touch(appId);
      if (!open) {
        return send(res, 401, { appLocked: true, error: 'Finstate er låst – åbn Finstate fra Dock og godkend med Touch ID eller din adgangskode.' });
      }
    }
    let dir: string;
    try { dir = storageDir(root); } catch (e) { return send(res, 500, { error: (e as Error).message }); }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const auth = auths.get(dir) ?? auths.set(dir, new Auth(dir, writeAtomic)).get(dir)!;
    const drive = drives.get(dir) ?? drives.set(dir, new DriveSync(dir, googleFetch)).get(dir)!;
    const dataFile = join(dir, 'finstate.json');
    const vdir = join(dir, 'versions');
    const ticket = cookie(req, COOKIE);
    const json = async <T,>() => JSON.parse(await readBody(req)) as T;
    // Lokalt uden login: kun når login ikke kræves OG siden er åbnet som 127.0.0.1/localhost.
    const local = !requireLogin && isLocal(req.headers.host);
    try {
      // ---------------- Bank: banken sender brugeren tilbage hertil efter login. Login-cookien følger ikke med fra en
      // anden side (SameSite=Strict), så koden gemmes kun under sin state – og byttes til en forbindelse af appen bagefter.
      if (url.pathname === '/api/bank/callback' && req.method === 'GET') {
        const state = url.searchParams.get('state') ?? '';
        const p = bankPending.get(state);
        if (!p || Date.now() - p.at > 15 * 60_000) { res.statusCode = 302; res.setHeader('Location', '/?bank=expired#/import'); return res.end(); }
        p.code = url.searchParams.get('code') ?? undefined;
        p.error = url.searchParams.get('error_description') ?? url.searchParams.get('error') ?? (p.code ? undefined : 'Banken sendte ingen kode tilbage.');
        res.statusCode = 302;
        res.setHeader('Location', `/?bank=${encodeURIComponent(state)}#/import`);
        return res.end();
      }

      // ---------------- Lokalt: intet login (en mappe med et eksisterende login låses op én gang)
      if (local && url.pathname === '/api/auth/status' && req.method === 'GET') {
        const key = await localKey(dir, auth);
        return send(res, 200, { configured: true, loggedIn: !!key, local: true, unlockOnce: !key });
      }
      if (local && url.pathname === '/api/auth/login' && req.method === 'POST') {
        const { password, code } = await json<{ password: string; code: string }>();
        const r = await auth.login(String(password ?? ''), String(code ?? ''), label(req));
        await saveLocalKey(dir, r.dek);
        return send(res, 200, { ok: true, local: true });
      }
      if (local && url.pathname.startsWith('/api/auth/') && url.pathname !== '/api/auth/recovery') return send(res, 400, { error: 'Finstate kører lokalt uden login.' });

      // ---------------- Login (åbent – men begrænset af spærring efter forkerte forsøg)
      if (url.pathname === '/api/auth/status' && req.method === 'GET') return send(res, 200, await auth.status(ticket));
      if (url.pathname === '/api/auth/setup/start' && req.method === 'POST') {
        const { password } = await json<{ password: string }>();
        // Data fra lokal brug er krypteret med local.key – det nye login skal låse samme nøgle op.
        const keyFile = join(dir, KEY_FILE);
        const existing = await exists(keyFile) ? Buffer.from((await readFile(keyFile, 'utf8')).trim(), 'base64') : undefined;
        const { setupTicket, secret } = await auth.setupStart(String(password ?? ''), existing);
        const uri = otpauthUri(secret);
        return send(res, 200, { setupTicket, secret, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
      }
      if (url.pathname === '/api/auth/setup/finish' && req.method === 'POST') {
        const { setupTicket, code } = await json<{ setupTicket: string; code: string }>();
        const r = await auth.setupFinish(String(setupTicket ?? ''), String(code ?? ''), label(req));
        await encryptExisting(dir, r.dek);
        // Med login ligger nøglen ikke længere ukrypteret i mappen.
        await rm(join(dir, KEY_FILE), { force: true });
        return send(res, 200, { recovery: r.recovery, expiresAt: r.expiresAt }, { 'Set-Cookie': sessionCookie(req, r.ticket, SESSION_DAYS * 86400) });
      }
      if (url.pathname === '/api/auth/login' && req.method === 'POST') {
        const { password, code } = await json<{ password: string; code: string }>();
        const r = await auth.login(String(password ?? ''), String(code ?? ''), label(req));
        return send(res, 200, { expiresAt: r.expiresAt, recoveryLeft: r.recoveryLeft }, { 'Set-Cookie': sessionCookie(req, r.ticket, SESSION_DAYS * 86400) });
      }
      if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
        const { everywhere } = await json<{ everywhere?: boolean }>().catch(() => ({ everywhere: false }));
        if (ticket) await auth.logout(ticket, !!everywhere);
        return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
      }

      // ---------------- Alt herunder kræver login (eller lokal brug) – og datanøglen
      const unlocked = local ? await localKey(dir, auth).then((dek) => (dek ? { dek } : undefined)) : await auth.unlock(ticket);
      if (!unlocked) return send(res, 401, { error: local ? 'Lås dine data op én gang for at fortsætte.' : 'Log ind for at fortsætte.', configured: await auth.configured() });
      const { dek } = unlocked;

      if (url.pathname === '/api/auth/recovery' && req.method === 'POST') {
        if (local) return send(res, 400, { error: 'Finstate kører lokalt uden login.' });
        return send(res, 200, { recovery: await auth.newRecovery() });
      }
      // ---------------- Google Drev (valgfrit): se server/drive.ts
      if (url.pathname === '/api/drive' && req.method === 'GET') return send(res, 200, await drive.status(dek));
      if (url.pathname === '/api/drive/sync' && req.method === 'POST') {
        const { keep } = await json<{ keep?: string }>().catch(() => ({ keep: undefined }));
        await drive.sync(dek, keep === 'local' || keep === 'drive' ? keep : undefined);
        return send(res, 200, await drive.status(dek));
      }
      if (url.pathname === '/api/drive/phone' && req.method === 'POST') {
        const code = await drive.phoneCode(dek);
        return code ? send(res, 200, { code }) : send(res, 400, { error: 'Forbind Google Drev først.' });
      }
      if (url.pathname === '/api/drive/disconnect' && req.method === 'POST') { await drive.disconnect(); return send(res, 200, { ok: true }); }
      if (url.pathname === '/api/drive/connect/start' && req.method === 'POST') {
        const b = await json<Partial<Credentials>>();
        const stored = b.clientId ? undefined : await drive.credentials(dek);
        const cred = { clientId: String(stored?.clientId ?? b.clientId ?? '').trim(), clientSecret: String(stored?.clientSecret ?? b.clientSecret ?? '').trim() };
        if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(cred.clientId)) return send(res, 400, { error: 'Klient-id\'et skal ende på .apps.googleusercontent.com.' });
        if (!cred.clientSecret) return send(res, 400, { error: 'Klienthemmeligheden mangler.' });
        const d = await startDevice(googleFetch, cred.clientId);
        for (const [k, f] of flows) if (f.expires < Date.now()) flows.delete(k);
        const flow = randomUUID();
        flows.set(flow, { ...cred, deviceCode: d.deviceCode, expires: Date.now() + d.expiresIn * 1000 });
        return send(res, 200, { flow, userCode: d.userCode, url: d.url, interval: d.interval });
      }
      if ((url.pathname === '/api/drive/connect/poll' || url.pathname === '/api/drive/connect/finish') && req.method === 'POST') {
        const b = await json<{ flow?: string; password?: string }>();
        const id = String(b.flow ?? '');
        const f = flows.get(id);
        if (!f || f.expires < Date.now()) return send(res, 400, { error: 'Forbindelsen er udløbet – start forfra.' });
        const cred = { clientId: f.clientId, clientSecret: f.clientSecret };
        if (!f.token) {
          const token = await pollDevice(googleFetch, cred, f.deviceCode);
          if (!token || token === 'slow_down') return send(res, 200, { state: 'pending', slowDown: token === 'slow_down' });
          f.token = token;
          f.email = await new DriveApi(googleFetch, cred, token).email().catch(() => undefined);
        }
        // Koden kan først bruges, når adgangskoden til Drev er på plads: 'new' = vælg en, 'join' = brug den fra den anden enhed.
        const state = await drive.connect(dek, cred, f.token, f.email, url.pathname.endsWith('finish') ? String(b.password ?? '') : undefined);
        if (state === 'connected') flows.delete(id);
        return send(res, 200, { state, email: f.email });
      }

      if (url.pathname === '/api/storage' && req.method === 'GET') {
        const has = await exists(dataFile);
        const st = has ? await stat(dataFile) : undefined;
        return send(res, 200, { dir: pretty(dir), exists: has, savedAt: st?.mtime.toISOString(), encrypted: true, local, drive: !!(await drive.credentials(dek)) });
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
          await drive.files.run(async () => { await rm(f, { force: true }); await drive.deleted(`v:${m[1]}`, dek); });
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
      // ---------------- Vedhæftninger (fx lønsedler): krypteret i attachments/<id>.json – aad binder filen til sit id
      const att = url.pathname.match(/^\/api\/attachments\/([^/]+)$/);
      if (att && safeId(att[1])) {
        const adir = join(dir, 'attachments');
        const f = join(adir, `${att[1]}.json`);
        const aad = `attachment:${att[1]}`;
        if (req.method === 'PUT') {
          const bytes = await readBytes(req, MAX_ATTACHMENT);
          if (!bytes.length) return send(res, 400, { error: 'Tom fil' });
          const type = String(req.headers['content-type'] ?? 'application/octet-stream').split(';')[0];
          await mkdir(adir, { recursive: true, mode: 0o700 });
          await writeAtomic(f, encrypt(dek, JSON.stringify({ type, data: bytes.toString('base64') }), aad));
          await drive.schedule(dek);
          return send(res, 200, { ok: true, size: bytes.length });
        }
        if (!(await exists(f))) return send(res, 404, { error: 'Vedhæftningen findes ikke' });
        if (req.method === 'GET') {
          const { type, data } = JSON.parse(decrypt(dek, await readFile(f, 'utf8'), aad)) as { type: string; data: string };
          res.statusCode = 200;
          // Kun til visning her i appen – aldrig fortolket som HTML/script.
          res.setHeader('Content-Type', type === 'application/pdf' ? 'application/pdf' : 'application/octet-stream');
          res.setHeader('Cache-Control', 'no-store');
          return res.end(Buffer.from(data, 'base64'));
        }
        if (req.method === 'DELETE') {
          await drive.files.run(async () => { await rm(f, { force: true }); await drive.deleted(`a:${att[1]}`, dek); });
          await drive.schedule(dek);
          return send(res, 200, { ok: true });
        }
      }

      // ---------------- Kurser på aktier og fonde: serveren henter dem (kun papirets navn sendes ud) – browseren gemmer dem i dine data
      if (url.pathname.startsWith('/api/prices')) {
        try {
          if (url.pathname === '/api/prices/search' && req.method === 'GET') return send(res, 200, { results: await searchSecurities(url.searchParams.get('q') ?? '') });
          if (url.pathname === '/api/prices/intraday' && req.method === 'GET') return send(res, 200, await fetchIntraday(url.searchParams.get('symbol') ?? ''));
          if (url.pathname === '/api/prices/history' && req.method === 'POST') {
            const b = await json<{ symbol?: string; from?: string }>();
            return send(res, 200, await fetchHistory(String(b.symbol ?? ''), String(b.from ?? '')));
          }
          return send(res, 404, { error: 'Ukendt' });
        } catch (e) {
          if (e instanceof PriceError) return send(res, e.status, { error: e.message });
          throw e;
        }
      }

      // ---------------- Kommune- og kirkeskatter: hentes fra Danmarks Statistik (kun årstallene sendes ud)
      if (url.pathname === '/api/rates/kommuner' && req.method === 'GET') {
        try {
          const years = (url.searchParams.get('years') ?? '').split(',').map(Number);
          return send(res, 200, await fetchKommuneskat(years));
        } catch (e) {
          if (e instanceof StatbankError) return send(res, e.status, { error: e.message });
          throw e;
        }
      }

      // ---------------- Automatisk bankimport (Enable Banking) – nøglen ligger krypteret i bank.json og sendes aldrig til browseren
      if (url.pathname.startsWith('/api/bank')) {
        const bankFile = join(dir, 'bank.json');
        const load = async (): Promise<BankConfig | undefined> => (await exists(bankFile)) ? JSON.parse(decrypt(dek, await readFile(bankFile, 'utf8'), 'bank')) as BankConfig : undefined;
        const save = (c: BankConfig) => writeAtomic(bankFile, encrypt(dek, JSON.stringify(c), 'bank'));
        const origin = `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
        const callback = `${origin}/api/bank/callback`;
        const status = (c?: BankConfig) => ({
          configured: !!c, callback, appId: c?.appId, appName: c?.appName, environment: c?.environment, redirectUrls: c?.redirectUrls ?? [],
          connections: c?.connections ?? [],
        });
        try {
          const cfg = await load();
          if (url.pathname === '/api/bank' && req.method === 'GET') return send(res, 200, status(cfg));
          if (url.pathname === '/api/bank/config' && req.method === 'PUT') {
            const b = await json<{ appId?: string; privateKey?: string }>();
            const appId = String(b.appId ?? '').trim().replace(/\.pem$/i, '');
            if (!/^[0-9a-f-]{36}$/i.test(appId)) return send(res, 400, { error: 'App-id skal være et UUID (fx navnet på .pem-filen uden ".pem").' });
            const privateKey = String(b.privateKey ?? '').trim() || cfg?.privateKey || '';
            parseKey(privateKey);
            const app = await new EnableBanking({ appId, privateKey }).application();
            const next: BankConfig = { appId, privateKey, environment: app.environment, appName: app.name, redirectUrls: app.redirect_urls ?? [], connections: cfg?.appId === appId ? cfg.connections : [] };
            await save(next);
            return send(res, 200, status(next));
          }
          if (url.pathname === '/api/bank/config' && req.method === 'DELETE') {
            for (const c of cfg?.connections ?? []) await new EnableBanking(cfg!).deleteSession(c.sessionId).catch(() => {});
            await rm(bankFile, { force: true });
            return send(res, 200, status(undefined));
          }
          if (!cfg) return send(res, 400, { error: 'Sæt bankforbindelsen op først.' });
          const eb = new EnableBanking(cfg);
          if (url.pathname === '/api/bank/aspsps' && req.method === 'GET') {
            return send(res, 200, await eb.aspsps(url.searchParams.get('country') || 'DK'));
          }
          if (url.pathname === '/api/bank/connect' && req.method === 'POST') {
            const b = await json<{ aspsp: { name: string; country: string }; psuType?: 'personal' | 'business'; days?: number; redirectUrl?: string }>();
            if (!b.aspsp?.name || !b.aspsp?.country) return send(res, 400, { error: 'Vælg en bank.' });
            for (const [k, v] of bankPending) if (Date.now() - v.at > 15 * 60_000) bankPending.delete(k);
            const state = randomUUID();
            const redirectUrl = b.redirectUrl || callback;
            const days = Math.min(Math.max(Number(b.days) || 180, 1), 180);
            const validUntil = new Date(Date.now() + days * 86400_000).toISOString();
            const r = await eb.startAuth({ aspsp: b.aspsp, redirectUrl, state, psuType: b.psuType ?? 'personal', validUntil });
            bankPending.set(state, { at: Date.now() });
            return send(res, 200, { url: r.url, state, redirectUrl });
          }
          if (url.pathname === '/api/bank/finish' && req.method === 'POST') {
            const b = await json<{ state?: string; returnedUrl?: string }>();
            let state = String(b.state ?? '');
            let code: string | undefined;
            if (b.returnedUrl) {
              // Når appen ikke kan sende brugeren tilbage hertil: adressen, banken endte på, indsættes i stedet.
              const u = new URL(String(b.returnedUrl).trim());
              const err = u.searchParams.get('error_description') ?? u.searchParams.get('error');
              if (err) return send(res, 400, { error: `Banken afviste: ${err}` });
              code = u.searchParams.get('code') ?? undefined;
              state = u.searchParams.get('state') ?? state;
            }
            const p = bankPending.get(state);
            if (!p) return send(res, 400, { error: 'Bank-login er udløbet eller ukendt – prøv at forbinde igen.' });
            if (p.error) { bankPending.delete(state); return send(res, 400, { error: `Banken afviste: ${p.error}` }); }
            code ??= p.code;
            if (!code) return send(res, 400, { error: 'Banken har ikke sendt brugeren tilbage endnu.' });
            bankPending.delete(state);
            const s = await eb.createSession(code);
            const next: BankConfig = { ...cfg, connections: [...cfg.connections.filter((c) => c.sessionId !== s.sessionId), { ...s, createdAt: new Date().toISOString() }] };
            await save(next);
            return send(res, 200, { ...status(next), added: s });
          }
          const del = url.pathname.match(/^\/api\/bank\/connections\/([^/]+)$/);
          if (del && req.method === 'DELETE') {
            await eb.deleteSession(decodeURIComponent(del[1])).catch(() => {});
            const next: BankConfig = { ...cfg, connections: cfg.connections.filter((c) => c.sessionId !== decodeURIComponent(del[1])) };
            await save(next);
            return send(res, 200, status(next));
          }
          if (url.pathname === '/api/bank/transactions' && req.method === 'POST') {
            const b = await json<{ uid: string; dateFrom: string; dateTo?: string }>();
            if (!cfg.connections.some((c) => c.accounts.some((a) => a.uid === b.uid))) return send(res, 400, { error: 'Ukendt konto – forbind banken igen.' });
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.dateFrom))) return send(res, 400, { error: 'Vælg en startdato.' });
            const [raw, balances] = await Promise.all([eb.transactions(b.uid, b.dateFrom, b.dateTo), eb.balances(b.uid).catch(() => [])]);
            return send(res, 200, { transactions: toBankTxs(raw, b.dateTo ? [] : balances) });
          }
          return send(res, 404, { error: 'Ukendt' });
        } catch (e) {
          if (e instanceof BankError) return send(res, e.status, { error: e.message });
          throw e;
        }
      }

      // Krypteret backup: hele mappen (data, versioner og login – uden aktive logins) i én fil.
      // Kan pakkes ud med scripts/unpack-backup.mjs og åbnes med samme adgangskode + 2FA – eller lokalt med local.key.
      if (url.pathname === '/api/backup' && req.method === 'GET') {
        const files: Record<string, string> = {};
        if (local && await exists(join(dir, KEY_FILE))) files[KEY_FILE] = await readFile(join(dir, KEY_FILE), 'utf8');
        const authFile = await auth.load();
        if (authFile) files['auth.json'] = JSON.stringify({ ...authFile, sessions: [], failures: undefined }, null, 2);
        if (await exists(dataFile)) files['finstate.json'] = await readFile(dataFile, 'utf8');
        if (await exists(join(dir, 'bank.json'))) files['bank.json'] = await readFile(join(dir, 'bank.json'), 'utf8');
        const adir = join(dir, 'attachments');
        if (await exists(adir)) for (const n of (await readdir(adir)).filter((x) => x.endsWith('.json'))) files[`attachments/${n}`] = await readFile(join(adir, n), 'utf8');
        if (await exists(vdir)) for (const n of (await readdir(vdir)).filter((x) => x.endsWith('.json'))) files[`versions/${n}`] = await readFile(join(vdir, n), 'utf8');
        const stamp = new Date().toISOString().slice(0, 10);
        return send(res, 200, { format: 'finstate-encrypted-backup', version: 1, createdAt: new Date().toISOString(), files },
          { 'Content-Disposition': `attachment; filename="finstate-krypteret-backup-${stamp}.json"` });
      }
      return send(res, 404, { error: 'Ukendt' });
    } catch (e) {
      if (e instanceof AuthError) return send(res, e.status, { error: e.message, retryAfter: e.retryAfter }, e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {});
      if (e instanceof DriveError) return send(res, e.kind === 'password' ? 400 : 502, { error: e.message });
      return send(res, 500, { error: (e as Error).message });
    }
  };
}

/**
 * Demo (npm run demo): serveren har ingen data. Alle /api-kald afvises, så demoen hverken kan læse eller skrive i datamappen
 * – heller ikke ved en fejl i appen.
 */
export function demoGuard(): Plugin {
  const block = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!(req.url ?? '').startsWith('/api/')) return next();
    send(res, 404, { error: 'Demo: fiktive data i browseren – serveren har ingen data.' });
  };
  return {
    name: 'finstate-demo-guard',
    configureServer(server) { server.middlewares.use(block); },
    configurePreviewServer(server) { server.middlewares.use(block); },
  };
}

/** npm start / npm run app: kører kun på din egen computer (127.0.0.1) – intet login, medmindre FINSTATE_LOGIN=on. */
export function finstateStorage(): Plugin {
  let root = process.cwd();
  const opts = (): HandlerOptions => ({ requireLogin: loginRequired(false) });
  return {
    name: 'finstate-storage',
    configResolved(c) { root = c.root; },
    configureServer(server) { server.middlewares.use(handler(root, opts())); },
    configurePreviewServer(server) { server.middlewares.use(handler(root, opts())); },
  };
}
