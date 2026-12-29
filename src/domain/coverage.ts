/**
 * Hvilke datoer har en bankkonto data for – inden for ét financial statement? Importer-siden skal være periode-afhængig:
 * et 2024-regnskab skal ikke vise, at der er data til 2026 (eller omvendt), og "hent automatisk" skal hente netop det,
 * der mangler i perioden.
 */
import type { Account, AppData, FetchStatus, Period } from './types';
import { addDays, dayDiff } from './util';

/** Huller på mere end så mange dage uden transaktioner eller importeret periode regnes som manglende data. */
export const GAP_DAYS = 35;

export interface PeriodCoverage {
  /** Første og sidste dato med data inden for perioden. */
  first?: string;
  last?: string;
  /** Huller (fra–til) inden for perioden uden data. */
  gaps: [string, string][];
  /** Perioden er dækket fra start til slut (eller til i dag). */
  complete: boolean;
}

/** Datoer, kontoen har data for: transaktionernes datoer og de perioder, filer/hentninger har dækket. */
function intervals(d: AppData, accountId: string): [string, string][] {
  const iv: [string, string][] = [];
  for (const t of d.txs) if (t.accountId === accountId) iv.push([t.date, t.date]);
  for (const r of d.imports ?? []) if (r.accountId === accountId && r.from && r.to) iv.push([r.from, r.to]);
  iv.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  // Flet: to stykker hænger sammen, hvis der er højst GAP_DAYS imellem.
  const out: [string, string][] = [];
  for (const [f, t] of iv) {
    const cur = out[out.length - 1];
    if (cur && dayDiff(cur[1], f) <= GAP_DAYS) { if (t > cur[1]) cur[1] = t; } else out.push([f, t]);
  }
  return out;
}

export function coverageIn(d: AppData, accountId: string, p: Pick<Period, 'start' | 'end'>, today = new Date().toISOString().slice(0, 10)): PeriodCoverage {
  const end = p.end < today ? p.end : today;
  // Lidt før og efter perioden tæller med, så en transaktion den 2. januar ikke giver et hul i starten.
  const inP = intervals(d, accountId)
    .filter(([f, t]) => t >= addDays(p.start, -GAP_DAYS) && f <= addDays(end, GAP_DAYS))
    .map(([f, t]) => [f < p.start ? p.start : f, t > end ? end : t] as [string, string])
    .filter(([f, t]) => f <= t);
  if (!inP.length) return { gaps: [[p.start, end]], complete: false };
  const gaps: [string, string][] = [];
  if (dayDiff(p.start, inP[0][0]) > 14) gaps.push([p.start, addDays(inP[0][0], -1)]);
  for (let i = 1; i < inP.length; i++) gaps.push([addDays(inP[i - 1][1], 1), addDays(inP[i][0], -1)]);
  const last = inP[inP.length - 1][1];
  if (dayDiff(last, end) > 14) gaps.push([addDays(last, 1), end]);
  return { first: inP[0][0], last, gaps, complete: !gaps.length };
}

/**
 * "Automatisk": hent fra det første sted i perioden, hvor der mangler data, til periodens slut (eller i dag).
 * Mangler intet, hentes den sidste uge igen (så sene bogføringer kommer med – dubletter springes over).
 */
export function autoRange(d: AppData, accountId: string, p: Pick<Period, 'start' | 'end'>, today = new Date().toISOString().slice(0, 10)): { from: string; to: string; complete: boolean } {
  const to = p.end < today ? p.end : today;
  const c = coverageIn(d, accountId, p, today);
  if (c.gaps.length) return { from: c.gaps[0][0], to, complete: false };
  const week = addDays(to, -7);
  return { from: week < p.start ? p.start : week, to, complete: true };
}

/** Den seneste hentning, der rører perioden (hentninger uden kendt periode: kun i perioden, de blev lavet i). */
export function lastFetchIn(a: Pick<Account, 'bankFetch' | 'bankFetches'>, p: Pick<Period, 'start' | 'end'>): FetchStatus | undefined {
  const all = [...(a.bankFetches ?? []), ...(a.bankFetch && !a.bankFetches?.length ? [a.bankFetch] : [])];
  return all
    .filter((f) => (f.from && f.to ? f.from <= p.end && f.to >= p.start : f.at.slice(0, 10) >= p.start && f.at.slice(0, 10) <= p.end))
    .sort((x, y) => (x.at < y.at ? 1 : -1))[0];
}
