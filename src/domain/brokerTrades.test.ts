import { describe, expect, it } from 'vitest';
import { avgCost, isUnresolved, newTrades, parseBrokerTrades, withBrokerTrades, withSymbol } from './brokerTrades';
import { parseCsv } from './csv';
import { demoData } from './demo';

// Som Nordnets transaktionseksport (forkortet): to "Valuta"-kolonner, kurs i papirets valuta, beløb i kroner.
const NORDNET = [
  'Id;Bogføringsdag;Handelsdag;Valørdag;Depot;Transaktionstype;Værdipapirer;Værdipapirtype;ISIN;Antal;Kurs;Rente;Samlede afgifter;Valuta;Beløb;Valuta;Indkøbsværdi;Totalt antal;Saldo',
  '101;2025-02-04;2025-02-03;2025-02-05;123;KØBT;Novo Nordisk B;Aktie;DK0062498333;10;700,00;;29,00;DKK;-7.029,00;DKK;7.029,00;10;2.971,00',
  '102;2025-03-03;2025-03-03;2025-03-03;123;KØBT;Sparindex INDEX Globale Aktier KL;Investeringsforening;DK0060747822;12,3456;200,50;;0;DKK;-2.475,30;DKK;2.475,30;12,3456;495,70',
  '103;2025-05-12;2025-05-09;2025-05-13;123;SOLGT;Novo Nordisk B;Aktie;DK0062498333;4;650,00;;29,00;DKK;2.571,00;DKK;-2.811,60;6;3.066,70',
  '104;2025-06-02;2025-06-02;2025-06-02;123;UDBYTTE;Novo Nordisk B;Aktie;DK0062498333;6;5,00;;;DKK;30,00;DKK;;6;3.096,70',
  '105;2025-07-01;2025-07-01;2025-07-01;123;SPLIT;Novo Nordisk B;Aktie;DK0062498333;6;;;;DKK;0;DKK;;12;3.096,70',
  '106;2025-08-01;2025-08-01;2025-08-01;123;INDBETALING;;;;;;;;DKK;1.000,00;;;;4.096,70',
].join('\n');

describe('beholdning fra en Nordnet-eksport', () => {
  it('reads buys and sells with ISIN, quantity and price – and skips dividends', () => {
    const { trades, skipped } = parseBrokerTrades(parseCsv(NORDNET));
    expect(trades.map((t) => [t.date, t.isin, t.qty, t.price, t.amount])).toEqual([
      ['2025-02-03', 'DK0062498333', 10, 700, 7029_00],
      ['2025-03-03', 'DK0060747822', 12.3456, 200.5, 2475_30],
      ['2025-05-09', 'DK0062498333', -4, 650, 2571_00],
    ]);
    expect(trades[0]).toMatchObject({ name: 'Novo Nordisk B', currency: 'DKK' });
    // Udbytte har et antal (beholdningen), men ændrer den ikke. Split tælles ikke – det står i oversigten.
    expect(skipped).toEqual([{ type: 'UDBYTTE', count: 1 }, { type: 'SPLIT', count: 1 }]);
  });

  it('reads the English export', () => {
    const { trades } = parseBrokerTrades(parseCsv([
      'Id,Booking day,Trade day,Transaction type,Security,ISIN,Quantity,Price,Total Fees,Currency,Amount',
      '9,2026-01-05,2026-01-02,BUY,iShares Core MSCI World,IE00B4L5Y983,3,"95.10",1.5,EUR,"-2,140.00"',
    ].join('\n')));
    expect(trades).toMatchObject([{ date: '2026-01-02', isin: 'IE00B4L5Y983', qty: 3, price: 95.1, currency: 'EUR', amount: 214000 }]);
  });

  it('builds holdings per ISIN, skips trades already added, and merges when linked to a symbol', () => {
    const { trades } = parseBrokerTrades(parseCsv(NORDNET));
    const d0 = demoData();
    const { data, added } = withBrokerTrades(d0, 'acc-depot', trades);
    expect(added).toBe(3);
    const hs = data.holdings!;
    expect(hs.map((h) => [h.symbol, h.name, h.changes.length])).toEqual([['isin:DK0062498333', 'Novo Nordisk B', 2], ['isin:DK0060747822', 'Sparindex INDEX Globale Aktier KL', 1]]);
    expect(hs.every(isUnresolved)).toBe(true);
    expect(avgCost(hs[0])).toBe(70290);
    // Samme fil igen: intet nyt.
    expect(newTrades(data, 'acc-depot', trades)).toHaveLength(0);
    expect(withBrokerTrades(data, 'acc-depot', trades).added).toBe(0);
    // Koblet til kursleverandørens symbol – og et papir, du selv havde tastet under samme symbol, lægges sammen med det.
    const typed = { ...data, holdings: [...hs, { id: 'mine', symbol: 'NOVO-B.CO', accountId: 'acc-depot', changes: [{ id: 'c0', date: '2024-01-02', qty: 5 }] }] };
    const linked = withSymbol(typed, hs[0].id, 'NOVO-B.CO');
    const novo = linked.holdings!.filter((h) => h.symbol === 'NOVO-B.CO');
    expect(novo).toHaveLength(1);
    expect(novo[0]).toMatchObject({ id: 'mine', isin: 'DK0062498333' });
    expect(novo[0].changes.reduce((s, c) => s + c.qty, 0)).toBe(11);
  });
});

