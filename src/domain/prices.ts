/**
 * Depotværdi ud fra beholdning × kurs: kurserne hentes (via Finstate-serveren) og gemmes i dine data;
 * beholdningen taster du selv eller får fra en Nordnet-eksport. Herfra estimeres værdien ved hver måneds udgang og
 * lægges ind som værdiansættelser på depotet – så nettoformuen følger kurserne måned for måned. Værdier, du selv taster,
 * tæller altid: estimatet lægges ud imellem dem.
 */
import { tradeTxs } from './brokerTrades';
import { resolveAll } from './classify';
import { addDays, uid } from './util';
import { addMonths } from './goals';
import type { AppData, Holding, PriceSeries } from './types';

/** Seneste kurs på eller før datoen. */
export function priceAt(s: PriceSeries | undefined, date: string): { date: string; price: number } | undefined {
  if (!s?.days.length) return undefined;
  let lo = 0, hi = s.days.length - 1, hit = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (s.days[m][0] <= date) { hit = m; lo = m + 1; } else hi = m - 1;
  }
  return hit < 0 ? undefined : { date: s.days[hit][0], price: s.days[hit][1] };
}

/** Antal stk. ved udgangen af datoen. */
export function qtyAt(h: Holding, date: string): number {
  const q = h.changes.reduce((s, c) => (c.date <= date ? s + c.qty : s), 0);
  return Math.abs(q) < 1e-9 ? 0 : q;
}

