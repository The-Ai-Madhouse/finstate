import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { linesFromItems, parsePayslip, type TextItem } from './payslip';
import { DANLON, DATALON, FAGFORENING, SHINE_SALARY, toPdf, type Row } from './testdata/payslips';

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

  it('siger til, hvad der mangler, når det ikke er en lønseddel', () => {
    expect(parsePayslip(['Faktura 1234', 'Beløb i alt  1.000,00']).missing).toEqual(['beløbet til udbetaling', 'A-skat', 'AM-bidrag']);
  });
});

describe('lønseddel → opdeling af lønnen', async () => {
  const { payslipParts } = await import('./payslip');
  const { showcaseData } = await import('./showcase');
  it('trækkene bliver udgifter (skat, ATP), egen pension en intern overførsel til pensionsposten – og summen går op', async () => {
    const d = showcaseData();
    const cats = [...d.categories, { id: 'ex-skat', name: 'Skat', kind: 'expense' as const }, { id: 'ex-atp', name: 'ATP', kind: 'expense' as const }];
    const accounts = [...d.accounts, { id: 'acc-pension', name: 'Pension (Velliv)', kind: 'valuation' as const, side: 'asset' as const, aliases: [] }];
    const p = await readPdf(SHINE_SALARY);
    const s = payslipParts(p, cats, accounts);
    expect(s.rest).toEqual({ type: 'income', categoryId: 'in-loen--fast-loen' });
    expect(s.parts.map((x) => [x.label, x.cls.type, x.cls.categoryId ?? x.cls.targetAccountId, x.amt])).toEqual([
      ['A-skat', 'expense', 'ex-skat', 6_594_00],
      ['AM-bidrag', 'expense', 'ex-skat', 1_911_00],
      ['ATP', 'expense', 'ex-atp', 94_65],
      ['Egen pension', 'internal', 'acc-pension', 1_250_00],
      ['Egenbetaling Frokostordning', 'expense', undefined, 400_00],
    ]);
    expect(p.net! - s.parts.reduce((t, x) => t + x.dir * x.amt, 0)).toBe(p.gross);
  });
});