describe('køb fra eksporten skal bogføres som flytning til depotet', () => {
  it('finds the bank transactions of the trades, and fixes the return once they are transfers', async () => {
    const { buildTxs, guessMapping } = await import('./csv');
    const { buildEngine } = await import('./engine');
    const { valuationResultInPeriod } = await import('./ledger');
    const { withDepotValues, withPrices } = await import('./prices');
    const { tradeTxs, withTradesAsTransfers } = await import('./brokerTrades');
    // Handler efter demoens sidste egne værdi (2026-06-30), så det er estimatet, der bestemmer ultimo.
    const csv = NORDNET.replace(/2025-0(\d)-/g, '2026-0$1-').replace(/2026-0([2-6])-/g, (_m, x) => `2026-0${Number(x) + 3}-`);
    const sheet = parseCsv(csv);
    let d = demoData();
    d = { ...d, accounts: [...d.accounts, { id: 'acc-nn', name: 'Nordnet kontanter', kind: 'bank', side: 'asset', aliases: [] }] };
    d = { ...d, txs: [...d.txs, ...buildTxs(sheet, guessMapping(sheet) as never, 'acc-nn').txs] };
    d = withBrokerTrades(d, 'acc-depot', parseBrokerTrades(sheet).trades).data;
    d = withSymbol(d, d.holdings![0].id, 'NOVO.CO');
    d = withSymbol(d, d.holdings![1].id, 'SPX.CO');
    // Kurserne står stille på handelskursen: det rigtige afkast er kun minus kurtagen.
    const flat = (price: number): [string, number][] => Array.from({ length: 700 }, (_, i) => [new Date(Date.parse('2025-01-01') + i * 86_400_000).toISOString().slice(0, 10), price]);
    d = withPrices(d, { symbol: 'NOVO.CO', name: 'Novo', currency: 'DKK', days: flat(70000) });
    d = withPrices(d, { symbol: 'SPX.CO', name: 'Sparindex', currency: 'DKK', days: flat(20050) });
    d = withDepotValues(d, 'acc-depot', '2026-11-30').data;
    const half = { id: 'h2', name: '2. halvår', start: '2026-07-01', end: '2026-11-30' } as never;
    const result = (x: typeof d) => [...valuationResultInPeriod(x, buildEngine(x).ledger, half, 'acc-depot').values()].reduce((a, b) => a + b, 0);
    const found = tradeTxs(d, buildEngine(d).resolved, 'acc-depot');
    expect(found.map((f) => [f.tx.date, f.tx.amount, f.ok])).toEqual([['2026-05-04', -7029_00, false], ['2026-08-12', 2571_00, false], ['2026-06-03', -2475_30, false]]);
    // Fejlen: handler, der ikke er flytninger, tæller som afkast – her salget i august: depotet falder 2.800 kr., men pengene
    // (2.571 kr.) står som noget andet på kontantkontoen. Køb tæller tilsvarende som afkast.
    expect(result(d)).toBe(-2800_00);
    const fixed = withTradesAsTransfers(d, 'acc-depot', found.map((f) => f.tx.id));
    expect(fixed.changed).toBe(3);
    // Efter: salget gav 2.571 kr. for papirer, der stod til 4 × 700 = 2.800 kr. → −229 kr. Købet i juni er ikke længere afkast.
    expect(result(fixed.data)).toBe(2571_00 - 2800_00);
    expect(tradeTxs(fixed.data, buildEngine(fixed.data).resolved, 'acc-depot').every((f) => f.ok)).toBe(true);
  });
});
