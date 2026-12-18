/** Startdata til demo-tilstanden (npm run demo): fem års fiktive financial statements og to gemte versioner. */
import { versionSummary } from '../domain/diff';
import { SHOWCASE_LAST_DAY, showcaseData } from '../domain/showcase';
import type { AppData } from '../domain/types';
import type { Version } from './versions';

/** Data, som de så ud på en given dag (til versionerne). */
function asOf(d: AppData, day: string, opts: { dropPeriodsAfter?: string } = {}): AppData {
  const txs = d.txs.filter((t) => t.date <= day);
  const ids = new Set(txs.map((t) => t.id));
  return {
    ...d,
    txs,
    imports: d.imports.map((i) => ({ ...i, txIds: i.txIds.filter((id) => ids.has(id)) })).filter((i) => i.txIds.length),
    valuations: d.valuations.filter((v) => v.date <= day),
    periods: opts.dropPeriodsAfter ? d.periods.filter((p) => p.start <= opts.dropPeriodsAfter!) : d.periods,
    matches: d.matches.filter((m) => m.keys.every((k) => !k.startsWith('tx:') || ids.has(k.slice(3)))),
  };
}

function version(id: string, name: string, createdAt: string, data: AppData, note?: string): Version {
  return { id, name, note, createdAt, summary: versionSummary(data), data };
}

export function demoSeed(): { state: string; versions: Record<string, string> } {
  const data = showcaseData();
  const v = [
    version('20260115-091500-aarsafslutning-2025', 'Årsafslutning 2025', '2026-01-15T09:15:00.000Z', asOf(data, '2025-12-31', { dropPeriodsAfter: '2025-12-31' }),
      'Alt kategoriseret og afstemt – balancen bekræftet.'),
    version('20261102-201000-oktober-gennemgaaet', 'Oktober gennemgået', '2026-11-02T20:10:00.000Z', asOf(data, '2026-10-31')),
  ];
  return {
    state: JSON.stringify({ state: { data, periodId: 'p-2026' }, version: 1 }),
    versions: Object.fromEntries(v.map((x) => [x.id, JSON.stringify(x)])),
  };
}

export { SHOWCASE_LAST_DAY };
