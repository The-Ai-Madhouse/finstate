import { describe, expect, it } from 'vitest';
import { splitLines } from './classify';
import type { Tx } from './types';

const tx = (amount: number): Tx => ({ id: 't', accountId: 'a', date: '2026-12-01', text: 'Løn', amount, seq: 0, importedAt: '' });

describe('husket opdeling med en del i modsat retning (fx skat på en løn)', () => {
  const rule = [
    { cls: { type: 'income' as const, categoryId: 'in-loen' } },
    { cls: { type: 'expense' as const, categoryId: 'ex-skat' }, amount: -10_000_00 },
    { cls: { type: 'internal' as const, targetAccountId: 'acc-pension' }, amount: -2_000_00 },
  ];
  it('lønnen før skat bliver resten, skatten en udgift og pensionen en intern overførsel', () => {
    const lines = splitLines(tx(18_000_00), rule);
    expect(lines.map((l) => [l.type, l.amount])).toEqual([['income', 30_000_00], ['expense', -10_000_00], ['internal', -2_000_00]]);
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(18_000_00);
  });
});
