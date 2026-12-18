import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { applyStudyDebt, checkStudyDebt, entryKind, interestLines, parseStudyDebt, removeStatement, summarizeStudyDebt, withInterestTxs } from './studyDebt';
import { defaultTaxSettings, kapitalIn } from './tax';

// Linjer som i borger.dk's kontoudtog (gemt som PDF i browseren).
const LINES = [
  'Kontoudtog - 2026 - Selvbetjening  https://selvbetjening.studielaan.dk/AccountEntries/EntryForLoan',
  'borger.dk', 'Din studiegæld', 'Kontoudtog - 2026', 'CPR-nummer:',
  'SU-lån 06',
  'Dato  Postering  Opskrivning  Nedskrivning  Restgæld kr.',
  '01.01.26  Videreført  40.000,00  40.000,00',
  '15.01.26  Rentetilskrivning  133,33  40.133,33',
  '01.02.26  Udbetaling SU-lån  1.813,00  41.946,33',
  '01.02.26  Udbetaling SU-lån  1.813,00  43.759,33',
  '15.02.26  Rentetilskrivning  141,20  43.900,53',
  '01.03.26  Udbetaling SU-lån  3.626,00  47.526,53',
  '15.03.26  Rentetilskrivning  150,10  47.676,63',
  '47.676,63  0,00  47.676,63',
  '1 af 2  17/12/2026, 15.04',
  'Kr.  Kr.',
  'Tilskrevne renter i alt  457,96  Betalte renter i alt  0,00',
  'Heraf fradragsberettigede  457,96  Heraf fradragsberettigede  0,00',
  'Nyt lån / krav  7.252,00  Betalte afdrag  0,00',
  'Gebyrer', 'Gebyrer tilskrevet i perioden  0,00', 'Betalte gebyrer i perioden  0,00', 'Gebyrsaldo efter perioden  0,00',
  '2 af 2  17/12/2026, 15.04',
  'Slutlån 01',
  '01.01.26  Videreført  10.000,00  10.000,00',
  '15.01.26  Rentetilskrivning  33,33  10.033,33',
  '10.033,33  0,00  10.033,33',
];

describe('kontoudtog for studiegæld', () => {
  it('læser lån, posteringer, beløb og restgæld', () => {
    const s = parseStudyDebt(LINES);
    expect(s.year).toBe(2026);
    expect(s.loans.map((l) => l.name)).toEqual(['SU-lån 06', 'Slutlån 01']);
    expect(s.totals).toEqual({ interest: 457_96, paidInterest: 0, interestDeductible: 457_96, paidInterestDeductible: 0, newLoan: 7_252_00, paidAfdrag: 0, fees: 0, paidFees: 0, feeBalance: 0 });
    expect(s.loans[0].entries[0]).toEqual({ date: '2026-01-01', text: 'Videreført', kind: 'opening', amount: 40_000_00, balance: 40_000_00 });
    expect(s.loans[0].entries.filter((e) => e.kind === 'payout')).toHaveLength(3);
    expect(entryKind('Indbetaling')).toBe('payment');
    const sum = summarizeStudyDebt(s);
    expect(sum.interest).toBe(133_33 + 141_20 + 150_10 + 33_33);
    expect(sum.payouts).toEqual([{ date: '2026-02-01', amount: 3_626_00 }, { date: '2026-03-01', amount: 3_626_00 }]);
    // Samlet restgæld (begge lån) ved hver rentetilskrivning.
    expect(sum.anchors.find((a) => a.date === '2026-01-15')!.value).toBe(-(40_133_33 + 10_033_33));
    expect(sum.anchors.find((a) => a.date === '2026-03-15')!.value).toBe(-(47_676_63 + 10_033_33));
  });

  it('bruges som facit: præcis rente i regnskabet og præcis opdeling af SU + lån', () => {
    const d = demoData();
    d.accounts.push({ id: 'acc-su', name: 'SU-lån', kind: 'valuation', side: 'liability', aliases: [] });
    d.categories.push({ id: 'ex-renter-su', name: 'Renter på SU-lån', kind: 'expense' }, { id: 'in-su', name: 'SU', kind: 'income' });
    d.periods = d.periods.map((p) => (p.accountIds ? { ...p, accountIds: [...p.accountIds, 'acc-su'] } : p));
    const t0 = d.txs[0];
    d.txs.push({ ...t0, id: 'b1', date: '2026-01-30', text: 'SU+LÅN UDDANNELSES- OG FORSKNINGSSTYRELSEN', amount: 9_100_00, manual: undefined, splits: undefined });
    d.txs.push({ ...t0, id: 'b2', date: '2026-02-27', text: 'SU+LÅN UDDANNELSES- OG FORSKNINGSSTYRELSEN', amount: 9_100_00, manual: undefined, splits: undefined });
    const r = applyStudyDebt(d, 'acc-su', parseStudyDebt(LINES), 'in-su', 'kontoudtog.pdf', 'ex-renter-su');
    expect(r.split).toBe(2);
    expect(r.unmatched).toEqual([]);
    expect(r.data.txs.find((t) => t.id === 'b1')!.splits).toEqual([
      { type: 'income', categoryId: 'in-su', amount: 5_474_00, note: 'SU' },
      { type: 'internal', targetAccountId: 'acc-su', amount: 3_626_00, note: 'SU-lån (kontoudtog)' },
    ]);
    // Før du godkender: ingen renter.
    expect(kapitalIn(r.data, buildEngine(r.data).ledger, defaultTaxSettings(), 2026).items.find((x) => x.accountId === 'acc-su')).toBeUndefined();
    // Godkendt: renteudgiften i 2026 er præcis kontoudtogets rentetilskrivninger (begge lån) – som transaktioner.
    const withI = withInterestTxs(r.data, 'acc-su', r.record.interestLines!, 'ex-renter-su').data;
    expect(withI.txs.filter((t) => t.origin === 'kontoudtog')).toHaveLength(4);
    const kap = kapitalIn(withI, buildEngine(withI).ledger, defaultTaxSettings(), 2026);
    expect(-(kap.items.find((x) => x.accountId === 'acc-su')!.amount)).toBe(133_33 + 141_20 + 150_10 + 33_33);
  });
});

