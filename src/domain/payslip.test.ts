import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { linesFromItems, parsePayslip, type TextItem } from './payslip';
import { DANLON, DATALON, DATALON_14, DATALON_2025, DATALON_EN, FAGFORENING, FRIKORT, SHINE_SALARY, SHINE_SALARY_SALDI, toPdf, type Row } from './testdata/payslips';

/** Som i appen: PDF → pdf.js → linjer → aflæsning. */
async function readPdf(rows: Row[]) {
  const doc = await getDocument({ data: toPdf(rows), verbosity: 0 }).promise;
  const tc = await (await doc.getPage(1)).getTextContent();
  return parsePayslip(linesFromItems(tc.items as TextItem[]));
}

describe('lønseddel: aflæses lokalt fra PDF', () => {
  it('Dataløn (Visma) – fortegn på trækkene, personalegode og udligning, pension med arbejdsgiverdel', async () => {
    const p = await readPdf(DATALON);
    expect(p).toMatchObject({
      provider: 'Dataløn', net: 30_239_36, aSkat: 13_810_00, amBidrag: 3_838_00, atp: 99_00, pensionOwn: 2_261_14,
      pensionEmployer: 4_522_28, holiday: 503_32, other: [], gross: 50_247_50,
      periodFrom: '2024-02-01', periodTo: '2024-02-29', payDate: '2024-02-19', missing: [],
    });
  });

  it('Shine Salary (salary.dk) – frokostordning som træk, ATP med sats og antal', async () => {
    const p = await readPdf(SHINE_SALARY);
    expect(p).toMatchObject({
      provider: 'Shine Salary', net: 14_750_35, aSkat: 6_594_00, amBidrag: 1_911_00, atp: 94_65, pensionOwn: 1_250_00,
      pensionEmployer: 2_500_00, other: [{ label: 'Egenbetaling Frokostordning', amount: 400_00 }], gross: 25_000_00, statedGross: 25_000_00,
      periodFrom: '2020-02-01', periodTo: '2020-02-29', payDate: '2020-02-28', missing: [],
    });
  });

  it('Shine Salary med "Lønsaldi" (Periode | Samlet) – det udbetalte er periodens beløb, aldrig "Samlet"', async () => {
    const p = await readPdf(SHINE_SALARY_SALDI);
    expect(p).toMatchObject({
      provider: 'Shine Salary', net: 14_750_35, aSkat: 6_594_00, amBidrag: 1_911_00, atp: 94_65, pensionOwn: 1_250_00,
      other: [{ label: 'Egenbetaling Frokostordning', amount: 400_00 }], gross: 25_000_00, statedGross: 25_000_00,
      periodFrom: '2020-02-01', periodTo: '2020-02-29', payDate: '2020-02-28', missing: [],
    });
  });

  it('lønseddel uden fortegn (trækkene står som positive tal) – med linjenumre', async () => {
    const p = await readPdf(FAGFORENING);
    expect(p).toMatchObject({
      net: 11_831_00, aSkat: 5_374_00, amBidrag: 1_546_00, atp: 99_00, pensionOwn: 800_00, pensionEmployer: 1_600_00, holiday: 200_00,
      other: [{ label: 'Madordning og personaleforening', amount: 350_00 }], gross: 20_000_00, statedGross: 20_000_00,
      periodFrom: '2016-02-01', periodTo: '2016-02-28', payDate: '2016-02-28', missing: [],
    });
  });

  it('Danløn – trækkene i en "Trukket"-kolonne uden minus, pension uden "medarbejder", skattefri kilometerpenge', async () => {
    const p = await readPdf(DANLON);
    expect(p).toMatchObject({
      provider: 'Danløn', net: 21_027_73, aSkat: 7_537_00, amBidrag: 2_257_00, atp: 99_00, pensionOwn: 1_185_31, pensionEmployer: 2_370_62,
      holiday: 296_33, other: [], additions: [{ label: 'Kilometerpenge (under 20.000 km)', amount: 2_606_04 }],
      gross: 29_500_00, statedGross: 29_500_00, periodFrom: '2025-10-01', periodTo: '2025-10-31', payDate: '2025-10-31', missing: [],
    });
    const { payslipParts } = await import('./payslip');
    const s = payslipParts(p, [], []);
    expect(s.parts.at(-1)).toMatchObject({ label: 'Kilometerpenge (under 20.000 km)', cls: { type: 'income' }, amt: 2_606_04, dir: 1 });
    // Udbetalt = løn før skat − træk + skattefrit.
    expect(p.gross! + s.parts.reduce((t, x) => t + x.dir * x.amt, 0)).toBe(p.net);
  });

  it('Dataløn, 14-dages lønnet (2024) – timeløn, personaletræk, fri telefon, feriepenge til FerieKonto', async () => {
    expect(await readPdf(DATALON_14)).toMatchObject({
      provider: 'Dataløn', net: 2_768_68, aSkat: 1_876_00, amBidrag: 419_00, atp: 52_20, pensionOwn: 274_12, pensionEmployer: 548_24,
      holiday: 393_39, other: [{ label: 'Personale', amount: 50_00 }], additions: [], gross: 5_440_00,
      periodFrom: '2024-01-15', periodTo: '2024-01-28', payDate: '2024-01-31', missing: [],
    });
  });

  it('Dataløn, nyeste udgave (2025) – "Fradrag efter skat" er et træk', async () => {
    expect(await readPdf(DATALON_2025)).toMatchObject({
      provider: 'Dataløn', net: 9_740_09, aSkat: 3_436_00, amBidrag: 1_154_00, atp: 52_20, pensionOwn: 371_71, pensionEmployer: 2_044_38,
      holiday: 993_52, other: [{ label: 'Fradrag efter skat 1', amount: 46_00 }], gross: 14_800_00,
      periodFrom: '2025-10-20', periodTo: '2025-11-02', payDate: '2025-11-11', missing: [],
    });
  });

  it('Dataløn på engelsk (2025) – "Net pay", "A-tax", "Labour market contribution"', async () => {
    expect(await readPdf(DATALON_EN)).toMatchObject({
      provider: 'Dataløn', net: 9_740_09, aSkat: 3_436_00, amBidrag: 1_154_00, atp: 52_20, pensionOwn: 371_71, pensionEmployer: 2_044_38,
      holiday: 993_52, other: [{ label: 'Net salary deduction 1', amount: 46_00 }], gross: 14_800_00,
      periodFrom: '2025-11-03', periodTo: '2025-11-16', payDate: '2025-11-25', missing: [],
    });
  });

  it('frikort: ingen A-skat (0,00) er ikke en fejl – kun AM-bidrag bliver en del, og det går op', async () => {
    const p = await readPdf(FRIKORT);
    expect(p).toMatchObject({ net: 2_760_00, aSkat: 0, amBidrag: 240_00, gross: 3_000_00, missing: [] });
    const { payslipParts, payslipIssues } = await import('./payslip');
    const parts = payslipParts(p, [], []).parts;
    expect(parts.map((x) => x.label)).toEqual(['AM-bidrag']);
    expect(payslipIssues(p, parts, { signed: 3_000_00, type: 'income' }, 2_760_00)).toEqual([]);
  });

  it('siger til, hvad der mangler, når det ikke er en lønseddel', () => {
    expect(parsePayslip(['Faktura 1234', 'Beløb i alt  1.000,00']).missing).toEqual(['beløbet til udbetaling', 'løn, A-skat eller AM-bidrag']);
  });
});

