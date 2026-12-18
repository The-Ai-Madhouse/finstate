import { describe, expect, it } from 'vitest';
import { otherPeriodsAffected } from './affected';
import { resolveAll } from './classify';
import { demoData } from './demo';
import type { AppData } from './types';

const run = (a: AppData, b: AppData, open?: string) => otherPeriodsAffected(a, resolveAll(a), b, resolveAll(b), open);

describe('påvirker ændringen andre financial statements', () => {
  it('flags transactions, rules and values outside the open period – but not changes inside it', () => {
    const d = demoData();
    const p = d.periods[0];   // 2025
    const t = d.txs.find((x) => x.date >= p.start && x.date <= p.end)!;
    const changed = { ...d, txs: d.txs.map((x) => (x.id === t.id ? { ...x, manual: { type: 'expense' as const, categoryId: 'ex-hobby-sport' } } : x)) };
    expect(run(d, changed, p.id)).toEqual([]);
    const other = { ...d, periods: [...d.periods, { ...p, id: 'p-x', name: '2025 (kopi)' }] };
    const changed2 = { ...other, txs: changed.txs };
    expect(run(other, changed2, p.id)).toEqual([{ period: { id: 'p-x', name: '2025 (kopi)' }, txs: 1, values: 0 }]);
    // En værdi pr. 31.12. er primo i næste periode.
    const y26 = d.periods.find((x) => x.start === '2026-01-01')!;
    const val = { ...d, valuations: d.valuations.map((v) => (v.date === '2025-12-31' && v.accountId === 'acc-depot' ? { ...v, value: v.value + 100_00 } : v)) };
    expect(run(d, val, p.id)).toEqual([{ period: { id: y26.id, name: y26.name }, txs: 0, values: 1 }]);
  });
});
