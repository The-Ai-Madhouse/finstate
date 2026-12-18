import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { withSuAuto } from './suAuto';
import { guessMonthlyLoan, knownDebt, suPayKind, suPayPlan } from './suLoan';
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

  it('deler betalinger op efter dit lånebeløb – men regner ALDRIG renter selv', () => {
    let d = withSu(demoData(), 12);
    d.accounts.push({ id: 'acc-su', name: 'SU-lån', kind: 'valuation', side: 'liability', aliases: [], defaultCategoryId: 'ex-renter-su' });
    d.categories.push({ id: 'ex-renter-su', name: 'Renter på SU-lån', kind: 'expense' });
    d.periods = d.periods.map((p) => (p.accountIds ? { ...p, accountIds: [...p.accountIds, 'acc-su'] } : p));
    d.su = { level: 'videregaaende', children: 0, years: {}, loan: { accountId: 'acc-su', monthlyLoan: 3_500_00 } };
    // Gamle beregnede værdier (fra før) fjernes.
    d.valuations.push({ id: 'gammel', accountId: 'acc-su', date: '2025-05-31', value: -7_020_00, adjustments: [], auto: 'suloan' });
    d = withSuAuto(d, '2026-01-15').data;
    expect(suPayPlan(d, d.su!.loan!).every((p) => p.done)).toBe(true);
    expect(d.txs.find((t) => t.id === 'su2')!.splits?.find((x) => x.type === 'internal')?.amount).toBe(3_500_00);
    expect(d.valuations.filter((v) => v.accountId === 'acc-su')).toEqual([]);
    const e = buildEngine(d);
    // Ingen renter – kun dine egne restgælder kan give renter.
    expect(kapitalIn(d, e.ledger, defaultTaxSettings(), 2025).items.find((x) => x.accountId === 'acc-su')).toBeUndefined();
    const k = knownDebt(d, e.ledger, 'acc-su');
    expect(k.last).toBeUndefined();
    expect(k.movedSince).toBe(-21_000_00);
  });

  it('uden dit lånebeløb deles intet op – forslaget bruges aldrig af sig selv', () => {
    let d = withSu(demoData(), 8);
    d.accounts.push({ id: 'acc-su', name: 'SU-lån', kind: 'valuation', side: 'liability', aliases: [] });
    d.su = { level: 'videregaaende', children: 0, years: {}, loan: { accountId: 'acc-su' } };
    const before = JSON.stringify(d.txs);
    d = withSuAuto(d, '2026-01-15').data;
    expect(JSON.stringify(d.txs)).toBe(before);
  });

  it('en restgæld, du selv skriver, giver ingen renter af sig selv – forskellen står uden kategori, til du afgør den', () => {
    let d = withSu(demoData(), 12);
    d.accounts.push({ id: 'acc-su', name: 'SU-lån', kind: 'valuation', side: 'liability', aliases: [], defaultCategoryId: 'ex-renter-su' });
    d.categories.push({ id: 'ex-renter-su', name: 'Renter på SU-lån', kind: 'expense' });
    d.periods = d.periods.map((p) => (p.accountIds ? { ...p, accountIds: [...p.accountIds, 'acc-su'] } : p));
    d.su = { level: 'videregaaende', children: 0, years: {}, loan: { accountId: 'acc-su', monthlyLoan: 3_500_00 } };
    d = withSuAuto(d, '2026-01-15').data;
    // Ældre opsætning (rentekategori på posten) er flyttet over – posten har ingen kategori for uforklaret ændring.
    expect(d.su!.loan!.interestCategoryId).toBe('ex-renter-su');
    expect(d.accounts.find((a) => a.id === 'acc-su')!.defaultCategoryId).toBeUndefined();
    d.valuations.push({ id: 'a0', accountId: 'acc-su', date: '2024-12-31', value: 0, adjustments: [] }, { id: 'a1', accountId: 'acc-su', date: '2025-12-31', value: -21_300_00, adjustments: [] });
    const e = buildEngine(d);
    expect(kapitalIn(d, e.ledger, defaultTaxSettings(), 2025).items.find((x) => x.accountId === 'acc-su')).toBeUndefined();
    const uncat = e.ledger.postings.filter((p) => p.ref.startsWith('uncat:') && p.valuationId === 'a1').reduce((a, p) => a + p.amount, 0);
    expect(uncat).toBe(-300_00);
    expect(knownDebt(d, e.ledger, 'acc-su')).toEqual({ last: { date: '2025-12-31', value: -21_300_00, note: undefined }, movedSince: 0 });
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
