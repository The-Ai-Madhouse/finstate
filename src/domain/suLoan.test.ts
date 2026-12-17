import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { withSuAuto } from './suAuto';
import { guessMonthlyLoan, interestInYear, loanPoints, suPayKind, suPayPlan } from './suLoan';
import { defaultTaxSettings, kapitalIn } from './tax';
import type { AppData } from './types';

function withSu(d: AppData, months: number, loanEvery = 2): AppData {
  for (let m = 1; m <= months; m++) {
    const both = m % loanEvery === 0;
    d.txs.push({ ...d.txs[0], id: `su${m}`, date: `2025-${String(m).padStart(2, '0')}-28`, text: both ? 'SU+SU-LÅN UDDANNELSES- OG FORSKNINGSSTYRELSEN' : 'SU UDDANNELSES- OG FORSKNINGSSTYRELSEN', amount: (both ? 5_400_00 + 3_500_00 : 5_400_00), manual: undefined, splits: undefined });
  }
  return d;
}

describe('SU-lån', () => {
  it('gætter det faste lån ud fra to grupper af SU-betalinger', () => {
    expect(guessMonthlyLoan(withSu(demoData(), 8))).toBe(3_500_00);
    expect(guessMonthlyLoan(withSu(demoData(), 8, 1))).toBeUndefined();   // alle ens – kan ikke ses
  });

  it('kender kun SU, SU + lån og kun lån', () => {
    const all = [5_400_00, 8_900_00, 5_410_00, 8_920_00, 3_500_00];
    expect(suPayKind(5_400_00, all, 3_500_00)).toBe('su');
    expect(suPayKind(8_900_00, all, 3_500_00)).toBe('both');
    expect(suPayKind(3_500_00, all, 3_500_00)).toBe('loan');
    expect(suPayKind(8_900_00, [8_900_00, 8_910_00], 3_500_00, true)).toBe('both');
  });

  it('opretter gæld, deler betalinger op og tilskriver 4 % rente hver måned (rente af renten)', () => {
    let d = withSu(demoData(), 12);
    d.accounts.push({ id: 'acc-su', name: 'SU-lån', kind: 'valuation', side: 'liability', aliases: [], defaultCategoryId: 'ex-renter-su' });
    d.categories.push({ id: 'ex-renter-su', name: 'Renter på SU-lån', kind: 'expense' });
    d.periods = d.periods.map((p) => (p.accountIds ? { ...p, accountIds: [...p.accountIds, 'acc-su'] } : p));
    d.su = { level: 'videregaaende', children: 0, years: {}, loan: { accountId: 'acc-su', monthlyLoan: 3_500_00 } };
    d = withSuAuto(d, '2026-01-15').data;
    const plan = suPayPlan(d, d.su!.loan!);
    expect(plan.every((p) => p.done)).toBe(true);
    const both = d.txs.find((t) => t.id === 'su2')!;
    expect(both.splits?.find((x) => x.type === 'internal')?.amount).toBe(3_500_00);
    // Gælden: 6 lån à 3.500 kr. + renter.
    const e = buildEngine(d);
    const pts = loanPoints(d, e.ledger, d.su!.loan!, '2026-01-15');
    const dec = pts.find((p) => p.date === '2025-12-31')!;
    expect(dec.value).toBeLessThan(-21_000_00);
    const interest = interestInYear(pts, 2025);
    expect(interest).toBeGreaterThan(200_00);
    expect(interest).toBeLessThan(500_00);    // 4 % af en gæld, der vokser fra 0 til 21.000 kr.
    expect(-dec.value).toBe(21_000_00 + interest);
    // Renten er en renteudgift i skatten (lån på balancen).
    const kap = kapitalIn(d, e.ledger, defaultTaxSettings(), 2025);
    expect(kap.items.find((x) => x.accountId === 'acc-su')?.amount).toBe(-interest);
  });

  it('din restgæld fra årsopgørelsen er facit – der regnes videre fra den', () => {
    let d = withSu(demoData(), 12);
    d.accounts.push({ id: 'acc-su', name: 'SU-lån', kind: 'valuation', side: 'liability', aliases: [], defaultCategoryId: 'ex-renter-su' });
    d.categories.push({ id: 'ex-renter-su', name: 'Renter på SU-lån', kind: 'expense' });
    d.su = { level: 'videregaaende', children: 0, years: {}, loan: { accountId: 'acc-su', monthlyLoan: 3_500_00 } };
    d.valuations.push({ id: 'anchor', accountId: 'acc-su', date: '2025-06-30', value: -50_000_00, adjustments: [] });
    d = withSuAuto(d, '2026-01-15').data;
    const pts = loanPoints(d, buildEngine(d).ledger, d.su!.loan!, '2026-01-15');
    const jul = pts.find((p) => p.date === '2025-07-31')!;
    // Juli: 50.000 kr. + én måneds rente (4 %/år) – lån i juli? (måned 7 er ulige: ingen lån)
    expect(-jul.value).toBe(50_000_00 + jul.interest);
    expect(jul.interest).toBe(Math.round(50_000_00 * 0.04 * 31 / 365));
  });
});

describe('vælg SU-poster', () => {
  it('flytter SU-lånet til en eksisterende post – med udbetalinger og kontoudtogets restgælder', async () => {
    const { withLoanAccountMoved } = await import('./suLoan');
    const { ensureSuCategory } = await import('./suAuto');
    let d = withSu(demoData(), 4);
    d.accounts.push({ id: 'old', name: 'SU-lån', kind: 'valuation', side: 'liability', aliases: [] }, { id: 'mine', name: 'Min studiegæld', kind: 'valuation', side: 'liability', aliases: [] });
    d.categories.push({ id: 'min-su', name: 'Statens uddannelsesstøtte', kind: 'income' });
    d.su = { level: 'videregaaende', children: 0, years: {}, loan: { accountId: 'old', monthlyLoan: 3_500_00, suCategoryId: 'min-su' } };
    expect(ensureSuCategory(d).id).toBe('min-su');
    d = withSuAuto(d, '2026-01-15').data;
    d.valuations.push({ id: 'k1', accountId: 'old', date: '2025-03-15', value: -3_510_00, adjustments: [], note: 'Kontoudtog studiegæld (x.pdf)' });
    const moved = withLoanAccountMoved(d, 'old', 'mine');
    expect(moved.su?.loan?.accountId).toBe('mine');
    expect(moved.txs.find((t) => t.id === 'su2')!.splits!.find((x) => x.type === 'internal')!.targetAccountId).toBe('mine');
    expect(moved.txs.find((t) => t.id === 'su2')!.splits!.find((x) => x.type === 'income')!.categoryId).toBe('min-su');
    expect(moved.valuations.find((v) => v.id === 'k1')!.accountId).toBe('mine');
    expect(moved.valuations.some((v) => v.accountId === 'old' && v.auto)).toBe(false);
  });
});
