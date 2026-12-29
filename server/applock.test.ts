import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppLock } from './applock.ts';
import { handler } from './storage.ts';

const TOKEN = 'a'.repeat(64);
const CODE = 'c0ffee'.repeat(8);

describe('applås (Mac-appen: Touch ID / Mac-adgangskode)', () => {
  let dir: string;
  let server: Server;
  let base: string;
  let now = 1_000_000;
  const lock = new AppLock({ FINSTATE_APP_LOCK: '1', FINSTATE_APP_TOKEN: TOKEN, FINSTATE_LOCK_MINUTES: '15' }, () => now);
  const keep = process.env.FINSTATE_DIR;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'finstate-lock-'));
    process.env.FINSTATE_DIR = dir;
    const h = handler('/tmp/finstate-projekt-test', { requireLogin: false, appLock: lock });
    server = createServer((req, res) => h(req, res, () => { res.statusCode = 404; res.end(); }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await rm(dir, { recursive: true, force: true });
    if (keep === undefined) delete process.env.FINSTATE_DIR; else process.env.FINSTATE_DIR = keep;
  });
  const call = (path: string, init: RequestInit & { cookie?: string } = {}) =>
    fetch(base + path, { redirect: 'manual', ...init, headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>), ...(init.cookie ? { Cookie: init.cookie } : {}) } });
  const grant = (token: string, code = CODE) => call('/api/app/grant', { method: 'POST', headers: { 'X-Finstate-Launcher': token }, body: JSON.stringify({ code }) });

  it('er låst: intet kan læses uden oplåsning – kun ping og bankens tilbagevenden svarer', async () => {
    expect(await (await call('/api/app/ping')).json()).toMatchObject({ lock: true, unlocked: false, anyUnlocked: false });
    for (const p of ['/api/auth/status', '/api/storage', '/api/data', '/api/bank']) {
      const r = await call(p);
      expect(r.status, p).toBe(401);
      expect(await r.json()).toMatchObject({ appLocked: true });
    }
    expect((await call('/api/bank/callback?state=x&code=y')).status).toBe(302);
  });

  it('låses op med en engangskode fra Mac-appen – og kun med den rigtige token', async () => {
    expect((await grant('forkert'.padEnd(64, 'x'))).status).toBe(403);
    expect((await grant(TOKEN, 'ikke-hex')).status).toBe(403);
    expect((await grant(TOKEN)).status).toBe(200);
    const r = await call(`/api/app/unlock?code=${CODE}`);
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('/');
    const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
    expect(cookie).toMatch(/^finstate_app=[0-9a-f]{64}$/);
    expect(r.headers.get('set-cookie')).toContain('HttpOnly');
    // Koden kan kun bruges én gang.
    const again = await call(`/api/app/unlock?code=${CODE}`);
    expect([again.headers.get('location'), again.headers.get('set-cookie')]).toEqual(['/?locked=1', null]);

    expect((await call('/api/auth/status', { cookie })).status).toBe(200);
    expect(await (await call('/api/app/ping', { cookie })).json()).toMatchObject({ lock: true, unlocked: true, anyUnlocked: true });
    // En anden fane/et andet program uden cookien er stadig låst.
    expect((await call('/api/data')).status).toBe(401);

    // Aktivitet holder den åben; et kvarter uden låser den.
    now += 14 * 60_000;
    expect((await call('/api/storage', { cookie })).status).toBe(200);
    now += 14 * 60_000;
    expect((await call('/api/storage', { cookie })).status).toBe(200);
    now += 16 * 60_000;
    expect((await call('/api/storage', { cookie })).status).toBe(401);
    expect(await (await call('/api/app/ping')).json()).toMatchObject({ anyUnlocked: false });
  });

  it('en engangskode udløber efter et minut, og "Lås" låser med det samme', async () => {
    await grant(TOKEN);
    now += 61_000;
    expect((await call(`/api/app/unlock?code=${CODE}`)).headers.get('location')).toBe('/?locked=1');

    await grant(TOKEN);
    const cookie = ((await call(`/api/app/unlock?code=${CODE}`)).headers.get('set-cookie') ?? '').split(';')[0];
    expect((await call('/api/storage', { cookie })).status).toBe(200);
    expect((await call('/api/app/lock', { method: 'POST', cookie })).status).toBe(200);
    expect((await call('/api/storage', { cookie })).status).toBe(401);
  });

  it('uden Mac-appen (npm start) er der ingen applås', () => {
    expect(new AppLock({}).enabled).toBe(false);
    expect(new AppLock({ FINSTATE_APP_LOCK: '1', FINSTATE_APP_TOKEN: 'kort' }).enabled).toBe(false);
  });
});
