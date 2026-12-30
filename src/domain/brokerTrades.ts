/**
 * Køb og salg af værdipapirer fra en depot-eksport (fx Nordnet): hvilket papir (ISIN), hvor mange og til hvilken kurs.
 * Bruges til at opbygge beholdningen i et depot, så depotværdien kan estimeres ud fra kurserne (se prices.ts).
 */
import type { ParsedSheet } from './csv';
import { parseAmount, parseDate } from './format';
import type { Resolved } from './classify';
import type { AppData, Holding, HoldingChange, Tx } from './types';
import { addDays, hash, uid } from './util';

export interface BrokerTrade {
  /** Rækkens nøgle (Nordnets Id, ellers dato/papir/antal/beløb) – så samme handel kun tælles én gang. */
  ref: string;
  date: string;
  isin: string;
  name: string;
  /** + køb/indskud, − salg/udtag. */
  qty: number;
  price?: number;
  currency?: string;
  /** Handlens beløb i øre, uden fortegn. */
  amount?: number;
  /** Rækken i filen (0 = første datarække) – så handlen kan knyttes til sin transaktion. */
  row: number;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const col = (h: string[], re: RegExp, after = -1) => h.findIndex((c, i) => i > after && re.test(norm(c)));

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
const BUY = /^(køb|købt|buy|bought|purchase|indskud|indskud vp|indlæg|vp indlæg|deposit of securities|overførsel ind|indgående|tildeling)\b/i;
const SELL = /^(salg|sælg|solgt|sell|sold|sale|udtag|udtag vp|vp udtag|overførsel ud|udgående|withdrawal of securities|indfrielse|udtrækning)\b/i;

/** Tal med decimaler (antal kan være brøkdele): "1.234,5678" → 1234.5678. */
const decimal = (s: string): number | undefined => {
  const t = s.trim().replace(/\s/g, '').replace(/[−–]/g, '-');
  if (!t) return undefined;
  const comma = t.lastIndexOf(','), dot = t.lastIndexOf('.');
  const n = Number(comma > dot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
};

export interface BrokerParse {
  trades: BrokerTrade[];
  /** Rækker med et papir og et antal, som ikke er køb/salg (fx split, ombytning) – tælles ikke med. */
  skipped: { type: string; count: number }[];
}

export type BrokerKind = 'buy' | 'sell' | 'dividend' | 'deposit' | 'withdrawal' | 'tax' | 'fee' | 'interest' | 'other';

/** Hvad en række i depotet er – ud fra transaktionstypen (eller posteringsteksten). */
export function brokerKind(type: string, amount = 0): BrokerKind {
  const t = type.trim();
  if (BUY.test(t)) return 'buy';
  if (SELL.test(t)) return 'sell';
  if (/skat|\btax\b/i.test(t)) return 'tax';
  if (/udbytte|dividend|udlodning/i.test(t)) return 'dividend';
  if (/^(indbetaling|indsættelse|deposit)\b/i.test(t)) return 'deposit';
  if (/^(udbetaling|hævning|withdrawal)\b/i.test(t)) return 'withdrawal';
  if (/^(overførsel|transfer)/i.test(t)) return amount < 0 ? 'withdrawal' : 'deposit';
  if (/gebyr|kurtage|omk|\bfees?\b/i.test(t)) return 'fee';
  if (/rente|interest/i.test(t)) return 'interest';
  return 'other';
}

/** Det samme ud fra en posteringstekst med flere dele ("KØBT · Novo Nordisk B"). */
export const textKind = (t: Pick<Tx, 'text' | 'amount'>): BrokerKind => t.text.split(' · ').map((x) => brokerKind(x, t.amount)).find((k) => k !== 'other') ?? 'other';

/** Papiret og transaktionstypen i hver række i en depot-eksport. */
export function brokerRows(sheet: ParsedSheet): { type: string; isin?: string; name?: string }[] {
  const h = sheet.header;
  const iIsin = col(h, /^isin$/);
  const iType = col(h, /^(transaktionstype|transaction type|type|handelstype)$/);
  const iName = col(h, /^(værdipapirer|værdipapir|security|instrument|navn|name)$/);
  return sheet.rows.map((r) => {
    const isin = iIsin >= 0 ? (r[iIsin] ?? '').trim().toUpperCase() : '';
    const ok = ISIN.test(isin);
    return { type: iType >= 0 ? (r[iType] ?? '').trim() : '', ...(ok ? { isin, name: (iName >= 0 ? r[iName]?.trim() : '') || isin } : {}) };
  });
}

/** Rækker, hvis beløb ikke er i kroner (en valutakonto i depotet) – Finstate regner i kroner. */
export function foreignRows(sheet: ParsedSheet, amountCol: number): number {
  const i = amountCol + 1;
  if (!/^(valuta|currency)$/.test(norm(sheet.header[i] ?? ''))) return 0;
  return sheet.rows.filter((r) => /^[A-Z]{3}$/.test((r[i] ?? '').trim()) && r[i].trim() !== 'DKK').length;
}

/** Finder køb og salg i en depot-eksport. Tom, hvis filen ikke har ISIN, antal og transaktionstype. */
export function parseBrokerTrades(sheet: ParsedSheet): BrokerParse {
  const h = sheet.header;
  const iIsin = col(h, /^isin$/);
  const iQty = col(h, /^(antal|quantity|antal stk\.?)$/);
  const iType = col(h, /^(transaktionstype|transaction type|type|handelstype)$/);
  const iDate = [col(h, /^(handelsdag|handelsdato|trade day|trade date)$/), col(h, /^(bogføringsdag|bogføringsdato|booking day|dato|date)$/)].find((i) => i >= 0) ?? -1;
  if (iIsin < 0 || iQty < 0 || iType < 0 || iDate < 0) return { trades: [], skipped: [] };
  const iName = col(h, /^(værdipapirer|værdipapir|security|instrument|navn|name)$/);
  const iPrice = col(h, /^(kurs|price|kurs pr\. stk\.)$/);
  const iCur = iPrice >= 0 ? col(h, /^(valuta|currency)$/, iPrice) : -1;
  const iAmount = col(h, /^(beløb|amount|beløb i dkk)$/);
  const iId = col(h, /^(id|transaktions-id|transaction id)$/);
  const skipped = new Map<string, number>();
  const seen = new Map<string, number>();
  const trades: BrokerTrade[] = [];
  for (const [row, r] of sheet.rows.entries()) {
    const isin = (r[iIsin] ?? '').trim().toUpperCase();
    const q = decimal(r[iQty] ?? '');
    const date = parseDate(r[iDate] ?? '');
    const type = (r[iType] ?? '').trim();
    if (!ISIN.test(isin) || !q || !date) continue;
    const sign = BUY.test(type) ? 1 : SELL.test(type) ? -1 : 0;
    if (!sign) { skipped.set(type || '(uden type)', (skipped.get(type || '(uden type)') ?? 0) + 1); continue; }
    const amt = iAmount >= 0 ? parseAmount(r[iAmount] ?? '') : null;
    const base = iId >= 0 && r[iId]?.trim() ? `id:${r[iId].trim()}` : `${date}|${isin}|${q}|${amt ?? ''}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    trades.push({
      ref: `bt-${hash(`${base}|${n}`)}`,
      row, date, isin,
      name: (iName >= 0 ? r[iName]?.trim() : '') || isin,
      qty: sign * Math.abs(q),
      price: iPrice >= 0 ? decimal(r[iPrice] ?? '') : undefined,
      currency: iCur >= 0 ? r[iCur]?.trim() || undefined : undefined,
      amount: amt !== null ? Math.abs(amt) : undefined,
    });
  }
  return { trades, skipped: [...skipped].map(([type, count]) => ({ type, count })) };
}

/** Pladsholder-symbol for et papir, der endnu ikke er fundet hos kursleverandøren. */
export const isinSymbol = (isin: string) => `isin:${isin}`;
export const isUnresolved = (h: Holding) => h.symbol.startsWith('isin:');

/** Handler, der ikke allerede er lagt ind på depotet. */
export function newTrades(d: AppData, accountId: string, trades: BrokerTrade[]): BrokerTrade[] {
  const refs = new Set((d.holdings ?? []).filter((h) => h.accountId === accountId).flatMap((h) => h.changes.map((c) => c.ref).filter(Boolean)));
  return trades.filter((t) => !refs.has(t.ref));
}

/** Lægger handlerne ind i depotets beholdning (ét papir pr. ISIN). Allerede kendte handler springes over. */
export function withBrokerTrades(d: AppData, accountId: string, trades: BrokerTrade[]): { data: AppData; added: number } {
  const fresh = newTrades(d, accountId, trades);
  if (!fresh.length) return { data: d, added: 0 };
  const hs = [...(d.holdings ?? [])];
  for (const t of fresh) {
    let i = hs.findIndex((h) => h.accountId === accountId && (h.isin === t.isin || h.symbol === isinSymbol(t.isin)));
    if (i < 0) { hs.push({ id: uid('hold'), symbol: isinSymbol(t.isin), accountId, isin: t.isin, name: t.name, changes: [] }); i = hs.length - 1; }
    const change = { id: uid('hc'), date: t.date, qty: t.qty, ref: t.ref, ...(t.amount !== undefined ? { amount: t.amount } : {}), ...(t.price !== undefined ? { price: t.price } : {}), ...(t.currency ? { currency: t.currency } : {}) };
    hs[i] = { ...hs[i], isin: hs[i].isin ?? t.isin, name: hs[i].name ?? t.name, changes: [...hs[i].changes, change] };
  }
  return { data: { ...d, holdings: hs }, added: fresh.length };
}

/** Kobler et papir til kursleverandørens symbol. Har depotet allerede papiret under det symbol, lægges de sammen. */
export function withSymbol(d: AppData, holdingId: string, symbol: string): AppData {
  const hs = d.holdings ?? [];
  const h = hs.find((x) => x.id === holdingId);
  if (!h) return d;
  const twin = hs.find((x) => x.id !== h.id && x.accountId === h.accountId && x.symbol === symbol);
  if (twin) return { ...d, holdings: hs.filter((x) => x.id !== h.id).map((x) => (x === twin ? { ...x, isin: x.isin ?? h.isin, name: x.name ?? h.name, changes: [...x.changes, ...h.changes] } : x)) };
  return { ...d, holdings: hs.map((x) => (x === h ? { ...x, symbol } : x)) };
}

/** Gennemsnitlig købspris (øre pr. stk.) ud fra handlernes beløb – kun når alle køb har et beløb. */
export function avgCost(h: Holding): number | undefined {
  const buys = h.changes.filter((c) => c.qty > 0);
  if (!buys.length || buys.some((c) => c.amount === undefined)) return undefined;
  const qty = buys.reduce((s, c) => s + c.qty, 0);
  return Math.round(buys.reduce((s, c) => s + c.amount!, 0) / qty);
}

// ------------------------------------------------------------------ handlerne på kontantkontoen

export interface TradeTx {
  tx: Tx;
  holding: Holding;
  change: HoldingChange;
  /** Bogført som intern flytning til depotet? Ellers tæller købet som afkast (og salget som tab). */
  ok: boolean;
}

/**
 * Finder bank-transaktionerne for depotets køb/salg fra eksporten og om de er bogført som flytning til depotet. Er de
 * ikke, ser købet ud som afkast i depotet. Transaktionen kendes på handlens nøgle (importeret sammen) – ellers på
 * samme beløb, bogført 0–10 dage efter handelsdagen. Har depotet en kontantkonto, ledes der kun dér, og aldrig på et
 * andet depots kontantkonto: to depoter kan sagtens have købt for samme beløb.
 */
export function tradeTxs(d: AppData, resolved: Map<string, Resolved>, accountId: string): TradeTx[] {
  const used = new Set<string>();
  const out: TradeTx[] = [];
  const byAmount = new Map<number, Tx[]>();
  const cash = d.accounts.find((a) => a.id === accountId)?.cashAccountId;
  const others = new Set(d.accounts.filter((a) => a.id !== accountId && a.cashAccountId && a.cashAccountId !== cash).map((a) => a.cashAccountId!));
  const byRef = new Map<string, Tx>();
  for (const t of d.txs) {
    if (cash ? t.accountId !== cash : others.has(t.accountId)) continue;
    if (t.paper?.ref) { byRef.set(t.paper.ref, t); continue; }
    const same = byAmount.get(t.amount);
    if (same) same.push(t); else byAmount.set(t.amount, [t]);
  }
  for (const h of (d.holdings ?? []).filter((x) => x.accountId === accountId)) {
    for (const c of h.changes) {
      if (c.amount === undefined || !c.ref) continue;
      const cands = (byAmount.get(c.qty > 0 ? -c.amount : c.amount) ?? [])
        .filter((t) => !used.has(t.id) && t.date >= addDays(c.date, -3) && t.date <= addDays(c.date, 10))
        .sort((a, b) => Math.abs(Date.parse(a.date) - Date.parse(c.date)) - Math.abs(Date.parse(b.date) - Date.parse(c.date)));
      const tx = byRef.get(c.ref) ?? cands[0];
      if (!tx) continue;
      used.add(tx.id);
      const ok = !!resolved.get(tx.id)?.lines.some((l) => l.type === 'internal' && l.targetAccountId === accountId);
      out.push({ tx, holding: h, change: c, ok });
    }
  }
  return out;
}

/** Bogfører transaktionerne som intern flytning til depotet. Transaktioner, du selv har opdelt, røres ikke. */
export function withTradesAsTransfers(d: AppData, accountId: string, txIds: string[]): { data: AppData; changed: number; skipped: number } {
  const ids = new Set(txIds);
  let changed = 0, skipped = 0;
  const txs = d.txs.map((t) => {
    if (!ids.has(t.id)) return t;
    if (t.splits?.length) { skipped++; return t; }
    changed++;
    return { ...t, manual: { type: 'internal' as const, targetAccountId: accountId } };
  });
  return { data: { ...d, txs }, changed, skipped };
}
