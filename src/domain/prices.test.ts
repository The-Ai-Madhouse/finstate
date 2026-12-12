import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { withValuation } from './accountTypes';
import { anchorOffset, depotValueAt, depotValuePoints, fetchFrom, mergeDays, priceAt, qtyAt, withDepotValues, withPrices } from './prices';
import type { AppData } from './types';

/** Demo-data med et depot, to papirer og kurser hver hverdag i 2025–2026 (stiger 1 kr. om dagen). */
function withDepot(): AppData {
  let d = demoData();
  const days = (start: number): [string, number][] => {
    const out: [string, number][] = [];
    for (let t = Date.parse('2024-12-02'), i = 0; t <= Date.parse('2026-12-11'); t += 86_400_000) {
      const dt = new Date(t);
      if (dt.getUTCDay() % 6 === 0) continue;
      out.push([dt.toISOString().slice(0, 10), (start + i++) * 100]);
    }
    return out;
  };
  d = withPrices(d, { symbol: 'AAA.CO', name: 'Aktie A', currency: 'DKK', days: days(100) }, '2026-12-11T10:00:00Z');
  d = withPrices(d, { symbol: 'FND.CO', name: 'Fond F', currency: 'DKK', days: days(50) }, '2026-12-11T10:00:00Z');
  d.holdings = [
    { id: 'h1', symbol: 'AAA.CO', accountId: 'acc-depot', changes: [{ id: 'c1', date: '2024-06-01', qty: 100 }, { id: 'c2', date: '2025-07-10', qty: -40 }] },
    { id: 'h2', symbol: 'FND.CO', accountId: 'acc-depot', changes: [{ id: 'c3', date: '2025-03-14', qty: 12.5 }] },
  ];
  return d;
}

describe('depotværdi ud fra kurser', () => {
  it('finds the latest price on or before a date and the quantity held', () => {
    const d = withDepot();
    const s = d.prices!['AAA.CO'];
    expect(priceAt(s, '2025-01-04')).toEqual(priceAt(s, '2025-01-03')); // lørdag → fredagens kurs
    expect(priceAt(s, '2024-01-01')).toBeUndefined();
    expect(qtyAt(d.holdings![0], '2025-07-09')).toBe(100);
    expect(qtyAt(d.holdings![0], '2025-07-10')).toBe(60);
    expect(mergeDays([['2025-01-01', 1], ['2025-01-02', 2]], [['2025-01-02', 3], ['2025-01-03', 4]])).toEqual([['2025-01-01', 1], ['2025-01-02', 3], ['2025-01-03', 4]]);
  });

  it('values the depot as quantity × price, and flags papers without a price', () => {
    const d = withDepot();
    const a = priceAt(d.prices!['AAA.CO'], '2025-12-31')!.price, f = priceAt(d.prices!['FND.CO'], '2025-12-31')!.price;
    expect(depotValueAt(d, 'acc-depot', '2025-12-31')).toEqual({ value: 60 * a + Math.round(12.5 * f), priceDate: '2025-12-31', missing: [] });
    const noPrice = { ...d, prices: { 'AAA.CO': d.prices!['AAA.CO'] } };
    expect(depotValueAt(noPrice, 'acc-depot', '2025-12-31').missing).toEqual(['FND.CO']);
    expect(fetchFrom(d, 'AAA.CO')).toBe('2026-12-06');
    expect(fetchFrom({ ...d, prices: {} }, 'AAA.CO')).toBe('2024-05-25');
  });

  it('estimates month-end values between your own values, which always count', () => {
    const d = withDepot();
    const pts = depotValuePoints(d, 'acc-depot', '2026-12-11');
    expect(pts[0].date).toBe(d.settings.bookStart);
    expect(pts.at(-2)!.date).toBe('2026-11-30');
    expect(pts.at(-1)!.date).toBe('2026-12-11');
    const own = d.valuations.filter((v) => v.accountId === 'acc-depot').map((v) => [v.date, v.value]).sort();
    const { data, written, anchors } = withDepotValues(d, 'acc-depot', '2026-12-11');
    // Demoens egne værdier (2024-12-31, 2025-06-30, 2025-12-31, 2026-06-30) bliver stående – estimater kun på de andre datoer.
    expect(anchors).toBe(4);
    expect(written).toBe(pts.length - 4);
    const mine = data.valuations.filter((v) => v.accountId === 'acc-depot');
    expect(mine.filter((v) => !v.auto).map((v) => [v.date, v.value]).sort()).toEqual(own);
    // Estimatet = beholdning × kurs + forskellen til dine værdier, lagt lineært ud imellem dem.
    const calc = (date: string) => depotValueAt(d, 'acc-depot', date).value;
    const off1 = 31000_00 - calc('2025-06-30'), off2 = 35650_00 - calc('2025-12-31'), off3 = 40100_00 - calc('2026-06-30');
    const est = (date: string) => mine.find((v) => v.date === date)!.value;
    expect(est('2025-09-30')).toBe(calc('2025-09-30') + Math.round(off1 + (off2 - off1) * (92 / 184)));
    expect(est('2026-11-30')).toBe(calc('2026-11-30') + off3);
    expect(anchorOffset(d, 'acc-depot')('2025-06-30')).toBe(off1);
    // Næste opdatering (nye kurser): ingen dubletter.
    const again = withDepotValues(data, 'acc-depot', '2026-12-11');
    expect(again.data.valuations.filter((v) => v.accountId === 'acc-depot')).toHaveLength(mine.length);
    // Regnskabet bruger din egen værdi ultimo 2025 og går stadig op.
    const e = buildEngine(again.data);
    const s = e.statement(again.data.periods[0]);
    expect(s.rows.find((r) => r.ref === 'acc:acc-depot')!.close).toBe(35650_00);
    expect(s.equityOpen + s.result + s.openingInPeriod).toBe(s.equityClose);
  });

  it('re-aligns the estimates when you change one of your own values', () => {
    const { data } = withDepotValues(withDepot(), 'acc-depot', new Date().toISOString().slice(0, 10));
    const before = data.valuations.find((v) => v.accountId === 'acc-depot' && v.date === '2025-09-30')!.value;
    const acc = data.accounts.find((a) => a.id === 'acc-depot')!;
    const after = withValuation(data, acc, '2025-12-31', 39650_00);
    const v = after.valuations.find((x) => x.accountId === 'acc-depot' && x.date === '2025-09-30')!;
    expect(v.auto).toBe('prices');
    expect(v.value - before).toBe(Math.round(4000_00 * (92 / 184)));
    // At rette et estimat gør det til din egen værdi.
    const fixed = withValuation(after, acc, '2025-09-30', 33000_00);
    expect(fixed.valuations.find((x) => x.accountId === 'acc-depot' && x.date === '2025-09-30')).toMatchObject({ value: 33000_00, auto: undefined });
  });
});

