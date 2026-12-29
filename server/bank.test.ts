import { createServer, type Server } from 'node:http';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EB_API, ebJwt, ore, toBankTxs, type EbTx } from './bank.ts';
import { handler } from './storage.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const APP = '11111111-2222-3333-4444-555555555555';

describe('Enable Banking: JWT, beløb og transaktioner', () => {
  it('underskriver en gyldig RS256-JWT med app-id som kid', () => {
    const t = ebJwt(APP, PEM, 1_700_000_000_000);
    const [h, b, s] = t.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'RS256', kid: APP });
    expect(JSON.parse(Buffer.from(b, 'base64url').toString())).toEqual({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: 1_700_000_000, exp: 1_700_003_600 });
    expect(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(s, 'base64url'))).toBe(true);
  });

  it('omsætter beløb til øre uden kommatalsfejl', () => {
    expect(ore('1234.5')).toBe(123450);
    expect(ore('0.1')).toBe(10);
    expect(ore('-19.99')).toBe(-1999);
    expect(ore('8450')).toBe(845000);
    expect(ore('2.675')).toBe(268);
  });

  it('tager kun bogførte transaktioner, giver fortegn og tekst – og regner saldoen baglæns', () => {
    const raw: EbTx[] = [
      { entry_reference: 'b', transaction_amount: { amount: '250.00', currency: 'DKK' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-12-03', remittance_information: ['Dankort-køb Netto'] },
      { entry_reference: 'a', transaction_amount: { amount: '26400.00', currency: 'DKK' }, credit_debit_indicator: 'CRDT', status: 'BOOK', booking_date: '2026-12-01', debtor: { name: 'Nordlys Design ApS' } },
      { transaction_amount: { amount: '99.00', currency: 'DKK' }, credit_debit_indicator: 'DBIT', status: 'PDNG', booking_date: '2026-12-09', remittance_information: ['Streamio'] },
      { transaction_amount: { amount: '50.00', currency: 'DKK' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-12-04', remittance_information: ['Kiosk'] },
      { transaction_amount: { amount: '50.00', currency: 'DKK' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-12-04', remittance_information: ['Kiosk'] },
    ];
    const out = toBankTxs(raw, [{ balance_type: 'CLBD', balance_amount: { amount: '30000.00', currency: 'DKK' } }]);
    expect(out.map((t) => [t.date, t.text, t.amount])).toEqual([
      ['2026-12-01', 'Nordlys Design ApS', 2640000],
      ['2026-12-03', 'Dankort-køb Netto', -25000],
      ['2026-12-04', 'Kiosk', -5000],
      ['2026-12-04', 'Kiosk', -5000],
    ]);
    // To ens køb samme dag får hver sin reference.
    expect(new Set(out.map((t) => t.ref)).size).toBe(4);
    expect(out.map((t) => t.balance)).toEqual([3035000, 3010000, 3005000, 3000000]);
  });
});

describe('server: automatisk bankimport (mod et falsk Enable Banking)', () => {
  let dir: string;
  let server: Server;
  let base: string;
  const keep = process.env.FINSTATE_DIR;
  const realFetch = globalThis.fetch;
  const seen: { method: string; path: string; auth?: string; body?: unknown }[] = [];
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'finstate-bank-'));
    process.env.FINSTATE_DIR = dir;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith(EB_API)) return realFetch(input, init);
      const u = new URL(url);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      seen.push({ method: init?.method ?? 'GET', path: u.pathname + u.search, auth: (init?.headers as Record<string, string>)?.Authorization, body });
      if (u.pathname === '/application') return reply({ name: 'Min Finstate', kid: APP, environment: 'PRODUCTION', redirect_urls: [`${base}/api/bank/callback`], active: true });
      if (u.pathname === '/aspsps') return reply({ aspsps: [{ name: 'Testbanken', country: 'DK' }] });
      if (u.pathname === '/auth') return reply({ url: 'https://bank.example/login', authorization_id: 'auth-1' });
      if (u.pathname === '/sessions' && init?.method === 'POST') {
        return reply({ session_id: 'sess-1', aspsp: { name: 'Testbanken', country: 'DK' }, access: { valid_until: '2027-06-01T00:00:00+00:00' },
          accounts: [{ uid: 'uid-1', name: 'Lønkonto', currency: 'DKK', account_id: { iban: 'DK5000400440116243' }, identification_hash: 'hash-1' }] });
      }
      if (u.pathname === '/accounts/uid-1/transactions') {
        if (!u.searchParams.get('continuation_key')) return reply({ transactions: [{ entry_reference: 'r1', transaction_amount: { amount: '100.00', currency: 'DKK' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-12-02', remittance_information: ['Bageri'] }], continuation_key: 'k2' });
        return reply({ transactions: [{ entry_reference: 'r2', transaction_amount: { amount: '26400.00', currency: 'DKK' }, credit_debit_indicator: 'CRDT', status: 'BOOK', booking_date: '2026-12-01', debtor: { name: 'Nordlys' } }], continuation_key: null });
      }
      if (u.pathname === '/accounts/uid-1/balances') return reply({ balances: [{ balance_type: 'CLBD', balance_amount: { amount: '5000.00', currency: 'DKK' } }] });
      if (u.pathname === '/sessions/sess-1' && init?.method === 'DELETE') return reply({ message: 'OK' });
      return reply({ message: 'ukendt' }, 404);
    });
    const h = handler('/tmp/finstate-projekt-test', { requireLogin: false });
    server = createServer((req, res) => h(req, res, () => { res.statusCode = 404; res.end(); }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await new Promise<void>((r) => server.close(() => r()));
    await rm(dir, { recursive: true, force: true });
    if (keep === undefined) delete process.env.FINSTATE_DIR; else process.env.FINSTATE_DIR = keep;
  });
  const call = (path: string, method = 'GET', body?: unknown) =>
    fetch(base + path, { method, redirect: 'manual', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });

  it('sætter op, forbinder banken og henter transaktioner – nøglen ligger kun krypteret på disken', async () => {
    expect(await (await call('/api/bank')).json()).toMatchObject({ configured: false, callback: `${base}/api/bank/callback` });
    expect((await call('/api/bank/config', 'PUT', { appId: APP, privateKey: 'ikke en nøgle' })).status).toBe(400);

    const cfg = await (await call('/api/bank/config', 'PUT', { appId: `${APP}.pem`, privateKey: PEM })).json();
    expect(cfg).toMatchObject({ configured: true, appId: APP, environment: 'PRODUCTION', appName: 'Min Finstate' });
    expect(JSON.stringify(cfg)).not.toContain('PRIVATE KEY');
    const onDisk = await readFile(join(dir, 'bank.json'), 'utf8');
    expect(onDisk).toContain('encrypted');
    expect(onDisk).not.toContain('PRIVATE KEY');
    expect(seen[0].auth).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);

    const c = await (await call('/api/bank/connect', 'POST', { aspsp: { name: 'Testbanken', country: 'DK' } })).json();
    expect(c.url).toBe('https://bank.example/login');
    const auth = seen.find((s) => s.path === '/auth')!.body as { state: string; redirect_url: string; psu_type: string; aspsp: unknown };
    expect(auth).toMatchObject({ state: c.state, redirect_url: `${base}/api/bank/callback`, psu_type: 'personal', aspsp: { name: 'Testbanken', country: 'DK' } });

    // Ukendt state afvises – og banken sender brugeren tilbage med koden.
    expect((await call('/api/bank/callback?state=forkert&code=x')).headers.get('location')).toBe('/?bank=expired#/import');
    const back = await call(`/api/bank/callback?state=${c.state}&code=kode-123`);
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe(`/?bank=${c.state}#/import`);

    const fin = await (await call('/api/bank/finish', 'POST', { state: c.state })).json();
    expect(fin.added).toMatchObject({ sessionId: 'sess-1', accounts: [{ uid: 'uid-1', iban: 'DK5000400440116243', identificationHash: 'hash-1' }] });
    expect(seen.find((s) => s.path === '/sessions')!.body).toEqual({ code: 'kode-123' });
    // Koden kan kun bruges én gang.
    expect((await call('/api/bank/finish', 'POST', { state: c.state })).status).toBe(400);

    const tx = await (await call('/api/bank/transactions', 'POST', { uid: 'uid-1', dateFrom: '2026-12-01' })).json();
    expect(tx.transactions.map((t: { ref: string; amount: number; balance: number }) => [t.ref, t.amount, t.balance])).toEqual([['r2', 2640000, 510000], ['r1', -10000, 500000]]);
    expect(seen.filter((s) => s.path.startsWith('/accounts/uid-1/transactions')).length).toBe(2);
    expect((await call('/api/bank/transactions', 'POST', { uid: 'fremmed', dateFrom: '2026-12-01' })).status).toBe(400);

    const del = await (await call('/api/bank/connections/sess-1', 'DELETE')).json();
    expect(del.connections).toEqual([]);
  });
});