/** Fletter nye kurser ind i de gamle (samme dato: den nye vinder). */
export function mergeDays(old: [string, number][], add: [string, number][]): [string, number][] {
  const m = new Map(old);
  for (const [d, v] of add) m.set(d, v);
  return [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/** Hvorfra der skal hentes kurser for et papir: dagen efter den sidste kendte kurs – ellers fra den første beholdning (eller regnskabets start). */
export function fetchFrom(d: AppData, symbol: string): string {
  const s = d.prices?.[symbol];
  if (s?.days.length) return addDays(s.days[s.days.length - 1][0], -5); // lidt overlap: rettede kurser kommer med
  const first = (d.holdings ?? []).filter((h) => h.symbol === symbol).flatMap((h) => h.changes.map((c) => c.date)).sort()[0];
  const start = addDays(d.settings.bookStart, -7);
  return first && first < start ? addDays(first, -7) : start;
}

export interface DepotValue { value: number; priceDate?: string; missing: string[] }

/** Papirernes værdi i depotet ved udgangen af datoen. `missing` = papirer med beholdning, men uden kurs. */
export function depotValueAt(d: AppData, accountId: string, date: string): DepotValue {
  let value = 0, priceDate: string | undefined;
  const missing: string[] = [];
  for (const h of (d.holdings ?? []).filter((x) => x.accountId === accountId)) {
    const q = qtyAt(h, date);
    if (!q) continue;
    const p = priceAt(d.prices?.[h.symbol], date);
    if (!p) { missing.push(h.symbol); continue; }
    value += Math.round(q * p.price);
    if (!priceDate || p.date > priceDate) priceDate = p.date;
  }
  return { value, priceDate, missing };
}

const monthEndsBetween = (from: string, to: string): string[] => {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  for (;;) {
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const end = addDays(next, -1);
    if (end > to) break;
    if (end >= from) out.push(end);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
};

/**
 * Datoerne, depotet får en værdi: hver måneds udgang fra regnskabets start (eller første køb) og frem –
 * plus den seneste kurs i indeværende måned. Kun datoer, hvor alle papirer med beholdning har en kurs.
 */
export function depotValuePoints(d: AppData, accountId: string, today: string): { date: string; value: number }[] {
  const hs = (d.holdings ?? []).filter((h) => h.accountId === accountId && h.changes.length);
  if (!hs.length) return [];
  const first = hs.flatMap((h) => h.changes.map((c) => c.date)).sort()[0];
  const from = first > d.settings.bookStart ? first : d.settings.bookStart;
  const dates = monthEndsBetween(from, today);
  if (d.settings.bookStart >= from && !dates.includes(d.settings.bookStart)) dates.unshift(d.settings.bookStart);
  // Er de første papirer købt for penge, der er flyttet hertil i regnskabet, var depotet tomt dagen før. Uden den værdi
  // ville kursændringen frem til den første månedsafslutning ligne noget, du ejede fra starten.
  if (first > d.settings.bookStart) {
    const paid = new Set(tradeTxs(d, resolveAll(d), accountId).filter((x) => x.ok).map((x) => x.change.id));
    const before = addDays(first, -1);
    if (hs.every((h) => h.changes.every((c) => c.date !== first || paid.has(c.id))) && !dates.includes(before)) dates.unshift(before);
  }
  const out: { date: string; value: number }[] = [];
  for (const date of dates) {
    const v = depotValueAt(d, accountId, date);
    if (!v.missing.length) out.push({ date, value: v.value });
  }
  // Indeværende måned: værdien ved den seneste kurs.
  const now = depotValueAt(d, accountId, today);
  if (!now.missing.length && now.priceDate && now.priceDate > (out[out.length - 1]?.date ?? '') && now.priceDate <= today) out.push({ date: now.priceDate, value: now.value });
  return out;
}

/** Dage mellem to ISO-datoer. */
const dayDiff = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

/**
 * Penge, der er kommet ind i depotet ud over handlerne i beholdningen (fx indskud, der står som kontanter i depotet),
 * lagt sammen til og med datoen: flytninger til depotet i regnskabet − handlernes beløb.
 */
export function otherMoney(d: AppData, accountId: string): (date: string) => number {
  const ev: [string, number][] = [];
  const resolved = resolveAll(d);
  for (const t of d.txs) {
    for (const l of resolved.get(t.id)?.lines ?? []) if (l.type === 'internal' && l.targetAccountId === accountId) ev.push([t.date, -l.amount]);
  }
  // Handler, hvis bank-transaktion ikke er en flytning til depotet, har ikke flyttet penge hertil – de trækkes ikke fra
  // (så bliver afkastet forkert, og kurskortet advarer). Handler uden bank-transaktion antages betalt med flytninger.
  const loose = new Set(tradeTxs(d, resolved, accountId).filter((x) => !x.ok).map((x) => x.change.id));
  for (const h of (d.holdings ?? []).filter((x) => x.accountId === accountId)) for (const c of h.changes) if (!loose.has(c.id)) ev.push([c.date, -tradeCost(d, h, c)]);
  ev.sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const cum: [string, number][] = [];
  let sum = 0;
  for (const [dt, v] of ev) { sum += v; if (cum.length && cum[cum.length - 1][0] === dt) cum[cum.length - 1][1] = sum; else cum.push([dt, sum]); }
  return (date) => {
    let lo = 0, hi = cum.length - 1, hit = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (cum[m][0] <= date) { hit = cum[m][1]; lo = m + 1; } else hi = m - 1; }
    return hit;
  };
}

/**
 * Forskellen mellem dine egne værdier og beholdning × kurs på samme dato (fx kontanter i depotet eller papirer,
 * du ikke har registreret). Indskud ud over handlerne hopper ind på dagen; resten lægges lineært ud mellem dine
 * værdier, så estimatet rammer dem præcist.
 */
export function anchorOffset(d: AppData, accountId: string): (date: string) => number {
  const M = otherMoney(d, accountId);
  const anchors = d.valuations
    .filter((v) => v.accountId === accountId && !v.auto)
    .map((v) => ({ date: v.date, calc: depotValueAt(d, accountId, v.date), value: v.value }))
    .filter((a) => !a.calc.missing.length)
    .map((a) => ({ date: a.date, r: a.value - a.calc.value - M(a.date) }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!anchors.length) return () => 0;
  const rest = (date: string) => {
    if (date <= anchors[0].date) return anchors[0].r;
    const last = anchors[anchors.length - 1];
    if (date >= last.date) return last.r;
    const i = anchors.findIndex((a) => a.date > date);
    const a = anchors[i - 1], b = anchors[i];
    return Math.round(a.r + (b.r - a.r) * (dayDiff(a.date, date) / dayDiff(a.date, b.date)));
  };
  return (date) => rest(date) + M(date);
}

/**
 * Lægger estimerede depotværdier ind (beregnet ud fra beholdning × kurs). Værdier, du selv har tastet, tæller altid:
 * de bliver stående, får intet estimat på samme dato, og estimatet imellem dem justeres, så det rammer dem.
 * Tidligere estimater på depotet erstattes.
 */
export function withDepotValues(d: AppData, accountId: string, today: string): { data: AppData; written: number; anchors: number } {
  const manual = d.valuations.filter((v) => v.accountId === accountId && !v.auto);
  const manualDates = new Set(manual.map((v) => v.date));
  const off = anchorOffset(d, accountId);
  const old = new Map(d.valuations.filter((v) => v.accountId === accountId && v.auto).map((v) => [v.date, v]));
  const add = depotValuePoints(d, accountId, today)
    .filter((p) => !manualDates.has(p.date))
    .map((p) => {
      const ex = old.get(p.date);
      return { id: ex?.id ?? uid('val'), accountId, date: p.date, value: p.value + off(p.date), adjustments: ex?.adjustments ?? [], note: ex?.note, auto: 'prices' as const };
    });
  const keep = d.valuations.filter((v) => v.accountId !== accountId || !v.auto);
  return { data: { ...d, valuations: [...keep, ...add] }, written: add.length, anchors: manual.length };
}

/** Har depotet estimater fra kurser? Så skal de regnes om, når du retter en af dine egne værdier. */
export const hasEstimates = (d: AppData, accountId: string) =>
  d.valuations.some((v) => v.accountId === accountId && v.auto) && (d.holdings ?? []).some((h) => h.accountId === accountId);

/** Depoter, der har en beholdning. */
export const depotIds = (d: AppData): string[] => [...new Set((d.holdings ?? []).map((h) => h.accountId))];

/** Gemmer hentede kurser for et papir. */
export function withPrices(d: AppData, h: Omit<PriceSeries, 'fetchedAt'>, now = new Date().toISOString()): AppData {
  const old = d.prices?.[h.symbol];
  return { ...d, prices: { ...d.prices, [h.symbol]: { ...h, days: mergeDays(old?.days ?? [], h.days), fetchedAt: now } } };
}

// ------------------------------------------------------------------ grafer: kurs og gevinst

/** Højst `max` punkter jævnt fordelt (det sidste kommer altid med) – så lange kursserier kan tegnes. */
export function sample<T>(xs: T[], max: number): T[] {
  if (xs.length <= max) return xs;
  const step = (xs.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => xs[Math.round(i * step)]);
}

/** Hvad en handel kostede (+) eller gav (−) i kroner: eksportens beløb – ellers antal × dagens kurs. */
export function tradeCost(d: AppData, h: Holding, c: Holding['changes'][number]): number {
  const amt = c.amount ?? Math.round(Math.abs(c.qty) * (priceAt(d.prices?.[h.symbol], c.date)?.price ?? 0));
  return c.qty > 0 ? amt : -amt;
}

export interface GainPoint { date: string; value: number; invested: number; gain: number }
export interface Gain {
  /** Værdien ved start (fx sidste års ultimo) – gevinsten regnes herfra. */
  start: number;
  points: GainPoint[];
}

/**
 * Gevinst siden `from` (fx 31.12. sidste år, så den starter forfra hvert år): værdi nu − værdi ved start − det, du har
 * sat ind netto i mellemtiden (køb − salg). Indskud tæller altså ikke som gevinst, og et salg får den ikke til at forsvinde.
 * Med `offset` (se anchorOffset) følger værdien depotets estimat, så gevinsten ved årets udgang rammer årets afkast i
 * regnskabet, når du har tastet ultimo – især med `invested` = regnskabets flytninger til depotet (også indskud, der ikke
 * er handler). Giver undefined, hvis der mangler en kurs ved start.
 */
export function gainSeries(d: AppData, holdings: Holding[], from: string, to: string, opts: { offset?: (date: string) => number; invested?: (from: string, to: string) => number; max?: number } = {}): Gain | undefined {
  const hs = holdings.filter((h) => h.changes.length && d.prices?.[h.symbol]?.days.length);
  if (!hs.length || to <= from) return undefined;
  const valueAt = (date: string): number | undefined => {
    let v = 0;
    for (const h of hs) {
      const q = qtyAt(h, date);
      if (!q) continue;
      const p = priceAt(d.prices![h.symbol], date);
      if (!p) return undefined;
      v += Math.round(q * p.price);
    }
    return v + (opts.offset?.(date) ?? 0);
  };
  const start = valueAt(from);
  if (start === undefined) return undefined;
  // Periodens sidste dag er altid med (ikke kun sidste handelsdag), så perioder i træk lægges præcis sammen.
  const dates = [...new Set([...hs.flatMap((h) => d.prices![h.symbol].days.map(([x]) => x)).filter((x) => x > from && x <= to), to])].sort();
  const points: GainPoint[] = [{ date: from, value: start, invested: 0, gain: 0 }];
  for (const date of sample(dates, opts.max ?? 260)) {
    const value = valueAt(date);
    if (value === undefined) continue;
    let invested = 0;
    if (opts.invested) invested = opts.invested(from, date);
    else for (const h of hs) for (const c of h.changes) if (c.date > from && c.date <= date) invested += tradeCost(d, h, c);
    points.push({ date, value, invested, gain: value - start - invested });
  }
  return points.length > 1 ? { start, points } : undefined;
}

/** Årene med en beholdning (fra første køb til i dag) – til at vælge årets gevinst. */
export function holdingYears(holdings: Holding[], today: string): number[] {
  const first = holdings.flatMap((h) => h.changes.map((c) => c.date)).sort()[0];
  if (!first) return [];
  const out: number[] = [];
  for (let y = Number(first.slice(0, 4)); y <= Number(today.slice(0, 4)); y++) out.push(y);
  return out;
}

/** Links til at se papiret andre steder (åbnes i browseren – Finstate sender intet med). */
export function paperLinks(symbol: string, name: string, isin?: string): { label: string; url: string }[] {
  const GOOGLE: Record<string, string> = { CO: 'CPH', ST: 'STO', OL: 'OSL', HE: 'HEL', AS: 'AMS', DE: 'ETR', F: 'FRA', L: 'LON', PA: 'EPA', MI: 'BIT', SW: 'SWX', BR: 'EBR', MC: 'BME', VI: 'VIE', IR: 'ISE' };
  const m = symbol.match(/^([A-Z0-9.^-]+?)\.([A-Z]{1,2})$/);
  const google = m && GOOGLE[m[2]] ? `https://www.google.com/finance/quote/${encodeURIComponent(m[1])}:${GOOGLE[m[2]]}` : `https://www.google.com/search?q=${encodeURIComponent(`${name} kurs`)}`;
  return [
    { label: 'Yahoo Finance', url: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}` },
    { label: 'Google', url: google },
    { label: 'Nordnet', url: `https://www.google.com/search?q=${encodeURIComponent(`${isin ?? name} site:nordnet.dk`)}` },
  ];
}

// ------------------------------------------------------------------ hvor kommer værdien fra?

/** Følger posten kurser (har den en beholdning)? */
export const tracksPrices = (d: AppData, accountId: string) => (d.holdings ?? []).some((h) => h.accountId === accountId && h.changes.length);

export interface ValueSource {
  kind: 'own' | 'estimate';
  /** Datoen for værdien (seneste på eller før den spurgte dato). */
  date: string;
}

/** Den værdi, posten står til på datoen: din egen (tastet) eller et vejledende estimat ud fra kurser. */
export function valueSource(d: AppData, accountId: string, date: string): ValueSource | undefined {
  let best: { date: string; auto?: string } | undefined;
  for (const v of d.valuations) if (v.accountId === accountId && v.date <= date && (!best || v.date > best.date)) best = v;
  return best ? { kind: best.auto ? 'estimate' : 'own', date: best.date } : undefined;
}

// ------------------------------------------------------------------ perioder til graferne (som hos en netbroker)

export type SpanId = '1d' | '1w' | '1m' | '3m' | '6m' | 'ytd' | '1y' | '3y' | '5y' | 'max' | `y${number}`;
export const SPANS: { id: SpanId; label: string; title: string }[] = [
  { id: '1d', label: '1D', title: 'I dag (seneste handelsdag)' },
  { id: '1w', label: '1U', title: 'Seneste uge' },
  { id: '1m', label: '1M', title: 'Seneste måned' },
  { id: '3m', label: '3M', title: 'Seneste 3 måneder' },
  { id: '6m', label: '6M', title: 'Seneste 6 måneder' },
  { id: 'ytd', label: 'I år', title: 'Siden nytår (regnskabsåret indtil nu)' },
  { id: '1y', label: '1Å', title: 'Seneste år' },
  { id: '3y', label: '3Å', title: 'Seneste 3 år' },
  { id: '5y', label: '5Å', title: 'Seneste 5 år' },
  { id: 'max', label: 'Max', title: 'Hele perioden med kurser / siden første køb' },
];

/** Datoerne for en periode: gevinsten regnes fra værdien ved `from` (dagen før). Et regnskabsår er `y2025`. */
export function spanRange(id: SpanId, today: string, first: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4));
  const m = id.match(/^y(\d{4})$/);
  if (m) { const yy = Number(m[1]); const end = `${yy}-12-31`; return { from: `${yy - 1}-12-31`, to: end < today ? end : today }; }
  const back = (months: number) => addMonths(today, -months);
  switch (id) {
    case '1d': return { from: addDays(today, -1), to: today };
    case '1w': return { from: addDays(today, -7), to: today };
    case '1m': return { from: back(1), to: today };
    case '3m': return { from: back(3), to: today };
    case '6m': return { from: back(6), to: today };
    case 'ytd': return { from: `${y - 1}-12-31`, to: today };
    case '1y': return { from: back(12), to: today };
    case '3y': return { from: back(36), to: today };
    case '5y': return { from: back(60), to: today };
    default: return { from: addDays(first, -1), to: today };
  }
}

/** Gevinst eller tab pr. måned i et år (for papirerne – eller depotet med offset/invested som i gainSeries). */
export function monthlyGains(d: AppData, holdings: Holding[], year: number, today: string, opts: Parameters<typeof gainSeries>[4] = {}): { month: string; gain: number; partial: boolean }[] {
  const out: { month: string; gain: number; partial: boolean }[] = [];
  for (let mo = 1; mo <= 12; mo++) {
    const start = `${year}-${String(mo).padStart(2, '0')}-01`;
    if (start > today) break;
    const from = addDays(start, -1);
    const end = addDays(addMonths(start, 1), -1);
    const to = end < today ? end : today;
    const g = gainSeries(d, holdings, from, to, { ...opts, max: 2 });
    if (g) out.push({ month: start.slice(0, 7), gain: g.points[g.points.length - 1].gain, partial: to < end });
  }
  return out;
}
