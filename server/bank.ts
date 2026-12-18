/**
 * Automatisk bankimport via Enable Banking (open banking / PSD2).
 *
 * Hver bruger opretter sin EGEN app hos Enable Banking (gratis til egne konti og personlig brug) og giver Finstate
 * app-id'et og den private nøgle. Nøglen gemmes krypteret i datamappen (bank.json) og forlader aldrig computeren –
 * Finstate underskriver selv forespørgslerne (JWT, RS256) og henter transaktionerne direkte: bank → Enable Banking → din computer.
 *
 * Dokumentation: https://enablebanking.com/docs/api/reference/
 */
import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';

export const EB_API = 'https://api.enablebanking.com';

export interface BankAccountInfo {
  uid: string;
  name?: string;
  iban?: string;
  currency?: string;
  /** Samme konto på tværs af forbindelser (uid'en gælder kun, så længe forbindelsen er aktiv). */
  identificationHash?: string;
}

export interface BankConnection {
  sessionId: string;
  aspsp: { name: string; country: string };
  validUntil?: string;
  createdAt: string;
  accounts: BankAccountInfo[];
}

export interface BankConfig {
  appId: string;
  /** PEM. Gemmes kun krypteret i datamappen og sendes aldrig til browseren. */
  privateKey: string;
  environment?: 'SANDBOX' | 'PRODUCTION';
  appName?: string;
  /** Adresser, appen er godkendt til at vende tilbage til efter bank-login (fra Enable Banking). */
  redirectUrls?: string[];
  connections: BankConnection[];
}

/** En transaktion, som Finstate kan importere (beløb i øre, fortegn: + ind, − ud). */
export interface BankTx {
  /** Bankens reference (entry_reference) – eller en reserve, hvis banken ikke giver en. */
  ref: string;
  date: string;
  text: string;
  amount: number;
  balance?: number;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export class BankError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) { super(message); this.status = status; }
}

/** Kontrollér nøglen (giver en læsbar fejl, hvis det ikke er en privat RSA-nøgle). */
export function parseKey(pem: string): KeyObject {
  let key: KeyObject;
  try { key = createPrivateKey(pem.trim()); } catch { throw new BankError('Det er ikke en gyldig privat nøgle (.pem-filen fra Enable Banking).', 400); }
  if (key.asymmetricKeyType !== 'rsa') throw new BankError('Nøglen skal være en RSA-nøgle.', 400);
  return key;
}

/** JWT til Enable Banking: RS256, kid = app-id, gyldig i en time (højst 24 timer er tilladt). */
export function ebJwt(appId: string, privateKey: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: appId }));
  const body = b64url(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(parseKey(privateKey));
  return `${head}.${body}.${b64url(sig)}`;
}

type Fetch = typeof fetch;

