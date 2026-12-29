import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { diffData } from './diff';
import { revertSection } from './revert';
import type { AppData } from './types';

/** "Efter": nye transaktioner (fra en ny import), en ændret kategori, en note og en ny kategori. */
function changed(before: AppData): AppData {
  const d: AppData = structuredClone(before);
  const t0 = d.txs[0], t1 = d.txs[1];
  d.txs = d.txs.map((t) => (t.id === t0.id ? { ...t, manual: { type: 'expense', categoryId: 'ex-hobby-sport' } } : t.id === t1.id ? { ...t, memo: 'Husk kvittering' } : t));
  d.categories = [...d.categories, { id: 'ex-ny', name: 'Ny kategori', kind: 'expense' }];
  const added = [1, 2, 3].map((i) => ({ ...t0, id: `tx-ny-${i}`, text: `Ny ${i}`, date: '2026-12-1' + i, amount: -1000 * i, manual: undefined, memo: undefined, seq: 9000 + i }));
  d.txs = [...d.txs, ...added];
  d.imports = [...(d.imports ?? []), { id: 'imp-ny', fileName: 'bank.csv', accountId: t0.accountId, importedAt: '2026-12-16', txIds: added.map((t) => t.id) }];
  return d;
}

describe('fortryd en sektion af ændringerne', () => {
  it('undoes new transactions (and their import) without touching the rest', () => {
    const before = demoData(), after = changed(before);
    expect(diffData(before, after).txAdded).toHaveLength(3);
    const { data, count } = revertSection(after, before, 'txAdded');
    expect(count).toBe(3);
    const d = diffData(before, data);
    expect(d.txAdded).toHaveLength(0);
    expect(d.txChanged).toHaveLength(1);   // resten er urørt
    expect(d.notesChanged).toHaveLength(1);
    expect((data.imports ?? []).some((r) => r.id === 'imp-ny')).toBe(false);
  });

  it('undoes chosen lines only, and other sections one at a time', () => {
    const before = demoData(), after = changed(before);
    const one = revertSection(after, before, 'txAdded', ['tx-ny-2']);
    expect(one.count).toBe(1);
    expect(diffData(before, one.data).txAdded.map((t) => t.id)).toEqual(['tx-ny-1', 'tx-ny-3']);
    expect(diffData(before, revertSection(after, before, 'txChanged').data).txChanged).toHaveLength(0);
    expect(diffData(before, revertSection(after, before, 'notes').data).notesChanged).toHaveLength(0);
    expect(diffData(before, revertSection(after, before, 'categories').data).catAdded).toHaveLength(0);
    // Fjernede transaktioner kommer tilbage.
    const gone = { ...after, txs: after.txs.filter((t) => t.id !== before.txs[5].id) };
    const back = revertSection(gone, before, 'txRemoved');
    expect(back.count).toBe(1);
    expect(back.data.txs.some((t) => t.id === before.txs[5].id)).toBe(true);
  });

  it('keeps a new category that is in use', () => {
    const before = demoData(), after = changed(before);
    after.txs[2] = { ...after.txs[2], manual: { type: 'expense', categoryId: 'ex-ny' } };
    const r = revertSection(after, before, 'categories');
    expect(r.data.categories.some((c) => c.id === 'ex-ny')).toBe(true);
  });
});