describe('gevinst uden indskud', () => {
  it('is value minus what you put in (buys − sells), so deposits are not gains', async () => {
    const { gainSeries, paperLinks } = await import('./prices');
    const d = withDepot();
    const fnd = d.holdings![1]; // 12,5 stk. købt 2025-03-14 – uden beløb, så kursen den dag er prisen
    const pts = gainSeries(d, [fnd], '2025-01-01', '2026-12-11');
    expect(pts[0].date).toBe('2025-03-14');
    expect(pts[0].gain).toBe(0);
    const p0 = priceAt(d.prices!['FND.CO'], '2025-03-14')!.price, p1 = priceAt(d.prices!['FND.CO'], '2026-12-11')!.price;
    expect(pts.at(-1)).toEqual({ date: '2026-12-11', value: Math.round(12.5 * p1), invested: Math.round(12.5 * p0), gain: Math.round(12.5 * p1) - Math.round(12.5 * p0) });
    expect(pts.length).toBeLessThanOrEqual(260);
    // Med salg: det, du tog ud, trækkes fra det indsatte – gevinsten forsvinder ikke ved et salg.
    const aaa = { ...d.holdings![0], changes: [{ id: 'a', date: '2025-01-02', qty: 10, amount: 1000_00 }, { id: 'b', date: '2025-06-02', qty: -10, amount: 1500_00 }] };
    const last = gainSeries(d, [aaa], '2025-01-01', '2026-12-11').at(-1)!;
    expect(last).toMatchObject({ value: 0, invested: -500_00, gain: 500_00 });
    expect(paperLinks('NOVO-B.CO', 'Novo Nordisk', 'DK0062498333').map((l) => l.url)).toEqual([
      'https://finance.yahoo.com/quote/NOVO-B.CO', 'https://www.google.com/finance/quote/NOVO-B:CPH', 'https://www.google.com/search?q=DK0062498333%20site%3Anordnet.dk',
    ]);
  });
});
