/**
 * Depotværdi ud fra beholdning × kurs: kurserne hentes (via Finstate-serveren) og gemmes i dine data;
 * beholdningen taster du selv eller får fra en Nordnet-eksport. Herfra estimeres værdien ved hver måneds udgang og
 * lægges ind som værdiansættelser på depotet – så nettoformuen følger kurserne måned for måned. Værdier, du selv taster,
 * tæller altid: estimatet lægges ud imellem dem.
 */
import { addDays, uid } from './util';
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
 * Forskellen mellem dine egne værdier og beholdning × kurs på samme dato (fx kontanter i depotet eller papirer,
 * du ikke har registreret) – lagt lineært ud mellem dine værdier, så estimatet rammer dem præcist.
 */
export function anchorOffset(d: AppData, accountId: string): (date: string) => number {
  const anchors = d.valuations
    .filter((v) => v.accountId === accountId && !v.auto)
    .map((v) => ({ date: v.date, calc: depotValueAt(d, accountId, v.date), value: v.value }))
    .filter((a) => !a.calc.missing.length)
    .map((a) => ({ date: a.date, off: a.value - a.calc.value }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!anchors.length) return () => 0;
  return (date) => {
    if (date <= anchors[0].date) return anchors[0].off;
    const last = anchors[anchors.length - 1];
    if (date >= last.date) return last.off;
    const i = anchors.findIndex((a) => a.date > date);
    const a = anchors[i - 1], b = anchors[i];
    return Math.round(a.off + (b.off - a.off) * (dayDiff(a.date, date) / dayDiff(a.date, b.date)));
  };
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
