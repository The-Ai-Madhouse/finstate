import { describe, expect, it } from 'vitest';
import { buildEngine, periodChecks } from './engine';
import { settleState } from './settle';
import { showcaseData } from './showcase';
import { detectSubscriptions } from './subscriptions';

describe('demo (showcase): fem års fiktive data', () => {
  const d = showcaseData();
  const e = buildEngine(d);

  it('har fem financial statements, der slutter i 2026', () => {
    expect(d.periods.map((p) => p.name)).toEqual(['2022', '2023', '2024', '2025', '2026']);
    expect(d.txs.some((t) => t.date.startsWith('2022'))).toBe(true);
    expect(d.txs.every((t) => t.date <= '2026-12-31')).toBe(true);
  });

  it('2022–2025 er færdige: alt afgjort, alle overførsler parret, regnskabet går op', () => {
    for (const p of d.periods.filter((x) => x.name !== '2026')) {
      const bad = periodChecks(e, p).filter((c) => c.level === 'error' || c.level === 'warn');
      expect(bad.map((c) => `${p.name}: ${c.title}`)).toEqual([]);
      expect(settleState(d, e.ledger, 'acc-jonas', p).done).toBe(true);
    }
  });

  it('2026 er i gang: noget at gennemgå, en overførsel uden modpost og et udlæg, der mangler at blive betalt', () => {
    const p = d.periods.find((x) => x.name === '2026')!;
    const checks = periodChecks(e, p);
    expect(checks.find((c) => c.id === 'review')?.level).toBe('warn');
    expect(checks.find((c) => c.id === 'transit')?.level).not.toBe('ok');
    expect(checks.find((c) => c.id === 'balance')?.level).toBe('ok');
    expect(settleState(d, e.ledger, 'acc-jonas', p).pending.length).toBeGreaterThan(0);
  });

  it('har kurtage, opdelinger, "hører sammen", udlæg til venner, mål og abonnementer', () => {
    expect(d.txs.filter((t) => t.trade).length).toBeGreaterThan(10);
    expect(d.txs.some((t) => t.trade && !t.splits)).toBe(true);
    expect(d.txs.some((t) => t.splits?.some((s) => s.targetAccountId === 'acc-venner'))).toBe(true);
    expect(settleState(d, e.ledger, 'acc-venner', d.periods.find((p) => p.id === 'p-2026')).done).toBe(true);
    expect(d.txs.filter((t) => t.link).length).toBe(2);
    expect(d.goals?.length).toBeGreaterThanOrEqual(3);
    expect(d.valuations.some((v) => v.accountId === 'acc-billaan' && v.value === 0)).toBe(true);
    const subs = detectSubscriptions(d, e.resolved).map((s) => s.name);
    expect(subs.length).toBeGreaterThanOrEqual(7);
  });
});
