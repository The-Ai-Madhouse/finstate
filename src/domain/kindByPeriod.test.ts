import { describe, expect, it } from 'vitest';
import { kindAt, kindIn, switchKindIn } from './accountTypes';
import { demoData } from './demo';
import { buildEngine } from './engine';

const row = (d: ReturnType<typeof demoData>, pid: string, ref: string) => {
  const e = buildEngine(d);
  const p = d.periods.find((x) => x.id === pid)!;
  const st = e.statement(p);
  return { row: st.rows.find((r) => r.ref === ref), result: st.incomeTotal - st.expenseTotal, st, e, p };
};

describe('postens type pr. år', () => {
  it('skift til "følger overførsler" i 2026 ændrer ikke 2025', () => {
    const d = demoData();
    const before25 = row(d, 'p-2025', 'acc:acc-depot');
    const d2 = switchKindIn(d, 'acc-depot', 'tracked', 'p-2026');
    const acc = d2.accounts.find((a) => a.id === 'acc-depot')!;
    expect(acc.kind).toBe('valuation');
    expect(kindIn(acc, d2.periods.find((p) => p.id === 'p-2026'))).toBe('tracked');
    expect(kindAt(d2, acc, '2025-06-01')).toBe('valuation');
    const after25 = row(d2, 'p-2025', 'acc:acc-depot');
    expect(after25.row?.close).toBe(before25.row?.close);
    expect(after25.result).toBe(before25.result);
    // 2026: saldoen = ultimo 2025 + årets overførsler til depotet – ingen afkast.
    const r26 = row(d2, 'p-2026', 'acc:acc-depot');
    const moved = r26.e.ledger.postings.filter((p) => p.ref === 'acc:acc-depot' && p.txId && p.date >= '2026-01-01' && p.date <= '2026-12-31').reduce((s, p) => s + p.amount, 0);
    expect(r26.row?.close).toBe((before25.row?.close ?? 0) + moved);
    expect(r26.e.ledger.postings.some((p) => p.ref === 'acc:acc-depot' && p.valuationId && p.date >= '2026-01-01')).toBe(false);
  });

  it('skift til "tast selv" i 2026 for en post, der følger overførsler – 2025 er uændret, og 2026 får værdiændringen', () => {
    let d = demoData();
    // Gør depotet til "følger overførsler" for alle år, og læg en værdi ind pr. 31.12.2026.
    d = switchKindIn(switchKindIn(d, 'acc-depot', 'tracked', 'p-2025'), 'acc-depot', 'tracked', 'p-2026');
    expect(d.accounts.find((a) => a.id === 'acc-depot')!.kind).toBe('tracked');
    const b25 = row(d, 'p-2025', 'acc:acc-depot');
    d = { ...d, valuations: [...d.valuations.filter((v) => !(v.accountId === 'acc-depot' && v.date === '2026-12-31')), { id: 'v26', accountId: 'acc-depot', date: '2026-12-31', value: 99_000_00, adjustments: [] }] };
    d = switchKindIn(d, 'acc-depot', 'valuation', 'p-2026');
    const a25 = row(d, 'p-2025', 'acc:acc-depot');
    expect(a25.row?.close).toBe(b25.row?.close);
    expect(a25.result).toBe(b25.result);
    const r26 = row(d, 'p-2026', 'acc:acc-depot');
    expect(r26.row?.close).toBe(99_000_00);
  });

  it('samme type i alle år samles igen til postens grundtype', () => {
    const d = switchKindIn(switchKindIn(demoData(), 'acc-depot', 'tracked', 'p-2026'), 'acc-depot', 'valuation', 'p-2026');
    const acc = d.accounts.find((a) => a.id === 'acc-depot')!;
    expect(acc.kind).toBe('valuation');
    expect(acc.kindByPeriod).toBeUndefined();
  });
});
