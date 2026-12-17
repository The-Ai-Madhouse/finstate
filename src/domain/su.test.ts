import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { defaultMonths, guessKind, suIncome, suPaymentMonths, suStatus, yearFribeloeb, type SuSettings } from './su';

const S = (over: Partial<SuSettings> = {}): SuSettings => ({ level: 'videregaaende', children: 0, years: {}, ...over });

describe('SU-fribeløb', () => {
  it('adds up the year from the monthly rates', () => {
    expect(yearFribeloeb(2026, defaultMonths(), 'videregaaende', 0)).toBe(12 * 20_749_00);
    const m = defaultMonths(); m[11] = 'fravalgt'; m[0] = 'ingen';
    expect(yearFribeloeb(2026, m, 'videregaaende', 1)).toBe((10 * 20_749 + 23_598 + 45_420 + 34_129) * 100);
    expect(yearFribeloeb(2027, defaultMonths(), 'ungdom', 0)).toBe(12 * 16_926_00);
  });

  it('guesses which income counts – salary and freelance after AM-bidrag, not SU or gifts', () => {
    expect(guessKind({ name: 'Løn', kind: 'income' })).toBe('am');
    expect(guessKind({ name: 'Freelance', kind: 'income' })).toBe('am');
    expect(guessKind({ name: 'SU', kind: 'income' })).toBe('off');
    expect(guessKind({ name: 'Gaver modtaget', kind: 'income' })).toBe('off');
    expect(guessKind({ name: 'Renter & afkast', kind: 'both' })).toBe('plain');
  });

  it('counts the income per month and projects the year', () => {
    const d = demoData();
    const e = buildEngine(d);
    const inc = suIncome(d, e.ledger, S(), 2025);
    const loen = e.ledger.postings.filter((x) => x.txId && x.ref.startsWith('cat:in-loen') && x.date.startsWith('2025-03')).reduce((a, x) => a + x.amount, 0);
    expect(inc[2].byCat['in-loen']).toBe(Math.round(loen * 0.92));
    // Et afsluttet år: prognose = tjent.
    const done = suStatus(d, e.ledger, S(), 2025, '2026-12-17');
    expect(done.monthsDone).toBe(12);
    expect(done.projected).toBe(done.earned);
    expect(done.margin).toBe(done.earned - 12 * 20_749_00);
    // Over grænsen: tilbagebetaling og antal fravalgte måneder (for et år, der ikke er gået endnu).
    const mid = suStatus(d, e.ledger, S(), 2025, '2025-03-15');
    if (mid.margin > 0) {
      expect(mid.repay).toBeGreaterThan(0);
      expect(mid.repay).toBeLessThanOrEqual(mid.margin);
    }
    // En ekstra indtægt flytter prognosen.
    expect(suStatus(d, e.ledger, S(), 2025, '2025-03-15', 15_000_00).projected).toBe(mid.projected + 15_000_00);
  });

  it('finds the months with SU payments in the bank data', () => {
    const d = demoData();
    d.txs.push({ ...d.txs[0], id: 'su1', date: '2025-02-27', text: 'SU Uddannelses- og Forskningsstyrelsen', amount: 6_589_00 });
    d.txs.push({ ...d.txs[0], id: 'su2', date: '2025-03-31', text: 'SU', amount: 6_589_00 });
    const r = suPaymentMonths(d, 2025);
    expect(r.months.map((x, i) => (x ? i + 1 : 0)).filter(Boolean)).toEqual([2, 3]);
    expect(r.perMonth).toBe(6_589_00);
  });
});

describe('råd om fravalg for en studerende lidt over grænsen', () => {
  it('suggests how many SU months to decline, and caps the repayment at the SU received', async () => {
    const { emptyData } = await import('./defaults');
    const d = emptyData();
    d.accounts = [{ id: 'a', name: 'Lønkonto', kind: 'bank', side: 'asset', aliases: [] }];
    d.categories = [{ id: 'loen', name: 'Løn', kind: 'income' }, { id: 'su', name: 'SU', kind: 'income' }];
    let i = 0;
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      d.txs.push({ id: `l${i++}`, accountId: 'a', date: `2026-${mm}-01`, text: 'Løn Café', amount: 23_500_00, seq: i, importedAt: '', manual: { type: 'income', categoryId: 'loen' } });
      d.txs.push({ id: `s${i++}`, accountId: 'a', date: `2026-${mm}-27`, text: 'SU', amount: 1_000_00, seq: i, importedAt: '', manual: { type: 'income', categoryId: 'su' } });
    }
    const e = buildEngine(d);
    const st = suStatus(d, e.ledger, S(), 2026, '2026-03-15');
    // 23.500 × 0,92 = 21.620 kr./md. → ca. 10.450 kr. over på et år.
    expect(st.running).toBe(true);
    expect(Math.round(st.projected / 100)).toBe(259_440);
    expect(st.fravalgNeeded).toBe(Math.ceil(st.margin / st.perFravalg));
    expect(st.suReceived).toBe(12_000_00);   // SU-udbetalingerne i bankdata
    expect(st.repay).toBeLessThanOrEqual(st.suReceived);
    // SU tæller ikke selv med.
    expect(suIncome(d, e.ledger, S(), 2026)[0].byCat.su).toBeUndefined();
  });
});
