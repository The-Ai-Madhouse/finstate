import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { guessDepotType, guessPaperType, paperIncome, paperTaxYear } from './paperTax';
import type { AppData } from './types';

function withDepot(type?: 'frit' | 'ask' | 'pension'): AppData {
  const d = demoData();
  d.accounts.push({ id: 'dep', name: 'Mit depot', kind: 'valuation', typeId: 'type-inv', side: 'asset', aliases: [], depotType: type });
  d.prices = {
    AAA: { symbol: 'AAA', name: 'Aktie A', currency: 'DKK', days: [['2024-12-31', 100_00], ['2025-06-30', 120_00], ['2025-12-31', 150_00]], fetchedAt: '2026-01-01' },
    ETF: { symbol: 'ETF', name: 'iShares Core MSCI World UCITS ETF', currency: 'DKK', days: [['2024-12-31', 200_00], ['2025-12-31', 250_00]], fetchedAt: '2026-01-01' },
  };
  d.holdings = [
    { id: 'h1', symbol: 'AAA', accountId: 'dep', changes: [{ id: 'c1', date: '2024-06-01', qty: 10, amount: 900_00 }, { id: 'c2', date: '2025-06-30', qty: -4, amount: 480_00 }] },
    { id: 'h2', symbol: 'ETF', accountId: 'dep', changes: [{ id: 'c3', date: '2024-03-01', qty: 10, amount: 1_800_00 }] },
  ];
  return d;
}

describe('skat af værdipapirer', () => {
  it('gætter papir- og kontotype ud fra navnet', () => {
    expect(guessPaperType('iShares Core MSCI World UCITS ETF')).toBe('etf');
    expect(guessPaperType('iShares Euro Govt Bond UCITS ETF')).toBe('etfKapital');
    expect(guessPaperType('Sparinvest Index Globale Aktier KL')).toBe('forening');
    expect(guessPaperType('Novo Nordisk B')).toBe('aktie');
    expect(guessDepotType({ name: 'Aktiesparekonto' })).toBe('ask');
    expect(guessDepotType({ name: 'Ratepension' })).toBe('pension');
    expect(guessDepotType({ name: 'Aktiedepot' })).toBe('frit');
  });

  it('frit depot: aktier ved salg (gennemsnitsmetoden), ETF lager', () => {
    const [dp] = paperTaxYear(withDepot('frit'), 2025, '2026-02-01').filter((x) => x.account.id === 'dep');
    const a = dp.papers.find((p) => p.holding.id === 'h1')!;
    expect(a.method).toBe('realisation');
    expect(a.gain).toBe(480_00 - 360_00);              // solgt 4 af 10 købt for 900 kr.
    expect(a.unrealized).toBe(6 * 150_00 - 540_00);
    const etf = dp.papers.find((p) => p.holding.id === 'h2')!;
    expect(etf.method).toBe('lager');
    expect(etf.gain).toBe(10 * 50_00);                 // 2.000 → 2.500
    expect(paperIncome([dp])).toEqual({ aktie: 120_00 + 500_00, kapital: 0 });
  });

  it('aktiesparekonto: 17 % af årets stigning – ikke på årsopgørelsen', () => {
    const [dp] = paperTaxYear(withDepot('ask'), 2025, '2026-02-01').filter((x) => x.account.id === 'dep');
    // AAA: 6 × 150 − 10 × 100 + 480 (salg) = 380; ETF: 500.
    expect(dp.lagerGain).toBe(380_00 + 500_00);
    expect(dp.bankTax).toBe(Math.round(880_00 * 0.17));
    expect(paperIncome([dp])).toEqual({ aktie: 0, kapital: 0 });
  });
});
