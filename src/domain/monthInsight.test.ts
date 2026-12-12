import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { monthInsight } from './monthInsight';
import { monthlyRows } from './monthly';

describe('hvorfor gik måneden, som den gik', () => {
  const d = demoData();
  const e = buildEngine(d);
  const p = d.periods.find((x) => x.id === 'p-2025')!;
  const rows = monthlyRows(d.categories, e.ledger, p);

  it('matches the monthly chart and compares with an average of the other months', () => {
    const m = monthInsight(d.categories, e.ledger, e.txById, p, '2025-05')!;
    const row = rows.find((r) => r.month === '2025-05')!;
    expect([m.income, m.expense, m.net]).toEqual([row.income, row.expense, row.net]);
    const others = rows.filter((r) => r.month !== '2025-05');
    expect(m.avg!.months).toBe(others.length);
    expect(m.avg!.net).toBe(Math.round(others.reduce((s, r) => s + r.net, 0) / others.length));
  });

  it('explains the difference by category: what helped and what pulled down', () => {
    for (const r of rows) {
      const m = monthInsight(d.categories, e.ledger, e.txById, p, r.month)!;
      // Alle kategoriers afvigelser summer (næsten – afrunding af gennemsnit) til månedens afvigelse fra en gennemsnitsmåned.
      const all = [...m.expenses, ...m.incomes];
      expect(Math.abs(all.reduce((s, c) => s + c.month, 0) - m.net)).toBeLessThan(2);
      expect(m.helped.every((c) => c.effect > 0)).toBe(true);
      expect(m.hurt.every((c) => c.effect < 0)).toBe(true);
      expect(m.topExpenses.every((l, i, a) => l.amount < 0 && (i === 0 || a[i - 1].amount <= l.amount))).toBe(true);
    }
  });

  it('finds one-off expenses that do not come back in other months', () => {
    const all = rows.map((r) => monthInsight(d.categories, e.ledger, e.txById, p, r.month)!);
    const oneOffs = all.flatMap((m) => m.oneOffs);
    expect(oneOffs.length).toBeGreaterThan(0);
    // Husleje kommer hver måned – den er aldrig en engangsudgift.
    expect(oneOffs.some((l) => /husleje/i.test(l.tx.text))).toBe(false);
  });
});