describe('lønseddel → opdeling af lønnen', async () => {
  const { payslipParts } = await import('./payslip');
  const { showcaseData } = await import('./showcase');
  it('trækkene bliver udgifter (skat, ATP), egen pension en intern overførsel til pensionsposten – og summen går op', async () => {
    const d = showcaseData();
    const cats = d.categories;
    const accounts = [...d.accounts, { id: 'acc-pension', name: 'Pension (Velliv)', kind: 'valuation' as const, side: 'asset' as const, aliases: [] }];
    const p = await readPdf(SHINE_SALARY);
    const s = payslipParts(p, cats, accounts);
    expect(s.rest).toEqual({ type: 'income', categoryId: 'in-loen--fast-loen' });
    expect(s.parts.map((x) => [x.label, x.cls.type, x.cls.categoryId ?? x.cls.targetAccountId, x.amt])).toEqual([
      ['A-skat', 'expense', 'ex-skat--a-skat', 6_594_00],
      ['AM-bidrag', 'expense', 'ex-skat--am-bidrag', 1_911_00],
      ['ATP', 'expense', 'ex-atp', 94_65],
      ['Egen pension', 'internal', 'acc-pension', 1_250_00],
      ['Egenbetaling Frokostordning', 'expense', undefined, 400_00],
    ]);
    expect(p.net! - s.parts.reduce((t, x) => t + x.dir * x.amt, 0)).toBe(p.gross);
  });
});

describe('passer opdelingen med lønsedlen?', async () => {
  const { payslipIssues, payslipParts } = await import('./payslip');
  it('går op, når delene er som på lønsedlen – og siger præcis, hvad der er galt, når noget er slettet eller ændret', async () => {
    const p = await readPdf(SHINE_SALARY);
    const parts = payslipParts(p, [], []).parts.map((x) => ({ label: x.label, amt: x.amt, dir: x.dir }));
    const rest = (ps: typeof parts) => ({ signed: p.net! - ps.reduce((s, x) => s + x.dir * x.amt, 0), type: 'income' });
    expect(payslipIssues(p, parts, rest(parts), p.net!)).toEqual([]);

    const noAm = parts.filter((x) => x.label !== 'AM-bidrag');
    expect(payslipIssues(p, noAm, rest(noAm), p.net!)).toEqual(['AM-bidrag (1.911,00 kr.) mangler', 'Løn før skat er 23.089,00 kr. – lønsedlen siger 25.000,00 kr.']);

    const changed = parts.map((x) => (x.label === 'A-skat' ? { ...x, amt: 6_000_00 } : x));
    expect(payslipIssues(p, changed, rest(changed), p.net!)[0]).toBe('A-skat er 6.000,00 kr. – lønsedlen siger 6.594,00 kr.');

    expect(payslipIssues(p, parts, rest(parts), 14_000_00)).toContain('Lønsedlen siger 14.750,35 kr. til udbetaling, men der kom 14.000,00 kr. ind');
  });
});

