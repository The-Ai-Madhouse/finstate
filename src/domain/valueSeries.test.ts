import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { balancesBefore, equityExcluding, monthlyRows } from './monthly';
import { lastPerMonth, readValueSheet, seriesFrom, withValueSeries } from './valueSeries';

// Et depots værdi dag for dag, som en netbroker kunne eksportere den (dansk talformat, semikolon).
const DAILY = [
  'Dato;Antal værdipapirer;Markedsværdi;Afkast %',
  ...['2025-07-01', '2025-07-15', '2025-07-31', '2025-08-01', '2025-08-29', '2025-09-30'].map((d, i) => `${d};12;${(32000 + i * 500).toLocaleString('da-DK')},00;${i},5`),
].join('\n');

describe('værdier over tid fra en fil', () => {
  it('finds the date and value column and keeps the last value per month', () => {
    const vs = readValueSheet(DAILY)!;
    expect(vs.dateCol).toBe(0);
    expect(vs.valueCols[0].name).toBe('Markedsværdi');
    const pts = seriesFrom(vs, vs.valueCols[0].index);
    expect(pts).toHaveLength(6);
    expect(lastPerMonth(pts)).toEqual([
      { date: '2025-07-31', value: 33000_00 },
      { date: '2025-08-29', value: 34000_00 },
      { date: '2025-09-30', value: 34500_00 },
    ]);
  });

  it('reads English files and gives up without a date column', () => {
    const vs = readValueSheet('Date,Value\n01/03/2026,"1,234.50"\n31/03/2026,"1,300.00"')!;
    expect(seriesFrom(vs, vs.valueCols[0].index)).toEqual([{ date: '2026-03-01', value: 123450 }, { date: '2026-03-31', value: 130000 }]);
    expect(readValueSheet('Navn;Beløb\nA;1\nB;2')).toBeUndefined();
  });

  it('adds the values to the post, overwrites the same dates and keeps the rest', () => {
    const d = demoData();
    const acc = d.accounts.find((a) => a.id === 'acc-depot')!;
    const vs = readValueSheet(DAILY)!;
    const pts = lastPerMonth(seriesFrom(vs, vs.valueCols[0].index));
    const { data, added, updated } = withValueSeries(d, acc, [...pts, { date: '2025-12-31', value: 36000_00 }]);
    expect([added, updated]).toEqual([3, 1]);
    const vals = data.valuations.filter((v) => v.accountId === acc.id).map((v) => [v.date, v.value]).sort();
    expect(vals).toEqual([['2024-12-31', 26800_00], ['2025-06-30', 31000_00], ['2025-07-31', 33000_00], ['2025-08-29', 34000_00], ['2025-09-30', 34500_00], ['2025-12-31', 36000_00], ['2026-06-30', 40100_00]]);
    // Månedsgrafen følger nu depotet måned for måned, og året går stadig op.
    const e = buildEngine(data);
    const rows = monthlyRows(data.categories, e.ledger, data.periods[0], '2026-11-10');
    expect(rows[7].balances.get('acc:acc-depot')).toBe(34000_00);
    expect(rows[11].equity).toBe(e.statement(data.periods[0]).equityClose);
  });

  it('shows net worth for chosen posts only', () => {
    const d = demoData();
    const e = buildEngine(d);
    const p = d.periods[0];
    const rows = monthlyRows(d.categories, e.ledger, p, '2026-11-10');
    const s = e.statement(p);
    const dep = s.rows.find((r) => r.ref === 'acc:acc-depot')!;
    expect(equityExcluding(rows[11].balances, new Set())).toBe(s.equityClose);
    expect(equityExcluding(rows[11].balances, new Set(['acc:acc-depot']))).toBe(s.equityClose - dep.close);
    expect(equityExcluding(balancesBefore(e.ledger, p), new Set(['acc:acc-depot']))).toBe(s.equityOpen - dep.open);
  });
});
