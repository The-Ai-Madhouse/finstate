import { describe, expect, it } from 'vitest';
import { importBroker, previewDepot, splitByDepot, suggestTarget, type BrokerPlan } from './brokerImport';
import { tradeTxs, withSymbol } from './brokerTrades';
import { buildTxs, guessMapping, parseCsv } from './csv';
import { demoData } from './demo';
import { balanceBlocks, needsNoValue, putInDepot, rowName, takeOutOfDepot, depotMoves, depotNow, depotOf, depots, directDeposits, papersAcross, withDepot, withDepositsToCash } from './depots';
import { buildEngine } from './engine';
import { removeImport } from './imports';
import { balancesAt } from './ledger';
import { withDepotValues, withPrices } from './prices';
import type { AppData, ColumnMapping } from './types';

// En Nordnet-eksport med to depoter: samme papir i begge, og to køb for præcis samme beløb samme dag.
const HEAD = 'Id;Bogføringsdag;Handelsdag;Valørdag;Depot;Transaktionstype;Værdipapirer;ISIN;Antal;Kurs;Samlede afgifter;Valuta;Beløb;Valuta;Saldo';
const ROWS = [
  '1;2026-02-02;2026-02-02;2026-02-02;111;INDBETALING;;;;;;;10.000,00;DKK;10.000,00',
  '2;2026-02-03;2026-02-03;2026-02-05;222;INDBETALING;;;;;;;8.000,00;DKK;8.000,00',
  '3;2026-02-04;2026-02-04;2026-02-06;111;KØBT;Novo Nordisk B;DK0062498333;10;500,00;29,00;DKK;-5.029,00;DKK;4.971,00',
  '4;2026-02-04;2026-02-04;2026-02-06;222;KØBT;Novo Nordisk B;DK0062498333;10;500,00;29,00;DKK;-5.029,00;DKK;2.971,00',
  '5;2026-02-10;2026-02-10;2026-02-12;222;KØBT;Vestas Wind Systems;DK0061539921;10;100,00;0;DKK;-1.000,00;DKK;1.971,00',
  '6;2026-03-02;2026-03-02;2026-03-04;111;SOLGT;Novo Nordisk B;DK0062498333;4;600,00;29,00;DKK;2.371,00;DKK;7.342,00',
  '7;2026-03-20;2026-03-20;2026-03-20;111;UDBYTTE;Novo Nordisk B;DK0062498333;6;5,00;;DKK;30,00;DKK;7.372,00',
];
const csv = [HEAD, ...ROWS].join('\n');
const sheet = parseCsv(csv);
const m = guessMapping(sheet) as ColumnMapping;
const plansFor = (d: AppData): BrokerPlan[] => splitByDepot(sheet, m).map((group) => ({ group, target: suggestTarget(d, group.no) ?? { to: 'new', name: `Depot ${group.no}`, type: group.no === '222' ? 'ask' : 'frit' } }));
const opts = { fileName: 'nordnet.csv', from: '2026-02-01', to: '2026-03-31', periodId: undefined };
const run = (d: AppData) => importBroker(d, plansFor(d), m, opts);
const T = '2026-03-31';

