import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { depotValueAt, depotValuePoints, fetchFrom, mergeDays, priceAt, qtyAt, withDepotValues, withPrices } from './prices';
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

  it('writes month-end values plus the latest price, replaces only its own values on later updates', () => {
    const d = withDepot();
    const pts = depotValuePoints(d, 'acc-depot', '2026-12-11');
    expect(pts[0].date).toBe(d.settings.bookStart);
    expect(pts.at(-2)!.date).toBe('2026-11-30');
    expect(pts.at(-1)!.date).toBe('2026-12-11');
    const { data, written, replaced } = withDepotValues(d, 'acc-depot', '2026-12-11');
    expect(written).toBe(pts.length);
    // Demoens egne værdier (2024-12-31, 2025-06-30, 2025-12-31, 2026-06-30) ligger på månedsskift og erstattes.
    expect(replaced).toBe(4);
    const mine = data.valuations.filter((v) => v.accountId === 'acc-depot');
    expect(mine.every((v) => v.auto === 'prices')).toBe(true);
    // Næste opdatering (nye kurser): ingen dubletter.
    const again = withDepotValues(data, 'acc-depot', '2026-12-11');
    expect(again.data.valuations.filter((v) => v.accountId === 'acc-depot')).toHaveLength(mine.length);
    expect(again.replaced).toBe(0);
    // Regnskabet går stadig op, og depotets ultimo 2025 er beholdning × kurs.
    const e = buildEngine(again.data);
    const s = e.statement(again.data.periods[0]);
    expect(s.rows.find((r) => r.ref === 'acc:acc-depot')!.close).toBe(depotValueAt(d, 'acc-depot', '2025-12-31').value);
    expect(s.equityOpen + s.result + s.openingInPeriod).toBe(s.equityClose);
  });
});
