/**
 * Køb og salg af værdipapirer fra en depot-eksport (fx Nordnet): hvilket papir (ISIN), hvor mange og til hvilken kurs.
 * Bruges til at opbygge beholdningen i et depot, så depotværdien kan estimeres ud fra kurserne (se prices.ts).
 */
import type { ParsedSheet } from './csv';
import { parseAmount, parseDate } from './format';
import type { AppData, Holding } from './types';
import { hash, uid } from './util';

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
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const col = (h: string[], re: RegExp, after = -1) => h.findIndex((c, i) => i > after && re.test(norm(c)));

const BUY = /^(køb|købt|buy|bought|purchase|indskud|indskud vp|indlæg|deposit of securities|overførsel ind|indgående|tildeling)\b/i;
const SELL = /^(salg|sælg|solgt|sell|sold|sale|udtag|udtag vp|overførsel ud|udgående|withdrawal of securities|indfrielse|udtrækning)\b/i;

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
  for (const r of sheet.rows) {
    const isin = (r[iIsin] ?? '').trim().toUpperCase();
    const q = decimal(r[iQty] ?? '');
    const date = parseDate(r[iDate] ?? '');
    const type = (r[iType] ?? '').trim();
    if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) || !q || !date) continue;
    const sign = BUY.test(type) ? 1 : SELL.test(type) ? -1 : 0;
    if (!sign) { skipped.set(type || '(uden type)', (skipped.get(type || '(uden type)') ?? 0) + 1); continue; }
    const amt = iAmount >= 0 ? parseAmount(r[iAmount] ?? '') : null;
    const base = iId >= 0 && r[iId]?.trim() ? `id:${r[iId].trim()}` : `${date}|${isin}|${q}|${amt ?? ''}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    trades.push({
      ref: `bt-${hash(`${base}|${n}`)}`,
      date, isin,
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
