import { describe, expect, it } from 'vitest';
import { buildEngine } from './engine';
import { showcaseData } from './showcase';
import type { AppData } from './types';

/** Demo-data, hvor decemberlønnen 2026 er opdelt i løn før skat og skat. */
function withTaxSplit(net: string[] = []): AppData {
  const d = showcaseData();
  const t = d.txs.find((x) => x.date === '2026-12-01' && x.text.startsWith('Løn Nordlys'))!;
  t.splits = [{ type: 'income', categoryId: 'in-loen--fast-loen', amount: t.amount + 9_500_00 }, { type: 'expense', categoryId: 'ex-skat', amount: -9_500_00 }];
  d.settings = { ...d.settings, netCategories: net };
  return d;
}
const row = (list: { id: string; amount: number }[], id: string) => list.find((c) => c.id === id)?.amount ?? 0;

describe('regnskab: brutto eller netto pr. kategori', () => {
  it('brutto: lønnen før skat og skatten står hver for sig – netto: skatten er trukket fra lønnen, resultatet er det samme', () => {
    const p = withTaxSplit().periods.find((x) => x.id === 'p-2026')!;
    const gross = buildEngine(withTaxSplit()).statement(p);
    const net = buildEngine(withTaxSplit(['in-loen'])).statement(p);
    expect(gross.nettable).toEqual(expect.arrayContaining(['in-loen', 'ex-skat', 'ex-atp']));
    const skat = row(gross.expense, 'ex-skat'), atp = row(gross.expense, 'ex-atp');
    expect(skat).toBeGreaterThan(9_500_00);
    expect(atp).toBe(10 * 99_00);
    expect(row(net.expense, 'ex-skat')).toBe(0);
    expect(row(net.expense, 'ex-atp')).toBe(0);
    expect(row(gross.income, 'in-loen') - row(net.income, 'in-loen')).toBe(skat + atp);
    expect(net.netted).toEqual({ 'in-loen': skat + atp });
    expect(net.result).toBe(gross.result);
    expect(net.equityClose).toBe(gross.equityClose);
  });
});
