import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppLock } from './applock.ts';
import { contentHash } from './files.ts';
import { FakeGoogle } from './fake-google.ts';
import { handler } from './storage.ts';
import { accessOf, findCode, openFile, unlockKey } from '../src/phone/pairing.ts';
import { PhoneSync, type Db } from '../src/phone/sync.ts';
import { DriveApi } from './google.ts';

const PASSWORD = 'en lang adgangskode';
const CRED = { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'klient-hemmelighed' };
const keepEnv = process.env.FINSTATE_DIR;

/** Én enhed: egen datamappe og eget login mod samme server-kode. */
class Device {
  cookie = '';
  rev = '';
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
  /** Forbind: godkend hos Google og skriv adgangskoden til Drev. */
  async connect(password = PASSWORD) {
    const { flow } = (await this.call('/api/drive/connect/start', CRED)).body;
    const p = await this.call('/api/drive/connect/poll', { flow });
    return p.body.state === 'connected' ? p : { ...await this.call('/api/drive/connect/finish', { flow, password }), kind: p.body.state as string };
  }
  async write(note: string, extra = '', periodId = 'p1') {
    const r = await this.call(`/api/data?base=${this.rev}&tab=${this.dir}${extra}`, { state: { periodId, data: { note, settings: { lastChangeAt: String(Math.random()) } } }, version: 0 }, 'PUT');
    if (r.status === 200) this.rev = r.body.rev;
    return r;
  }
  async note() { return (await this.call('/api/data')).body.state.data.note; }
  async sync(keep?: string) { return (await this.call('/api/drive/sync', { keep })).body; }
  async versions() { return (await this.call('/api/versions')).body as { id: string; name: string; auto?: boolean }[]; }
  async attach(id: string, text: string) { process.env.FINSTATE_DIR = this.dir; await (await fetch(`${this.base}/api/attachments/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: text })).text(); }
  async attachment(id: string) { process.env.FINSTATE_DIR = this.dir; const r = await fetch(`${this.base}/api/attachments/${id}`); return r.ok ? r.text() : r.status; }
  addVersion(id: string, name = id) { return this.call('/api/versions', { id, name, createdAt: '2026-01-01', data: { hemmelig: 'Løn' } }); }
}

describe('synkronisering med Google Drev', () => {
  let google: FakeGoogle, server: Server, a: Device, b: Device, base: string;
  const dirs: string[] = [];
  const device = async () => { const d = await mkdtemp(join(tmpdir(), 'finstate-drev-')); dirs.push(d); return new Device(d, base); };
  beforeEach(async () => {
    google = new FakeGoogle();
    const h = handler('/tmp/finstate-projekt-test', { googleFetch: google.fetch, requireLogin: false });
    server = createServer((q, r) => h(q, r, () => { r.statusCode = 404; r.end(); }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    a = await device(); b = await device();
    await a.write('fra A');
    await a.addVersion('v1', 'Første');
    await a.attach('att-1', 'PDF Lønseddel');
    expect(await a.connect()).toMatchObject({ kind: 'new', body: { state: 'connected' } });
  });
  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
    if (keepEnv === undefined) delete process.env.FINSTATE_DIR; else process.env.FINSTATE_DIR = keepEnv;
  });
  const joinB = async () => {
    expect(await b.connect()).toMatchObject({ kind: 'join', body: { state: 'connected' } });
    const s = await b.sync();
    expect(s).toMatchObject({ connected: true, email: 'test@example.com' });
    expect(s.error).toBeUndefined();
  };

  it('lægger kun krypterede filer i Drev, og gemmer adgangen krypteret', async () => {
    expect(google.byPath('data')?.name).toBe('finstate.json');
    expect(google.byPath('v:v1')?.parents).toEqual([google.byPath('vfolder')!.id]);
    expect(google.byPath('a:att-1')?.parents).toEqual([google.byPath('afolder')!.id]);
    const localKey = (await readFile(join(a.dir, 'local.key'), 'utf8')).trim();
    for (const t of google.sent) { expect(t).not.toMatch(/fra A|Løn|Første|en lang adgangskode/); expect(t).not.toContain(localKey); }
    const local = await readFile(join(a.dir, 'drive.json'), 'utf8');
    expect(local).not.toMatch(/hemmeligt-refresh-token|klient-hemmelighed|test@example/);
    const n = google.sent.length;
    await a.sync();
    expect(google.sent).toHaveLength(n); // intet nyt → intet sendes
  });

  it('ny enhed: hent alt med samme adgangskode, og ændringer går begge veje', async () => {
    await joinB();
    expect(await b.note()).toBe('fra A');
    expect((await b.versions()).map((v) => v.name)).toEqual(['Første']);
    expect(await b.attachment('att-1')).toBe('PDF Lønseddel');
    expect((await readFile(join(b.dir, 'local.key'), 'utf8'))).not.toBe(await readFile(join(a.dir, 'local.key'), 'utf8'));
    await b.write('fra B'); await b.addVersion('v2'); await b.sync();
    const before = a.rev;
    const s = await a.sync();
    expect(s.rev).not.toBe(before);
    expect(await a.note()).toBe('fra B');
    expect((await a.versions()).map((v) => v.id).sort()).toEqual(['v1', 'v2']);
    // Omdøbt og slettet følger med
    await a.call('/api/versions/v2', { name: 'Nyt navn' }, 'PATCH');
    await a.call('/api/versions/v1', undefined, 'DELETE');
    await a.call('/api/attachments/att-1', undefined, 'DELETE');
    await a.sync(); await b.sync();
    expect((await b.versions()).map((v) => v.name)).toEqual(['Nyt navn']);
    expect(await b.attachment('att-1')).toBe(404);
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
    const h = handler('/tmp/finstate-projekt-test', { googleFetch: google.fetch, requireLogin: false }); // genstart: adgangen læses fra drive.json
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

  it('forkert adgangskode afvises, og intet forbindes', async () => {
    const r = await b.connect('en helt anden kode');
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Forkert adgangskode/);
    expect((await b.sync()).connected).toBe(false);
    expect(await readdir(b.dir)).not.toContain('drive.json');
  });

  it('enhed med egne data i forvejen: vælg udgave – en tom enhed bliver ikke spurgt', async () => {
    await b.write('B havde noget'); await b.addVersion('b-v');
    await b.connect();
    expect((await b.sync()).conflict).toBeTruthy();
    expect(await b.note()).toBe('B havde noget');
    await b.sync('drive');
    expect(await b.note()).toBe('fra A');
    await a.sync();
    expect((await a.versions()).map((v) => v.id)).toContain('b-v');

    const c = await device();
    await c.call('/api/data', { state: { periodId: 'x', data: { version: 1, txs: [], accounts: [], bankMap: {}, settings: { bookStart: '2025-12-31' } } } }, 'PUT');
    await c.connect();
    expect((await c.sync()).conflict).toBeUndefined();
    expect(await c.note()).toBe('fra A');
  });

  it('slettes mappen i Drev, genskabes den – sættes den op på ny et andet sted, sendes intet, før man forbinder igen', async () => {
    for (const f of google.files.values()) f.trashed = true;
    await a.sync();
    expect((await a.versions()).map((v) => v.id)).toEqual(['v1']); // ikke slettet her
    for (const p of ['key', 'data', 'v:v1', 'a:att-1']) expect(google.byPath(p), p).toBeTruthy();
    for (const f of google.files.values()) f.trashed = true;
    await b.write('B'); await b.connect('ny adgangskode her');
    const n = google.sent.length;
    await a.write('A2');
    expect(await a.sync()).toMatchObject({ needsReconnect: true });
    expect(google.sent).toHaveLength(n);
    expect(await a.connect('ny adgangskode her')).toMatchObject({ kind: 'join', status: 200 });
    expect((await a.sync()).conflict).toBeTruthy();
  });

  it('automatisk synkronisering holder ikke applåsen åben', () => {
    let now = 0;
    const l = new AppLock({ FINSTATE_APP_LOCK: '1', FINSTATE_APP_TOKEN: 'x'.repeat(32) }, () => now);
    l.grant('x'.repeat(32), 'a'.repeat(32));
    const id = l.redeem('a'.repeat(32));
    now = 14 * 60_000; expect(l.peek(id)).toBe(true);
    now = 16 * 60_000; expect(l.peek(id)).toBe(false);
    expect(l.touch(id)).toBe(false);
  });

  it('telefonen låser koden og data op med adgangskoden til Drev – og kun med den', async () => {
    expect((await b.call('/api/drive/phone', {})).status).toBe(400);
    const { code } = (await a.call('/api/drive/phone', {})).body as { code: string };
    expect(findCode(`https://eksempel.dk/finstate/#pair=${code}`)).toBe(code);
    expect(findCode(` ${code}\n`)).toBe(code);
    expect(findCode(code.slice(0, 100))).toBeUndefined();
    for (const s of [CRED.clientId, CRED.clientSecret, 'hemmeligt-refresh-token']) expect(Buffer.from(code, 'base64url').includes(s)).toBe(false);
    await expect(unlockKey(code, 'en forkert adgangskode')).rejects.toThrow(/Forkert adgangskode/);
    const key = await unlockKey(code, PASSWORD);
    expect(key.extractable).toBe(false);
    expect(await accessOf(code, key)).toEqual({ ...CRED, refreshToken: 'hemmeligt-refresh-token' });
    expect(JSON.parse(await openFile(key, google.byPath('data')!.text!, 'data')).state.data.note).toBe('fra A');
  });
  describe('telefonen', () => {
    const memory = (): Db & { all: Map<string, unknown> } => { const all = new Map<string, unknown>(); return { all, get: async (k) => all.get(k), set: async (k, v) => all.set(k, v), del: async (k) => all.delete(k) }; };
    const phone = async (db: Db = memory()) => {
      const { code } = (await a.call('/api/drive/phone', {})).body as { code: string };
      const key = await unlockKey(code, PASSWORD), { refreshToken, ...cred } = await accessOf(code, key);
      const p = new PhoneSync(key, new DriveApi(google.fetch, cred, refreshToken, true), db);
      await p.load(); await p.sync();
      const note = () => JSON.parse(p.text!).state.data.note as string;
      const write = (n: string) => p.write(JSON.stringify({ state: { periodId: 'p2', data: { note: n, settings: {} } }, version: 0 }));
      return { p, note, write };
    };

    it('ændringer går begge veje', async () => {
      const t = await phone();
      expect(t.note()).toBe('fra A'); expect(t.p.dirty).toBe(false);
      await t.write('fra telefonen');
      expect(t.p.dirty).toBe(true);
      await t.p.sync();
      expect(t.p.status()).toMatchObject({ connected: true, conflict: undefined, error: undefined });
      expect(t.p.dirty).toBe(false);
      await a.sync();
      expect(await a.note()).toBe('fra telefonen');
      await a.call('/api/data'); await a.write('A igen'); await a.sync();
      await t.p.sync();
      expect(t.note()).toBe('A igen');
      expect((await a.versions()).filter((v) => v.auto)).toEqual([]);
      expect(google.sent.some((s) => s.includes('fra telefonen'))).toBe(false);
    });

    it('ændret begge steder: brugeren vælger, og den fravalgte bliver en version', async () => {
      const t = await phone();
      for (const keep of ['local', 'drive'] as const) {
        await a.call('/api/data'); await a.write(`A-${keep}`); await a.sync();
        await t.write(`T-${keep}`); await t.p.sync();
        expect(t.p.status().conflict).toBeDefined();
        expect(t.note()).toBe(`T-${keep}`);
        await t.p.sync(keep);
        expect(t.p.status().conflict).toBeUndefined();
        await a.sync();
        expect([t.note(), await a.note()]).toEqual(keep === 'local' ? ['T-local', 'T-local'] : ['A-drive', 'A-drive']);
      }
      expect((await a.versions()).filter((v) => v.auto).map((v) => v.name).sort()).toEqual(['Fra Google Drev (fravalgt)', 'Fra telefonen (før hentning)']);
    });

    it('uden net: ændringen ligger krypteret på telefonen og sendes senere – også efter genstart', async () => {
      const db = memory();
      const t = await phone(db);
      google.offline = true;
      await t.write('skrevet i toget'); await t.p.sync();
      expect(t.p.status().error).toMatch(/internet/);
      expect(Buffer.from((db.all.get('local') as { sealed: Uint8Array }).sealed).includes('toget')).toBe(false);
      google.offline = false;
      const again = await phone(db);
      expect(again.note()).toBe('skrevet i toget'); expect(again.p.dirty).toBe(false);
      await a.sync();
      expect(await a.note()).toBe('skrevet i toget');
    });

    it('rettes der, mens Drevs udgave hentes, går intet tabt', async () => {
      const t = await phone();
      await a.write('A ny'); await a.sync();
      const real = google.fetch;
      let once = true;
      google.fetch = async (u, i) => real(u, i);
      const p = t.p as unknown as { opts: { settle: () => Promise<void> } };
      p.opts.settle = async () => { if (once) { once = false; await t.write('rettet imens'); } };
      await t.p.sync();
      expect(t.p.status().conflict).toBeDefined();
      expect(t.note()).toBe('rettet imens');
    });

    it('versioner og bilag kan bruges begge steder', async () => {
      const t = await phone();
      const names = async () => (await t.p.listVersions()).map((x) => JSON.parse(x)).map((v) => [v.name, v.data]);
      expect(await names()).toEqual([['Første', undefined]]);
      expect(JSON.parse((await t.p.getVersion('v1'))!).data).toEqual({ hemmelig: 'Løn' });
      await t.p.putVersion('t1', JSON.stringify({ id: 't1', name: 'Fra telefon', createdAt: '2026-02-01', data: { x: 1 } }));
      expect((await names()).map(([n]) => n).sort()).toEqual(['Fra telefon', 'Første']);
      expect(await (await t.p.getFile('att-1'))!.text()).toBe('PDF Lønseddel');
      await t.p.putFile('foto-1', new Blob(['kvittering æøå'], { type: 'image/jpeg' }));
      await a.sync();
      expect((await a.versions()).map((v) => v.name).sort()).toEqual(['Fra telefon', 'Første']);
      expect(await a.attachment('foto-1')).toBe('kvittering æøå');
      await t.p.deleteVersion('v1'); await t.p.deleteFile('att-1');
      await a.sync();
      expect((await a.versions()).map((v) => v.name)).toEqual(['Fra telefon']);
      expect(await a.attachment('att-1')).toBe(404);
      expect(await t.p.getFile('att-1')).toBeNull();
    });
  });

  it('er Finstate låst, kan Drev hverken synkroniseres eller forbindes', async () => {
    const lock = new AppLock({ FINSTATE_APP_LOCK: '1', FINSTATE_APP_TOKEN: 'x'.repeat(32) });
    const h = handler('/tmp/finstate-projekt-test', { googleFetch: google.fetch, requireLogin: false, appLock: lock });
    const locked = createServer((q, r) => h(q, r, () => {}));
    await new Promise<void>((r) => locked.listen(0, '127.0.0.1', () => r()));
    const c = new Device(a.dir, `http://127.0.0.1:${(locked.address() as { port: number }).port}`);
    expect(await c.call('/api/drive/sync', {})).toMatchObject({ status: 401, body: { appLocked: true } });
    expect((await c.call('/api/drive/connect/start', CRED)).status).toBe(401);
    lock.grant('x'.repeat(32), 'a'.repeat(32));
    c.cookie = `finstate_app=${lock.redeem('a'.repeat(32))}`;
    expect(await c.sync()).toMatchObject({ connected: true });
    await new Promise<void>((r) => locked.close(() => r()));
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
