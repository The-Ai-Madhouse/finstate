import { describe, expect, it } from 'vitest';
import { addBankTxs, nextFetchFrom } from './bankImport';
import { showcaseData } from './showcase';

describe('bankimport: transaktioner fra banken ind i Finstate', () => {
  const list = [
    { ref: 'r1', date: '2026-12-01', text: 'Løn', amount: 2640000, balance: 2700000 },
    { ref: 'r2', date: '2026-12-02', text: 'Bageri', amount: -4500, balance: 2695500 },
  ];
  it('lægger nye ind, springer allerede hentede over og noterer hentningen som en import', () => {
    const d0 = showcaseData();
    const a = addBankTxs(d0, 'acc-loen', list, 'Testbanken · Lønkonto');
    expect(a.added).toBe(2);
    expect(a.data.imports.at(-1)).toMatchObject({ accountId: 'acc-loen', from: '2026-12-01', to: '2026-12-02', fileName: 'Testbanken · Lønkonto' });
    const b = addBankTxs(a.data, 'acc-loen', [...list, { ref: 'r3', date: '2026-12-03', text: 'Kiosk', amount: -2000 }], 'igen');
    expect([b.added, b.skipped]).toEqual([1, 2]);
    expect(b.data.txs.length).toBe(d0.txs.length + 3);
  });
  it('henter fra dagen efter kontoens seneste transaktion', () => {
    const d = showcaseData();
    expect(nextFetchFrom(d, 'acc-loen', '2026-01-01')).toBe('2026-12-09');
    expect(nextFetchFrom(d, 'acc-ny', '2026-01-01')).toBe('2026-01-01');
  });
});
