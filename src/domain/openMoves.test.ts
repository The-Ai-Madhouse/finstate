import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { balancesAt } from './ledger';
import { openMoves } from './openMoves';
import { pairItems } from './settle';
import type { AppData } from './types';

const setup = (d: AppData, periodId = 'p-2026') => {
  const e = buildEngine(d);
  const period = d.periods.find((p) => p.id === periodId)!;
  return { e, period, om: (ref: string) => openMoves(d, e.ledger, e.resolved, e.txById, ref, period) };
};

describe('det, der er tilbage på en post', () => {
  it('on a settled post: unpaired movements and groups that do not add up – what adds up drops out', () => {
    // Udlæg for Jonas fra lønkontoen (Jonas skylder mig mere) og hans tilbagebetaling.
    const tx = (id: string, date: string, text: string, amount: number) =>
      ({ id, accountId: 'acc-loen', date, text, amount, seq: 900, importedAt: '2026-01-01', manual: { type: 'internal' as const, targetAccountId: 'acc-jonas' } });
    const base = demoData();
    const d0 = { ...base, txs: [...base.txs, tx('u1', '2026-02-03', 'Koncertbilletter til Jonas', -300_00), tx('u2', '2026-02-10', 'Pizza til Jonas', -200_00), tx('r1', '2026-02-20', 'MobilePay fra Jonas', 500_00), tx('u3', '2026-03-01', 'Biograf til Jonas', -150_00)] };
    const { e, period, om } = setup(d0);
    const before = om('acc:acc-jonas')!;
    expect(before.mode).toBe('settle');
    expect([...before.keys].sort()).toEqual(['tx:r1', 'tx:u1', 'tx:u2', 'tx:u3']);
    // Intet parret: alt er tilbage, og summen er postens ultimo.
    expect(before.remaining).toBe(balancesAt(e.ledger, period.end).get('acc:acc-jonas') ?? 0);

    // Udlæg 1 + 2 og tilbagebetalingen går op: de forsvinder – kun biografen er tilbage.
    const d1 = pairItems(d0, 'acc-jonas', ['tx:u1', 'tx:u2', 'tx:r1']);
    const after = setup(d1).om('acc:acc-jonas')!;
    expect([...after.keys]).toEqual(['tx:u3']);
    expect(after.remaining).toBe(before.remaining);

    // En gruppe, der ikke går op (kun udlæg 1 + tilbagebetalingen), står stadig som tilbage.
    const d2 = pairItems(d0, 'acc-jonas', ['tx:u1', 'tx:r1']);
    expect([...setup(d2).om('acc:acc-jonas')!.keys].sort()).toEqual(['tx:r1', 'tx:u1', 'tx:u2', 'tx:u3']);
  });

  it('on a bank account: transfers that are missing their counterpart', () => {
    const d0 = demoData();
    const { om } = setup(d0);
    expect(om('acc:acc-loen')!.keys.size).toBe(0);
    // Ophæv en automatisk parring: begge sider mangler nu modpost.
    const { e, period } = setup(d0);
    const t = d0.txs.find((x) => x.accountId === 'acc-loen' && x.date >= period.start && x.date <= period.end && e.resolved.get(x.id)?.pairId)!;
    const partner = e.resolved.get(t.id)!.pairId!;
    const d1 = { ...d0, txs: d0.txs.map((x) => (x.id === t.id || x.id === partner ? { ...x, noAutoPair: true } : x)) };
    const o = setup(d1).om('acc:acc-loen')!;
    expect(o.mode).toBe('transfers');
    expect(o.keys.has(`tx:${t.id}`)).toBe(true);
    expect(o.remaining).toBe(t.amount);
  });

  it('has nothing to add up on posts you value yourself', () => {
    expect(setup(demoData()).om('acc:acc-depot')).toBeUndefined();
  });
});
