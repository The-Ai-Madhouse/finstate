import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { totpAt, totpCounter } from './crypto.ts';
import { contentHash } from './files.ts';
import { FakeGoogle } from './fake-google.ts';
import { handler } from './storage.ts';

const PASSWORD = 'en lang adgangskode';
const CRED = { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'klient-hemmelighed' };
const keepEnv = process.env.FINSTATE_DIR;

/** Én enhed: egen datamappe og eget login mod samme server-kode. */
class Device {
  cookie = '';
  rev = '';
  recovery: string[] = [];
  dir: string;
  base: string;
  constructor(dir: string, base: string) { this.dir = dir; this.base = base; }
  async call(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
    process.env.FINSTATE_DIR = this.dir;
    const r = await fetch(this.base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const c = r.headers.get('set-cookie');
    if (c) this.cookie = c.split(';')[0];
    const j = await r.json();
    if (r.headers.get('x-finstate-rev')) this.rev = r.headers.get('x-finstate-rev')!;
    return { status: r.status, body: j };
  }
  async setup() {
    const s = (await this.call('/api/auth/setup/start', { password: PASSWORD })).body;
    this.recovery = (await this.call('/api/auth/setup/finish', { setupTicket: s.setupTicket, code: totpAt(s.secret, totpCounter()) })).body.recovery;
  }
  async connect() {
    const s = (await this.call('/api/drive/connect/start', CRED)).body;
    return this.call('/api/drive/connect/poll', { flow: s.flow });
  }
  async write(note: string, extra = '', periodId = 'p1') {
    const r = await this.call(`/api/data?base=${this.rev}&tab=${this.dir}${extra}`, { state: { periodId, data: { note, settings: { lastChangeAt: String(Math.random()) } } }, version: 0 }, 'PUT');
    if (r.status === 200) this.rev = r.body.rev;
    return r;
  }
  async note() { return (await this.call('/api/data')).body.state.data.note; }
  async sync(keep?: string) { return (await this.call('/api/drive/sync', { keep })).body; }
  async versions() { return (await this.call('/api/versions')).body as { id: string; name: string; auto?: boolean }[]; }
  addVersion(id: string, name = id) { return this.call('/api/versions', { id, name, createdAt: '2026-01-01', data: { hemmelig: 'Løn' } }); }
}

describe('synkronisering med Google Drev', () => {
  let google: FakeGoogle, server: Server, a: Device, b: Device, base: string;
  const dirs: string[] = [];
  const device = async () => { const d = await mkdtemp(join(tmpdir(), 'finstate-drev-')); dirs.push(d); return new Device(d, base); };
  beforeEach(async () => {
    google = new FakeGoogle();
    const h = handler('/tmp/finstate-projekt-test', { fetch: google.fetch });
    server = createServer((q, r) => h(q, r, () => { r.statusCode = 404; r.end(); }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    a = await device(); b = await device();
    await a.setup();
    await a.write('fra A');
    await a.addVersion('v1', 'Første');
    expect((await a.connect()).body).toEqual({ state: 'connected' });
  });
  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
    if (keepEnv === undefined) delete process.env.FINSTATE_DIR; else process.env.FINSTATE_DIR = keepEnv;
  });
  /** Enhed B: hent fra Drev og log ind med samme adgangskode (og en gendannelseskode i stedet for 2FA). */
  const joinB = async () => {
    expect((await b.connect()).body).toEqual({ state: 'restored' });
    expect((await b.call('/api/auth/login', { password: PASSWORD, code: a.recovery[0] })).status).toBe(200);
    const s = await b.sync();
    expect(s).toMatchObject({ connected: true, email: 'test@example.com' });
    expect(s.error).toBeUndefined();
  };

  it('lægger kun krypterede filer i Drev, og gemmer adgangen krypteret', async () => {
    expect(google.byPath('data')?.name).toBe('finstate.json');
    expect(google.byPath('v:v1')?.parents).toEqual([google.byPath('vfolder')!.id]);
    expect(google.sent.join()).not.toMatch(/fra A|Løn|Første/);
    expect(JSON.parse(google.byPath('auth')!.text!).sessions).toEqual([]);
    const local = await readFile(join(a.dir, 'drive.json'), 'utf8');
    expect(local).not.toMatch(/hemmeligt-refresh-token|klient-hemmelighed|test@example/);
    const n = google.sent.length;
    await a.sync();
    expect(google.sent).toHaveLength(n); // intet nyt → intet sendes
  });

  it('ny enhed: hent alt med samme login, og ændringer går begge veje', async () => {
    await joinB();
    expect(await b.note()).toBe('fra A');
    expect((await b.versions()).map((v) => v.name)).toEqual(['Første']);
    await b.write('fra B'); await b.addVersion('v2'); await b.sync();
    const before = a.rev;
    const s = await a.sync();
    expect(s.rev).not.toBe(before);
    expect(await a.note()).toBe('fra B');
    expect((await a.versions()).map((v) => v.id).sort()).toEqual(['v1', 'v2']);
    // Omdøbt og slettet følger med
    await a.call('/api/versions/v2', { name: 'Nyt navn' }, 'PATCH');
    await a.call('/api/versions/v1', undefined, 'DELETE');
    await a.sync(); await b.sync();
    expect((await b.versions()).map((v) => v.name)).toEqual(['Nyt navn']);
    await b.sync(); await a.sync();
    expect((await a.versions()).map((v) => v.id)).toEqual(['v2']);
  });

  it('ændret begge steder: brugeren vælger, og den anden udgave gemmes som version', async () => {
    await joinB();
    await b.note();
    await a.write('A2'); await a.sync();
    await b.write('B2');
    expect((await b.sync()).conflict).toBeTruthy();
    expect(await b.note()).toBe('B2'); // intet er rørt endnu
    expect((await b.sync('local')).conflict).toBeUndefined();
    expect((await b.versions()).filter((v) => v.auto)).toHaveLength(1);
    await a.sync();
    expect(await a.note()).toBe('B2');

    await a.write('A3'); await a.sync();
    await b.write('B3');
    await b.sync('drive');
    expect(await b.note()).toBe('A3');
    const lost = (await b.versions()).find((v) => v.name.includes('før hentning'))!;
    expect((await b.call(`/api/versions/${lost.id}`)).body.data.note).toBe('B3');
  });

  it('at skifte periode er ikke en ændring', async () => {
    await joinB();
    await b.note();
    await a.write('A2'); await a.sync();
    await b.write('fra A', '', 'p2');
    expect((await b.sync()).conflict).toBeUndefined();
    expect(await b.note()).toBe('A2');
  });

  it('samtidig upload: den overskrevne udgave går ikke tabt', async () => {
    await joinB();
    const shared = google.byPath('data')!.text!;
    await a.write('A2'); await a.sync();
    google.byPath('data')!.text = shared; // B så ikke A2, da den tjekkede …
    await b.note(); await b.write('B2'); await b.sync(); // … og overskrev den
    await a.sync();
    expect(await a.note()).toBe('B2');
    const v = (await a.versions()).find((x) => x.auto)!;
    expect((await a.call(`/api/versions/${v.id}`)).body.data.note).toBe('A2');
  });

  it('en fane med gamle data kan ikke overskrive nyere – medmindre brugeren vælger det', async () => {
    const old = a.rev;
    await a.write('ny');
    const tab = new Device(a.dir, base);
    tab.cookie = a.cookie; tab.rev = old;
    const put = (note: string, extra = '') => tab.call(`/api/data?base=${old}&tab=anden${extra}`, { state: { data: { note } } }, 'PUT');
    expect((await put('gammel')).status).toBe(409);
    expect(await a.note()).toBe('ny');
    expect((await put('lukket fane', '&last')).status).toBe(200);
    expect(await a.note()).toBe('ny');
    expect((await a.versions()).some((v) => v.name === 'Ændringer, der ikke nåede med')).toBe(true);
    expect((await put('mit valg', '&force')).status).toBe(200);
    expect(await a.note()).toBe('mit valg');
    expect((await a.versions()).some((v) => v.name.startsWith('Anden enheds'))).toBe(true);
  });

  it('uden internet eller adgang gemmes der stadig lokalt, og det sendes bagefter', async () => {
    google.offline = true;
    expect((await a.write('offline')).status).toBe(200);
    expect((await a.sync()).error).toMatch(/internet/);
    google.offline = false;
    expect((await a.sync()).error).toBeUndefined();
    await joinB();
    expect(await b.note()).toBe('offline');
  });

  it('tilbagekaldt adgang: beder om at forbinde igen', async () => {
    await new Promise<void>((r) => server.close(() => r()));
    const h = handler('/tmp/finstate-projekt-test', { fetch: google.fetch }); // genstart: adgangen læses fra drive.json
    server = createServer((q, r) => h(q, r, () => {}));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    a.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    google.revoked = true;
    expect(await a.sync()).toMatchObject({ connected: true, needsReconnect: true });
    google.revoked = false;
    const s = (await a.call('/api/drive/connect/start', {})).body; // klient-id huskes
    expect((await a.call('/api/drive/connect/poll', { flow: s.flow })).body.state).toBe('connected');
    expect((await a.sync()).error).toBeUndefined();
  });

  it('afviser et Drev med et andet login, og kræver login for alt på en opsat enhed', async () => {
    await b.setup();
    const r = await b.connect();
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/andet login/);
    expect((await b.sync()).connected).toBe(false);
    expect(await readdir(b.dir)).not.toContain('drive.json');
    b.cookie = '';
    expect((await b.call('/api/drive/connect/start', CRED)).status).toBe(401);
    expect((await b.call('/api/drive')).status).toBe(401);
  });

  it('en tom ny enhed uden data i Drev får besked, og slettede filer i Drev genskabes', async () => {
    for (const f of google.files.values()) f.trashed = true; // brugeren sletter mappen i Drev
    const r = await b.connect();
    expect(r.status).toBe(404);
    expect(await b.call('/api/auth/status')).toMatchObject({ body: { configured: false } });
    await a.sync();
    expect((await a.versions()).map((v) => v.id)).toEqual(['v1']); // ikke slettet her
    expect(google.byPath('data')).toBeTruthy();
    expect(google.byPath('v:v1')).toBeTruthy();
  });

  it('afbryd: glemmer adgangen, men beholder alt begge steder', async () => {
    await a.call('/api/drive/disconnect', {});
    expect((await a.sync()).connected).toBe(false);
    expect(await a.note()).toBe('fra A');
    expect(google.byPath('data')).toBeTruthy();
  });
});

it('contentHash: periode, tidsstempler og rækkefølge tæller ikke', () => {
  const h = (o: unknown) => contentHash(JSON.stringify({ state: o }));
  expect(h({ periodId: 'a', data: { x: 1, settings: { lastChangeAt: '1' } } })).toBe(h({ periodId: 'b', data: { settings: {}, x: 1 } }));
  expect(h({ data: { x: 1 } })).not.toBe(h({ data: { x: 2 } }));
});