describe('depot-eksport med flere depoter', () => {
  it('deler filen op og lægger hvert depots transaktioner, kontanter og papirer det rigtige sted', () => {
    const { data, done } = run(demoData());
    expect(done.map((x) => [x.name, x.fresh, x.trades])).toEqual([['Depot 111', 4, 2], ['Depot 222', 3, 2]]);
    const [a, b] = depots(data).filter((x) => x.no);
    expect([a.no, a.type, a.cash?.name, b.no, b.type]).toEqual(['111', 'frit', 'Depot 111 – kontanter', '222', 'ask']);
    const e = buildEngine(data);
    // To køb for samme beløb samme dag: hver sit depot.
    for (const x of [a, b]) {
      const t = tradeTxs(data, e.resolved, x.account.id);
      expect(t).toHaveLength(2);
      expect(t.every((y) => y.ok && y.tx.accountId === x.cash!.id)).toBe(true);
    }
    expect(depotNow(data, e.ledger, a, T)).toMatchObject({ cash: 7372_00 });
    expect(depotNow(data, e.ledger, b, T)).toMatchObject({ cash: 1971_00, atCost: ['Novo Nordisk B', 'Vestas Wind Systems'] });
    // Udbyttet er en indtægt og knyttet til papiret.
    const moves = depotMoves(data, e.resolved, a);
    expect(moves.map((x) => [x.kind, x.amount, x.holding?.name])).toEqual([
      ['dividend', 30_00, 'Novo Nordisk B'], ['sell', 2371_00, 'Novo Nordisk B'], ['buy', -5029_00, 'Novo Nordisk B'], ['deposit', 10_000_00, undefined],
    ]);
    expect(moves[0].tx!.manual?.type).toBe('income');
    // Samme papir på tværs af depoterne.
    expect(papersAcross(data, T).map((p) => [p.name, p.qty, p.parts.length])).toEqual([['Novo Nordisk B', 16, 2], ['Vestas Wind Systems', 10, 1]]);
  });

  it('regner værdien med kurs, og med købsprisen for papirer uden kurs', () => {
    let { data } = run(demoData());
    for (const h of data.holdings!.filter((x) => x.name === 'Novo Nordisk B')) data = withSymbol(data, h.id, 'NOVO-B.CO');
    data = withPrices(data, { symbol: 'NOVO-B.CO', name: 'Novo Nordisk B', currency: 'DKK', days: [['2026-02-01', 500_00], ['2026-03-30', 600_00]] });
    const b = depots(data).find((x) => x.no === '222')!;
    const n = depotNow(data, buildEngine(data).ledger, b, T);
    expect(n).toMatchObject({ papers: 6000_00 + 1000_00, cash: 1971_00, total: 8971_00, atCost: ['Vestas Wind Systems'] });
  });

  it('et depot, der er købt i året, starter i 0 – kursændringen er afkast, ikke noget du ejede fra starten', () => {
    let { data } = run(demoData());
    for (const h of data.holdings!) data = withSymbol(data, h.id, h.isin === 'DK0061539921' ? 'VWS.CO' : 'NOVO-B.CO');
    data = withPrices(data, { symbol: 'NOVO-B.CO', name: 'Novo', currency: 'DKK', days: [['2026-01-01', 500_00], ['2026-02-20', 550_00]] });
    const a = depots(data).find((x) => x.no === '111')!;
    data = withDepotValues(data, a.account.id, '2026-04-15').data;
    const { ledger } = buildEngine(data);
    expect(balancesAt(ledger, '2026-02-03').get(`acc:${a.account.id}`) ?? 0).toBe(0);
    expect(balancesAt(ledger, '2026-02-28').get(`acc:${a.account.id}`)).toBe(5500_00);
  });

  it('genkender depoterne næste gang og importerer intet to gange', () => {
    const first = run(demoData()).data;
    expect(plansFor(first).map((p) => p.target.to)).toEqual(['depot', 'depot']);
    const again = run(first);
    expect(again.done.map((x) => [x.fresh, x.trades])).toEqual([[0, 0], [0, 0]]);
    expect(again.data.txs).toHaveLength(first.txs.length);
    expect(again.data.accounts).toHaveLength(first.accounts.length);
  });

  it('spørger, når nummeret er ukendt, og der er et depot uden nummer', () => {
    expect(suggestTarget(demoData(), '111')).toBeUndefined(); // demoens "Aktiedepot"
    const none = { ...demoData(), accounts: demoData().accounts.filter((a) => a.id !== 'acc-depot') };
    expect(suggestTarget(none, '111')).toEqual({ to: 'new', name: 'Depot 111', type: 'frit' });
  });

  it('flytter transaktioner, der før blev importeret samlet på én konto – med dine valg', () => {
    let d = demoData();
    const { data: base, id, cashId } = withDepot(d, { name: 'Nordnet', no: '111', cash: 'new' });
    d = { ...base, txs: [...base.txs, ...buildTxs(sheet, m, cashId!).txs.map((t) => (t.amount === 8000_00 ? { ...t, memo: 'min note' } : { ...t, manual: { type: 'internal' as const, targetAccountId: id } }))] };
    const plans = plansFor(d).map((p) => (p.group.no === '222' ? { ...p, target: { to: 'new' as const, name: 'ASK', type: 'ask' as const } } : p));
    expect(previewDepot(d, plans[1].group, m, plans[1].target).moved.size).toBe(3);
    const { data } = importBroker(d, plans, m, opts);
    expect(data.txs).toHaveLength(d.txs.length);
    const ask = depots(data).find((x) => x.no === '222')!;
    const txs = data.txs.filter((t) => t.accountId === ask.cash!.id);
    expect(txs).toHaveLength(3);
    expect(txs.find((t) => t.amount === 8000_00)?.memo).toBe('min note');
    expect(txs.filter((t) => t.amount < 0).every((t) => t.manual?.targetAccountId === ask.account.id)).toBe(true);
  });

  it('fjernes filen igen, forsvinder handlerne også fra beholdningen', () => {
    let { data } = run(demoData());
    for (const r of data.imports.filter((x) => x.fileName === 'nordnet.csv')) data = removeImport(data, r.id);
    expect(data.holdings).toEqual([]);
    expect(data.txs).toHaveLength(demoData().txs.length);
  });
});

