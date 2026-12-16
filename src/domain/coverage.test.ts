import { describe, expect, it } from 'vitest';
import { addBankTxs } from './bankImport';
import { autoRange, coverageIn, lastFetchIn } from './coverage';
import { emptyData } from './defaults';
import type { AppData } from './types';

const P24 = { start: '2024-01-01', end: '2024-12-31' };
const P26 = { start: '2026-01-01', end: '2026-12-31' };
const TODAY = '2026-12-16';

/** En konto med transaktioner hver uge i 2024 (undtagen maj–juni) og i 2026 indtil 1. december. */
function data(): AppData {
  const d = emptyData();
  d.accounts = [{ id: 'a', name: 'Lønkonto', kind: 'bank', side: 'asset', aliases: [] }];
  let i = 0;
  const add = (date: string) => d.txs.push({ id: `t${i++}`, accountId: 'a', date, text: 'x', amount: -100, seq: i, importedAt: '' });
  for (let t = Date.parse('2024-01-02'); t <= Date.parse('2024-12-30'); t += 7 * 86_400_000) {
    const s = new Date(t).toISOString().slice(0, 10);
    if (s < '2024-05-01' || s > '2024-06-30') add(s);
  }
  for (let t = Date.parse('2026-01-02'); t <= Date.parse('2026-12-01'); t += 7 * 86_400_000) add(new Date(t).toISOString().slice(0, 10));
  return d;
}

describe('dækning pr. financial statement', () => {
  it('only looks inside the period – 2024 does not see 2026 data, and gaps are found', () => {
    const d = data();
    const c24 = coverageIn(d, 'a', P24, TODAY);
    expect(c24.first).toBe('2024-01-02');
    expect(c24.last).toBe('2024-12-24');
    expect(c24.gaps).toEqual([['2024-05-01', '2024-07-01']]);
    const c26 = coverageIn(d, 'a', P26, TODAY);
    expect(c26.first).toBe('2026-01-02');
    expect(c26.gaps).toEqual([['2026-11-28', TODAY]]);   // seneste transaktion 27. nov – mangler siden
    expect(coverageIn(d, 'a', { start: '2025-01-01', end: '2025-12-31' }, TODAY)).toEqual({ gaps: [['2025-01-01', '2025-12-31']], complete: false });
  });

  it('fetches automatically from where data is missing to the end of the period (or today)', () => {
    const d = data();
    expect(autoRange(d, 'a', P24, TODAY)).toEqual({ from: '2024-05-01', to: '2024-12-31', complete: false });
    expect(autoRange(d, 'a', { start: '2025-01-01', end: '2025-12-31' }, TODAY)).toEqual({ from: '2025-01-01', to: '2025-12-31', complete: false });
    expect(autoRange(d, 'a', P26, TODAY)).toEqual({ from: '2026-11-28', to: TODAY, complete: false });
    // Alt hentet: hent den sidste uge igen (sene bogføringer).
    const recent = { ...d, txs: [...d.txs, { ...d.txs[0], id: 'ny', date: '2026-12-12' }] };
    expect(autoRange(recent, 'a', P26, TODAY)).toEqual({ from: '2026-12-09', to: TODAY, complete: true });
    // En hentning af en stille periode tæller som dækket.
    const filled = addBankTxs(d, 'a', [], 'Bank', '2026-12-16T10:00:00Z', { from: '2024-05-01', to: '2024-07-01' }).data;
    expect(coverageIn(filled, 'a', P24, TODAY).complete).toBe(true);
  });

  it('shows the last fetch that touched the period', () => {
    const acc = { bankFetches: [
      { at: '2026-12-16T09:00:00Z', ok: true, added: 3, from: '2026-12-01', to: '2026-12-16' },
      { at: '2026-12-15T09:00:00Z', ok: true, added: 40, from: '2024-01-01', to: '2024-12-31' },
    ] };
    expect(lastFetchIn(acc, P24)?.added).toBe(40);
    expect(lastFetchIn(acc, P26)?.added).toBe(3);
    expect(lastFetchIn(acc, { start: '2025-01-01', end: '2025-12-31' })).toBeUndefined();
  });
});
