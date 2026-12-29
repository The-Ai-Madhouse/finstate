/**
 * Værdier over tid fra en fil (fx et depots værdi dag for dag fra en netbank/netbroker):
 * find dato- og værdikolonnen, behold én værdi pr. måned og læg dem ind som værdiansættelser.
 * Alt sker lokalt – filen sendes ingen steder hen.
 */
import { withValuation } from './accountTypes';
import { parseCsv, type ParsedSheet } from './csv';
import { parseAmount, parseDate } from './format';
import type { Account, AppData } from './types';

export interface ValuePoint { date: string; value: number }

export interface ValueSheet {
  sheet: ParsedSheet;
  dateCol: number;
  /** Kolonner med tal – den mest sandsynlige værdikolonne først. */
  valueCols: { index: number; name: string }[];
}

const VALUE_HINT = /(markedsværdi|værdi|vaerdi|value|market value|saldo|balance|beholdning|formue|samlet|total|portefølje|portfolio|depot)/i;
const NOT_VALUE = /(antal|quantity|kurs|price|pris|afkast|return|ændring|change|%|procent|indskud|deposit|id)/i;

/** Læser en CSV med en datokolonne og mindst én talkolonne. Giver undefined, hvis der ikke er sådan to. */
export function readValueSheet(text: string): ValueSheet | undefined {
  const sheet = parseCsv(text);
  if (!sheet.rows.length) return undefined;
  const cols = sheet.header.length;
  const share = (i: number, ok: (s: string) => boolean) => {
    const cells = sheet.rows.map((r) => r[i] ?? '').filter((c) => c.trim());
    return cells.length ? cells.filter(ok).length / cells.length : 0;
  };
  let dateCol = -1, best = 0.6;
  for (let i = 0; i < cols; i++) {
    const sh = share(i, (c) => parseDate(c) !== null);
    if (sh > best) { best = sh; dateCol = i; }
  }
  if (dateCol < 0) return undefined;
  const score = (name: string) => (VALUE_HINT.test(name) ? 2 : 0) - (NOT_VALUE.test(name) ? 1 : 0);
  const valueCols = sheet.header
    .map((name, index) => ({ index, name: name || `Kolonne ${index + 1}` }))
    .filter((c) => c.index !== dateCol && share(c.index, (s) => parseAmount(s) !== null) > 0.8)
    .sort((a, b) => score(b.name) - score(a.name) || b.index - a.index);
  if (!valueCols.length) return undefined;
  return { sheet, dateCol, valueCols };
}

/** Værdierne fra en kolonne, sorteret efter dato (samme dato flere gange: den sidste række vinder). */
export function seriesFrom(vs: ValueSheet, valueCol: number): ValuePoint[] {
  const byDate = new Map<string, number>();
  for (const r of vs.sheet.rows) {
    const date = parseDate(r[vs.dateCol] ?? '');
    const value = parseAmount(r[valueCol] ?? '');
    if (date && value !== null) byDate.set(date, value);
  }
  return [...byDate].map(([date, value]) => ({ date, value })).sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Den sidste værdi i hver måned (det er den, månedsgrafen og regnskabet bruger). */
export function lastPerMonth(points: ValuePoint[]): ValuePoint[] {
  const m = new Map<string, ValuePoint>();
  for (const p of points) {
    const k = p.date.slice(0, 7);
    const ex = m.get(k);
    if (!ex || p.date >= ex.date) m.set(k, p);
  }
  return [...m.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Lægger værdierne ind på posten. En værdi på en dato, der allerede har en værdi, overskriver den;
 * de øvrige værdier (fx dem du selv har tastet) bliver stående.
 */
export function withValueSeries(d: AppData, acc: Pick<Account, 'id' | 'side'>, points: ValuePoint[]): { data: AppData; added: number; updated: number } {
  let data = d, added = 0, updated = 0;
  for (const p of points) {
    const ex = data.valuations.find((v) => v.accountId === acc.id && v.date === p.date);
    if (ex) { if (ex.value !== (acc.side === 'liability' ? -Math.abs(p.value) : p.value)) updated++; } else added++;
    data = withValuation(data, acc, p.date, p.value);
  }
  return { data, added, updated };
}