describe('kontrol og fjern', () => {
  it('går op linje for linje og mod opsummeringen – og opdager fejl', () => {
    const s = parseStudyDebt(LINES);
    const ok = checkStudyDebt(s);
    expect(ok.map((c) => c.loan)).toEqual(['SU-lån 06', 'Slutlån 01', 'Opsummering']);
    expect(ok.every((c) => c.ok)).toBe(true);
    // En manglende linje (fx en side, der ikke kom med) opdages.
    const bad = parseStudyDebt(LINES.filter((l) => !l.startsWith('01.03.26')));
    const [c, , sum] = checkStudyDebt(bad);
    expect(c.ok).toBe(false);
    expect(c.issues.join(' ')).toMatch(/15\.03\.2026 Rentetilskrivning/);
    expect(sum.issues.join(' ')).toMatch(/Nyt lån \/ krav: posteringerne giver 3\.626,00, opsummeringen siger 7\.252,00/);
  });

  it('fjern sætter betalingerne tilbage og fjerner restgælderne', () => {
    const d = demoData();
    d.accounts.push({ id: 'acc-su', name: 'SU-lån', kind: 'valuation', side: 'liability', aliases: [], defaultCategoryId: 'ex-renter-su' });
    d.categories.push({ id: 'ex-renter-su', name: 'Renter på SU-lån', kind: 'expense' }, { id: 'in-su', name: 'SU', kind: 'income' });
    d.txs.push({ ...d.txs[0], id: 'b1', date: '2026-01-30', text: 'SU+LÅN', amount: 9_100_00, manual: { type: 'income', categoryId: 'in-su' }, splits: undefined });
    const r = applyStudyDebt(d, 'acc-su', parseStudyDebt(LINES), 'in-su', 'k.pdf');
    expect(r.record.valuationIds.length).toBe(r.anchors);
    expect(r.record.checks.every((x) => x.ok)).toBe(true);
    const added = withInterestTxs(r.data, 'acc-su', r.record.interestLines!, 'ex-renter-su');
    const back = removeStatement(added.data, 'acc-su', { ...r.record, interestTxIds: added.ids });
    expect(back.txs.some((t) => t.origin === 'kontoudtog')).toBe(false);
    expect(back.valuations.filter((v) => v.accountId === 'acc-su')).toEqual([]);
    expect(back.txs.find((t) => t.id === 'b1')).toMatchObject({ manual: { type: 'income', categoryId: 'in-su' }, splits: undefined });
  });
});