/** Et lille klientbibliotek til de få kald, Finstate har brug for. */
export class EnableBanking {
  private cfg: Pick<BankConfig, 'appId' | 'privateKey'>;
  private http: Fetch;
  private base: string;
  constructor(cfg: Pick<BankConfig, 'appId' | 'privateKey'>, http: Fetch = fetch, base = EB_API) {
    this.cfg = cfg; this.http = http; this.base = base;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let r: Response;
    try {
      r = await this.http(`${this.base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${ebJwt(this.cfg.appId, this.cfg.privateKey)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new BankError(`Kunne ikke nå Enable Banking (${(e as Error).message}).`);
    }
    const text = await r.text();
    const json = text ? (() => { try { return JSON.parse(text); } catch { return undefined; } })() : undefined;
    if (!r.ok) {
      const code = json?.error ?? json?.code;
      const msg = json?.message ?? json?.detail ?? text.slice(0, 200);
      if (r.status === 401 && /EXPIRED_SESSION/i.test(String(code ?? msg))) throw new BankError('Forbindelsen til banken er udløbet – forbind banken igen.', 401);
      if (r.status === 401 || r.status === 403) throw new BankError(`Enable Banking afviste app-id'et eller nøglen (${msg || r.status}). Tjek, at app-id og .pem-fil hører sammen.`, 400);
      if (r.status === 429) throw new BankError('Banken har begrænset antallet af hentninger – prøv igen om nogle timer.', 429);
      throw new BankError(`Enable Banking svarede ${r.status}${code ? ` (${code})` : ''}: ${msg}`);
    }
    return json as T;
  }

  application() {
    return this.call<{ name: string; kid: string; environment: 'SANDBOX' | 'PRODUCTION'; redirect_urls: string[]; active: boolean }>('GET', '/application');
  }

  async aspsps(country: string) {
    const r = await this.call<{ aspsps: { name: string; country: string; logo?: string; beta?: boolean; maximum_consent_validity?: number; psu_types?: string[] }[] }>(
      'GET', `/aspsps?country=${encodeURIComponent(country)}&service=AIS`);
    return r.aspsps;
  }

  startAuth(o: { aspsp: { name: string; country: string }; redirectUrl: string; state: string; psuType: 'personal' | 'business'; validUntil: string }) {
    return this.call<{ url: string; authorization_id: string }>('POST', '/auth', {
      access: { valid_until: o.validUntil },
      aspsp: o.aspsp,
      state: o.state,
      redirect_url: o.redirectUrl,
      psu_type: o.psuType,
      language: 'da',
    });
  }

  async createSession(code: string): Promise<Omit<BankConnection, 'createdAt'>> {
    type Acc = { uid: string; name?: string; currency?: string; account_id?: { iban?: string }; identification_hash?: string };
    const s = await this.call<{ session_id: string; accounts: Acc[]; aspsp: { name: string; country: string }; access?: { valid_until?: string } }>('POST', '/sessions', { code });
    return {
      sessionId: s.session_id,
      aspsp: { name: s.aspsp.name, country: s.aspsp.country },
      validUntil: s.access?.valid_until,
      accounts: (s.accounts ?? []).map((a) => ({ uid: a.uid, name: a.name, iban: a.account_id?.iban, currency: a.currency, identificationHash: a.identification_hash })),
    };
  }

  deleteSession(id: string) {
    return this.call<unknown>('DELETE', `/sessions/${encodeURIComponent(id)}`);
  }

  async balances(uid: string) {
    const r = await this.call<{ balances: EbBalance[] }>('GET', `/accounts/${encodeURIComponent(uid)}/balances`);
    return r.balances ?? [];
  }

  /** Alle transaktioner fra date_from – side for side, indtil continuation_key er tom (også efter tomme sider). */
  async transactions(uid: string, dateFrom: string, dateTo?: string): Promise<EbTx[]> {
    const out: EbTx[] = [];
    let key: string | undefined;
    for (let page = 0; page < 200; page++) {
      const q = new URLSearchParams({ date_from: dateFrom, ...(dateTo ? { date_to: dateTo } : {}), ...(key ? { continuation_key: key } : {}) });
      const r = await this.call<{ transactions: EbTx[]; continuation_key?: string | null }>('GET', `/accounts/${encodeURIComponent(uid)}/transactions?${q}`);
      out.push(...(r.transactions ?? []));
      key = r.continuation_key ?? undefined;
      if (!key) break;
    }
    return out;
  }
}

export interface EbAmount { amount: string; currency: string }
export interface EbBalance { balance_amount: EbAmount; balance_type: string; reference_date?: string }
export interface EbTx {
  entry_reference?: string | null;
  transaction_amount: EbAmount;
  credit_debit_indicator?: 'CRDT' | 'DBIT';
  status?: string;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  remittance_information?: string[] | null;
  creditor?: { name?: string | null } | null;
  debtor?: { name?: string | null } | null;
  balance_after_transaction?: EbAmount | null;
  bank_transaction_code?: { description?: string | null } | null;
  note?: string | null;
}

/** "1234.5" → 123450 øre – uden kommatalsfejl. */
export function ore(amount: string): number {
  const s = String(amount).trim();
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace(/^[-+]/, '').split('.');
  const v = Number(i || '0') * 100 + Number((f + '00').slice(0, 2)) + (Number(f[2] ?? '0') >= 5 ? 1 : 0);
  return neg ? -v : v;
}

const signed = (a: EbAmount, ind?: string) => {
  const v = Math.abs(ore(a.amount));
  return ind === 'DBIT' ? -v : ind === 'CRDT' ? v : ore(a.amount);
};

/** Tekst som i netbanken: bankens posteringstekst – ellers modpartens navn. */
function textOf(t: EbTx): string {
  const remit = (t.remittance_information ?? []).map((s) => s.trim()).filter(Boolean).join(' ');
  const party = (t.credit_debit_indicator === 'CRDT' ? t.debtor?.name : t.creditor?.name)?.trim();
  if (remit && party && !remit.toLowerCase().includes(party.toLowerCase())) return `${remit} · ${party}`;
  return remit || party || t.bank_transaction_code?.description?.trim() || 'Bankpostering';
}

/**
 * Bogførte transaktioner (ventende springes over – de kommer igen, når de er bogført), ældste først.
 * Mangler banken saldo efter hver postering, regnes den baglæns fra den bogførte saldo i dag.
 */
export function toBankTxs(raw: EbTx[], balances: EbBalance[] = []): BankTx[] {
  const booked = raw.filter((t) => !t.status || t.status === 'BOOK');
  const seen = new Map<string, number>();
  const list = booked.map((t) => {
    const date = (t.booking_date ?? t.value_date ?? t.transaction_date ?? '').slice(0, 10);
    const amount = signed(t.transaction_amount, t.credit_debit_indicator);
    const text = textOf(t);
    // Reserve-reference: dato + beløb + tekst (+ løbenummer ved ens transaktioner samme dag).
    const base = `${date}|${amount}|${text}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return {
      ref: t.entry_reference?.trim() || `${base}|${n}`,
      date, text, amount,
      balance: t.balance_after_transaction ? signed(t.balance_after_transaction, undefined) : undefined,
    } as BankTx;
  }).filter((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.date));
  list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (list.length && list.every((t) => t.balance === undefined)) {
    const b = ['CLBD', 'ITBD', 'CLAV', 'XPCD', 'ITAV'].map((k) => balances.find((x) => x.balance_type === k)).find(Boolean);
    if (b) {
      let bal = ore(b.balance_amount.amount);
      for (let i = list.length - 1; i >= 0; i--) { list[i].balance = bal; bal -= list[i].amount; }
    }
  }
  return list;
}