describe('hvilken transaktion hører lønsedlen til?', async () => {
  const { matchPayslip } = await import('./payslip');
  it('finder indbetalingen med det udbetalte beløb omkring udbetalingsdagen – også når lønnen allerede er opdelt', async () => {
    const p = await readPdf(SHINE_SALARY); // udbetalt 14.750,35 · løn før skat 25.000 · 28-02-2020
    const tx = (id: string, date: string, amount: number, splits?: { type: 'income' | 'expense'; amount: number }[]) =>
      ({ id, accountId: 'a', date, text: 'Løn', amount, seq: 0, importedAt: '', splits });
    const txs = [
      tx('marts', '2020-03-27', 14_750_35),
      tx('rigtig', '2020-02-28', 14_750_35),
      tx('omtrent', '2020-02-27', 14_200_00),
      tx('udgift', '2020-02-28', -14_750_35),
      tx('opdelt', '2020-03-02', 14_750_35 - 1_00, [{ type: 'income', amount: 25_000_00 }, { type: 'expense', amount: -10_250_65 }]),
    ];
    expect(matchPayslip(p, txs).map((m) => [m.tx.id, m.why, m.days])).toEqual([['rigtig', 'net', 0], ['opdelt', 'gross', 3], ['omtrent', 'near', -1]]);
  });
});

describe('lønseddel på en transaktion, der allerede er kategoriseret eller opdelt', async () => {
  const { mergePayslipParts, payslipParts, payslipIssues } = await import('./payslip');
  it('beholder dine dele og kategorier, giver dem lønsedlens navn og tilføjer kun de manglende træk', async () => {
    const p = await readPdf(SHINE_SALARY);
    const expected = payslipParts(p, [], []).parts;
    // Du har selv opdelt: A-skat med din egen kategori – og en tom del.
    const mine = [{ cls: { type: 'expense' as const, categoryId: 'min-skat' }, amt: 6_594_00, dir: -1 as const }, { cls: { type: 'expense' as const }, amt: 0, dir: -1 as const }];
    const merged = mergePayslipParts(mine, expected);
    expect(merged.map((x) => [x.label, x.cls.categoryId, x.amt])).toEqual([
      ['A-skat', 'min-skat', 6_594_00],
      ['AM-bidrag', undefined, 1_911_00],
      ['ATP', undefined, 94_65],
      ['Egen pension', undefined, 1_250_00],
      ['Egenbetaling Frokostordning', undefined, 400_00],
    ]);
    const rest = p.net! - merged.reduce((s, x) => s + x.dir * x.amt, 0);
    expect(payslipIssues(p, merged, { signed: rest, type: 'income' }, p.net!)).toEqual([]);
  });
  it('har du samlet skatten i én del, tilføjes A-skat og AM-bidrag – og kontrollen siger, at det ikke går op', async () => {
    const p = await readPdf(SHINE_SALARY);
    const mine = [{ cls: { type: 'expense' as const, categoryId: 'skat' }, amt: 8_505_00, dir: -1 as const }];
    const merged = mergePayslipParts(mine, payslipParts(p, [], []).parts);
    const rest = p.net! - merged.reduce((s, x) => s + x.dir * x.amt, 0);
    const issues = payslipIssues(p, merged, { signed: rest, type: 'income' }, p.net!);
    expect(issues).toContain('En del på 8.505,00 kr. står ikke på lønsedlen');
    expect(issues.some((t) => t.startsWith('Løn før skat er'))).toBe(true);
  });
});

describe('lønseddel på en opdeling med samme kategorier, men andre beløb', async () => {
  const { mergePayslipParts, payslipParts, payslipIssues } = await import('./payslip');
  it('genkender din A-skat-del på kategorien (ingen dobbelt A-skat) – og kontrollen siger, at beløbet ikke passer', async () => {
    const p = await readPdf(SHINE_SALARY);
    const cats = [{ id: 'a-skat', name: 'A-skat', kind: 'expense' as const }];
    const expected = payslipParts(p, cats, []).parts;
    const merged = mergePayslipParts([{ cls: { type: 'expense', categoryId: 'a-skat' }, amt: 7_000_00, dir: -1 }], expected);
    expect(merged.filter((x) => x.label === 'A-skat')).toEqual([{ cls: { type: 'expense', categoryId: 'a-skat' }, amt: 7_000_00, dir: -1, label: 'A-skat' }]);
    const rest = p.net! - merged.reduce((s, x) => s + x.dir * x.amt, 0);
    expect(payslipIssues(p, merged, { signed: rest, type: 'income' }, p.net!)[0]).toBe('A-skat er 7.000,00 kr. – lønsedlen siger 6.594,00 kr.');
  });
});