describe('renter kun fra kontoudtoget', () => {
  it('udbetalinger, der mangler i banken, bliver ikke til renter – de står uden kategori', () => {
    const d = demoData();
    d.accounts.push({ id: 'acc-su', name: 'SU-lån', kind: 'valuation', side: 'liability', aliases: [] });
    d.categories.push({ id: 'ex-renter-su', name: 'Renter på SU-lån', kind: 'expense' });
    d.periods = d.periods.map((p) => (p.accountIds ? { ...p, accountIds: [...p.accountIds, 'acc-su'] } : p));
    const r0 = applyStudyDebt(d, 'acc-su', parseStudyDebt(LINES), undefined, 'k.pdf', 'ex-renter-su');
    expect(r0.unmatched).toHaveLength(2);
    const r = { ...r0, data: withInterestTxs(r0.data, 'acc-su', interestLines(parseStudyDebt(LINES), 'acc-su'), 'ex-renter-su').data };
    // Samme renter to gange tilføjes ikke dobbelt.
    expect(withInterestTxs(r.data, 'acc-su', interestLines(parseStudyDebt(LINES), 'acc-su'), 'ex-renter-su').data.txs.length).toBe(r.data.txs.length);
    const e = buildEngine(r.data);
    const kap = kapitalIn(r.data, e.ledger, defaultTaxSettings(), 2026);
    expect(-(kap.items.find((x) => x.accountId === 'acc-su')!.amount)).toBe(133_33 + 141_20 + 150_10 + 33_33);
    const uncat = e.ledger.postings.filter((p) => p.ref.startsWith('uncat:') && p.date.startsWith('2026') && r.record.valuationIds.includes(p.valuationId ?? '')).reduce((a, p) => a + p.amount, 0);
    expect(uncat).toBe(-7_252_00);
  });
});

describe('renter på en egen post (hovedstol + SU renter)', () => {
  it('renterne lægges på renter-posten, hovedstolen får ingen restgæld, og saldoen tjekkes mod udtoget', async () => {
    const { interestAccountOf, statementBalanceCheck, withLoanInterestAccount } = await import('./suLoan');
    const { withoutInterestTxs } = await import('./studyDebt');
    let d = demoData();
    // Begge poster følger overførsler, med åbning pr. bogføringsstart (31.12.2025): hovedstol 40.000 og renter 10.000.
    d.accounts.push({ id: 'hs', name: 'SU-lån hovedstol', kind: 'tracked', side: 'liability', aliases: [] }, { id: 'rt', name: 'SU renter', kind: 'tracked', side: 'liability', aliases: [] });
    d.categories.push({ id: 'ex-renter-su', name: 'Renter på SU-lån', kind: 'expense' }, { id: 'in-su', name: 'SU', kind: 'income' });
    d.periods = d.periods.map((p) => (p.accountIds ? { ...p, accountIds: [...p.accountIds, 'hs', 'rt'] } : p));
    d.settings = { ...d.settings, bookStart: '2025-12-31', bookStartSet: true };
    d.openItems.push({ id: 'o1', date: '2025-12-31', counterparty: 'SU-lån hovedstol', accountId: 'hs', amount: -40_000_00 }, { id: 'o2', date: '2025-12-31', counterparty: 'SU renter', accountId: 'rt', amount: -10_000_00 });
    d.su = { level: 'videregaaende', children: 0, years: {}, loan: { accountId: 'hs', interestCategoryId: 'ex-renter-su' } };
    d = withLoanInterestAccount(d, 'rt');
    expect(interestAccountOf(d.su!.loan!)).toBe('rt');
    // Kun SU-lån 06 (udtoget herover har også et slutlån) – et udtog med ét lån.
    const one = parseStudyDebt(LINES.slice(0, LINES.indexOf('Slutlån 01')));
    // Bankens udbetalinger af lån (flyttet til hovedstolen).
    for (const [id, date] of [['p1', '2026-01-30'], ['p2', '2026-02-27']] as const) d.txs.push({ ...d.txs[0], id, date, text: 'SU-LÅN', amount: 3_626_00, manual: { type: 'internal', targetAccountId: 'hs' }, splits: undefined });
    const r = applyStudyDebt(d, 'hs', one, 'in-su', 'k.pdf', 'ex-renter-su', { writeAnchors: false });
    expect(r.record.valuationIds).toEqual([]);
    const withI = withInterestTxs(r.data, interestAccountOf(d.su!.loan!), r.record.interestLines!, 'ex-renter-su');
    expect(withI.data.txs.filter((t) => t.origin === 'kontoudtog').every((t) => t.accountId === 'rt')).toBe(true);
    const e = buildEngine(withI.data);
    // Renteudgiften tæller (renter på et lån) – og saldoen hovedstol + renter stemmer med udtoget pr. 15.03.
    expect(-(kapitalIn(withI.data, e.ledger, defaultTaxSettings(), 2026).items.find((x) => x.accountId === 'rt')!.amount)).toBe(133_33 + 141_20 + 150_10);
    const c = statementBalanceCheck(e.ledger, d.su!.loan!, r.record.anchors)!;
    expect(c.statement).toBe(-47_676_63);
    expect(c.finstate).toBe(-(40_000_00 + 10_000_00 + 7_252_00 + 133_33 + 141_20 + 150_10));
    // Fjern renterne igen.
    expect(withoutInterestTxs(withI.data, withI.ids).txs.some((t) => t.origin === 'kontoudtog')).toBe(false);
  });
});