describe('penge ind i depotet', () => {
  const withBank = (manual?: boolean) => {
    const { data } = run(demoData());
    const a = depots(data).find((x) => x.no === '111')!;
    const tx = { id: 'bank-1', accountId: demoData().accounts.find((x) => x.kind === 'bank')!.id, date: '2026-02-01', text: 'Overførsel til Depot 111', amount: -10_000_00, seq: 0, importedAt: '', ...(manual ? { manual: { type: 'internal' as const, targetAccountId: a.account.id } } : {}) };
    const d = { ...data, txs: [...data.txs, tx] };
    return { d, a: depotOf(d, d.accounts.find((x) => x.id === a.account.id)!) };
  };

  it('en overførsel til depotets navn lander på kontantkontoen og parres med indbetalingen', () => {
    const { d, a } = withBank();
    const e = buildEngine(d);
    const r = e.resolved.get('bank-1')!;
    expect(r.lines[0].targetAccountId).toBe(a.cash!.id);
    expect(d.txs.find((t) => t.id === r.pairId)?.amount).toBe(10_000_00);
    expect(directDeposits(d, e.resolved, a)).toHaveLength(0);
  });

  it('en overførsel bogført direkte til papirerne findes og kan rettes', () => {
    const { d, a } = withBank(true);
    const found = directDeposits(d, buildEngine(d).resolved, a);
    expect(found.map((t) => t.id)).toEqual(['bank-1']);
    const fixed = withDepositsToCash(d, a, ['bank-1']);
    expect(buildEngine(fixed).resolved.get('bank-1')?.pairId).toBeTruthy();
  });
});

describe('værdipapir og depot har hver sit navn', () => {
  /** En aktie, der er gjort til et depot – depotet hedder derfor det samme som aktien. */
  const start = () => {
    const d = structuredClone(demoData());
    d.accounts.push({ id: 'novo', name: 'Novo Nordisk', kind: 'valuation', side: 'asset', aliases: ['Novo Nordisk'], depotType: 'ask', depotNo: '77', cashAccountId: '' });
    d.valuations.push({ id: 'v-novo', accountId: 'novo', date: d.periods[0].end, value: 5000_00, adjustments: [] });
    for (const p of d.periods) p.accountIds?.push('novo');
    return d;
  };

  it('lægger aktien i et nyt depot med sit eget navn, uden at tallene ændrer sig', () => {
    const d = start();
    const p = d.periods[0];
    const before = buildEngine(d).statement(p);
    const { data, depotId } = putInDepot(d, 'novo', { name: 'Nordnet' }, p.id);
    const depot = depots(data).find((x) => x.account.id === depotId)!;
    expect([depot.account.name, depot.type, depot.no, depot.members.map((a) => a.name)]).toEqual(['Nordnet', 'ask', '77', ['Novo Nordisk']]);
    expect(depots(data).some((x) => x.account.id === 'novo')).toBe(false);
    const e = buildEngine(data);
    const s = e.statement(p);
    expect([s.assetsClose, s.equityClose, s.result]).toEqual([before.assetsClose, before.equityClose, before.result]);
    const block = balanceBlocks(data, s.rows.filter((r) => r.side === 'asset')).find((b) => b.depot?.account.id === depotId)!;
    expect(block.rows.map((r) => rowName(data, depot, r, p.end))).toEqual(['Novo Nordisk']);
    expect(depotNow(data, e.ledger, depot, p.end)).toMatchObject({ papers: 5000_00, cash: 0 });
    // Kun aktien skal have en værdi – ikke depotet omkring den.
    expect(needsNoValue(data, depot.account)).toBe(true);
    expect(e.statement(p).rows.filter((r) => r.ref === `acc:${depotId}` && r.close)).toEqual([]);
    // Og ud igen.
    const out = takeOutOfDepot(data, 'novo');
    expect(depots(out).find((x) => x.account.id === depotId)!.members).toEqual([]);
    expect(buildEngine(out).statement(p).equityClose).toBe(before.equityClose);
  });

  it('lægger flere aktiver i samme depot, og depotet overtager de likvide midler', () => {
    const d = start();
    const p = d.periods[0];
    d.accounts.push({ id: 'k', name: 'Nordnet konto', kind: 'bank', side: 'asset', aliases: [] });
    d.accounts.find((a) => a.id === 'novo')!.cashAccountId = 'k';
    const one = withDepot(d, { name: 'Nordnet', cash: undefined }, p.id);
    const { data } = putInDepot(one.data, 'novo', { depotId: one.id });
    const both = putInDepot(data, 'acc-jonas', { depotId: one.id }).data;
    const depot = depots(both).find((x) => x.account.id === one.id)!;
    expect([depot.cash?.id, depot.no, depot.members.map((a) => a.id).sort()]).toEqual(['k', '77', ['acc-jonas', 'novo']]);
  });

  it('giver et depot med en beholdning et nyt navn – papirerne har deres egne', () => {
    const d = start();
    d.holdings = [{ id: 'h', symbol: 'NOVO-B.CO', name: 'Novo Nordisk B', accountId: 'novo', changes: [{ id: 'c', date: '2020-01-02', qty: 10 }] }];
    const n = d.accounts.length;
    const { data, depotId } = putInDepot(d, 'novo', { name: 'Nordnet' });
    expect([depotId, data.accounts.length]).toEqual(['novo', n]);
    const depot = depots(data).find((x) => x.account.id === 'novo')!;
    expect(depot.account).toMatchObject({ name: 'Nordnet', aliases: ['Novo Nordisk'] });
    const p = data.periods[0];
    const row = buildEngine(data).statement(p).rows.find((r) => r.ref === 'acc:novo')!;
    expect(rowName(data, depot, row, p.end)).toBe('Novo Nordisk B');
  });
});
