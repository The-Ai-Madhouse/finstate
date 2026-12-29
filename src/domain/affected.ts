/**
 * Påvirker en ændring andre financial statements end det, du har åbent? Fx en regel, der også omkategoriserer sidste års
 * transaktioner, en import med datoer i et andet år, eller en værdi pr. 31.12., der også er næste års primo.
 */
import type { Resolved } from './classify';
import type { AppData, Period } from './types';
import { addDays } from './util';

const lineKey = (r?: Resolved) => JSON.stringify(r?.lines.map((l) => [l.type, l.categoryId, l.targetAccountId, l.transitRef, l.counterparty, l.amount]) ?? null);

export interface Affected { period: Pick<Period, 'id' | 'name'>; txs: number; values: number }

export function otherPeriodsAffected(
  prev: AppData, prevRes: Map<string, Resolved>, next: AppData, nextRes: Map<string, Resolved>, openPeriodId?: string,
): Affected[] {
  const txDates: string[] = [];
  const pTx = new Map(prev.txs.map((t) => [t.id, t]));
  const nIds = new Set<string>();
  for (const t of next.txs) {
    nIds.add(t.id);
    const o = pTx.get(t.id);
    if (!o || o.date !== t.date || o.amount !== t.amount || o.accountId !== t.accountId || lineKey(prevRes.get(t.id)) !== lineKey(nextRes.get(t.id))) txDates.push(t.date);
    if (o && o.date !== t.date) txDates.push(o.date);
  }
  for (const t of prev.txs) if (!nIds.has(t.id)) txDates.push(t.date);

  // Værdier: en værdi pr. en dato tæller i perioden – og er primo i perioden, der starter dagen efter.
  const vKey = (v: { accountId: string; date: string; value: number; adjustments: unknown }) => `${v.accountId}|${v.date}|${v.value}|${JSON.stringify(v.adjustments)}`;
  const pv = new Set(prev.valuations.map(vKey)), nv = new Set(next.valuations.map(vKey));
  const valDates = [...prev.valuations.filter((v) => !nv.has(vKey(v))), ...next.valuations.filter((v) => !pv.has(vKey(v)))].map((v) => v.date);

  const out: Affected[] = [];
  for (const p of next.periods) {
    if (p.id === openPeriodId) continue;
    const txs = txDates.filter((d) => d >= p.start && d <= p.end).length;
    const values = new Set(valDates.filter((d) => (d >= p.start && d <= p.end) || d === addDays(p.start, -1))).size;
    if (txs || values) out.push({ period: { id: p.id, name: p.name }, txs, values });
  }
  return out;
}
