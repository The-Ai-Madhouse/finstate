/**
 * Import af en depot-eksport (fx Nordnet), hvor rækkerne kan tilhøre flere depoter. Filen deles op efter depotnummeret,
 * og hvert depot får sine egne transaktioner (på kontantkontoen) og sine egne køb og salg (i beholdningen).
 */
import { suggestCategory, withAccountInPeriods } from './accountTypes';
import { brokerKind, brokerRows, textKind, newTrades, parseBrokerTrades, withBrokerTrades, type BrokerKind, type BrokerTrade } from './brokerTrades';
import { buildTxs, type ParsedSheet } from './csv';
import { cashAccount, cashOf, depots, isDepotAccount, withDepot } from './depots';
import type { DepotType } from './paperTax';
import { withDepotValues } from './prices';
import type { Account, AppData, Classification, ColumnMapping, ImportRecord, Split, Tx } from './types';
import { uid } from './util';

export interface DepotGroup {
  /** Depotnummeret i filen – '' hvis filen ikke har et. */
  no: string;
  sheet: ParsedSheet;
  trades: BrokerTrade[];
  skipped: { type: string; count: number }[];
  /** Antal forskellige papirer med køb eller salg. */
  papers: number;
}

/** Deler filen op pr. depot (i filens rækkefølge). */
export function splitByDepot(sheet: ParsedSheet, m: Partial<ColumnMapping>): DepotGroup[] {
  const rows = new Map<string, string[][]>();
  for (const r of sheet.rows) {
    const no = m.accountName === undefined ? '' : (r[m.accountName] ?? '').trim();
    const same = rows.get(no);
    if (same) same.push(r); else rows.set(no, [r]);
  }
  return [...rows].map(([no, rs]) => {
    const part = { ...sheet, rows: rs };
    const { trades, skipped } = parseBrokerTrades(part);
    return { no, sheet: part, trades, skipped, papers: new Set(trades.map((t) => t.isin)).size };
  });
}

/** Hvor et depot i filen skal hen: et depot, du har · en konto uden depot endnu · et nyt depot. */
export type DepotTarget =
  | { to: 'depot'; id: string }
  | { to: 'cash'; id: string }
  | { to: 'new'; name: string; type: DepotType };

const same = (a: string | undefined, b: string) => (a ?? '').trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Genkend depotet på nummeret. Kendes nummeret ikke, foreslås et nyt depot – men har du allerede depoter uden nummer,
 * skal du selv vælge (undefined), så det samme depot ikke oprettes to gange.
 */
export function suggestTarget(d: AppData, no: string): DepotTarget | undefined {
  const all = depots(d);
  if (no) {
    const known = all.find((x) => same(x.no, no)) ?? all.find((x) => x.cash && !x.no && [x.cash.name, ...x.cash.aliases].some((n) => same(n, no)));
    if (known) return { to: 'depot', id: known.account.id };
    const cash = d.accounts.find((a) => a.kind === 'bank' && !a.archived && !all.some((x) => x.cash?.id === a.id) && [a.name, ...a.aliases].some((n) => same(n, no)));
    if (cash) return { to: 'cash', id: cash.id };
  }
  if (all.some((x) => !x.no)) return undefined;
  return { to: 'new', name: no ? `Depot ${no}` : 'Depot', type: 'frit' };
}

const PLAN = 'plan:cash';
const dupKey = (t: Tx) => `${t.date}|${t.amount}|${t.text}|${t.balance}`;

export interface DepotPreview {
  /** Alle transaktioner i perioden – og dem, der er nye. */
  txs: Tx[];
  fresh: Tx[];
  errors: { row: number; reason: string }[];
  outside: number;
  /** Alle handler i filen er med (også uden for perioden), så beholdningen bliver rigtig. */
  newTrades: BrokerTrade[];
  /** Fandtes i forvejen, men mangler papir eller kurtage – det tilføjes. */
  fills: number;
  /** Ligger allerede på en anden konto (fx fordi filen før blev importeret samlet) – de flyttes hertil med dine valg. */
  moved: Map<string, Tx>;
  kinds: Map<string, BrokerKind>;
}

/** Kontantkontoen, et valg peger på (undefined = oprettes ved import). */
export function targetCash(d: AppData, t: DepotTarget | undefined): Account | undefined {
  if (!t || t.to === 'new') return undefined;
  const a = d.accounts.find((x) => x.id === t.id);
  return !a ? undefined : t.to === 'cash' ? a : cashOf(d, a).cash;
}

export function previewDepot(d: AppData, g: DepotGroup, m: ColumnMapping, target: DepotTarget | undefined, range: { from?: string; to?: string } = {}): DepotPreview {
  const cash = targetCash(d, target);
  const secId = target?.to === 'depot' ? target.id : undefined;
  const info = brokerRows(g.sheet);
  const refs = new Map(g.trades.map((t) => [t.row, t.ref]));
  // Transaktionstypen i de rækker, der blev til transaktioner – i filens rækkefølge.
  const types: string[] = [];
  const built = buildTxs(g.sheet, m, cash?.id ?? PLAN, (row) => {
    const r = info[row];
    types.push(r.type);
    const kind = brokerKind(r.type);
    const ref = refs.get(row);
    return r.isin ? { paper: { isin: r.isin, name: r.name!, kind: kind === 'buy' || kind === 'sell' || kind === 'dividend' ? kind : 'other', ...(ref ? { ref } : {}) } } : undefined;
  });
  if (built.reversed) types.reverse();
  const kinds = new Map(built.txs.map((t, i) => [t.id, types[i] ? brokerKind(types[i], t.amount) : textKind(t)]));
  const txs = built.txs.filter((t) => (!range.from || t.date >= range.from) && (!range.to || t.date <= range.to));
  const existing = new Map(d.txs.map((t) => [t.id, t]));
  const fresh = txs.filter((t) => !existing.has(t.id));
  // Samme dato, beløb, tekst og saldo på en anden konto er den samme række.
  const elsewhere = new Map(d.txs.filter((t) => t.balance !== undefined && t.accountId !== cash?.id).map((t) => [dupKey(t), t]));
  const moved = new Map<string, Tx>();
  for (const t of fresh) {
    const old = t.balance !== undefined ? elsewhere.get(dupKey(t)) : undefined;
    if (old) { moved.set(t.id, old); elsewhere.delete(dupKey(t)); }
  }
  return {
    txs, fresh, errors: built.errors, outside: built.txs.length - txs.length,
    newTrades: secId ? newTrades(d, secId, g.trades) : g.trades,
    fills: txs.filter((t) => { const e = existing.get(t.id); return !!e && ((!!t.paper && !e.paper) || (!!t.trade && !e.trade) || (!!t.note && !e.note)); }).length,
    moved, kinds,
  };
}

/** Udbytte bogføres på kategorien for udbytte – ellers den, afkast bruger. */
const dividendCategory = (d: AppData) =>
  d.categories.find((c) => c.kind !== 'expense' && /udbytte/i.test(c.name))?.id ?? suggestCategory(d.categories, 'asset');

/** Fjerner handler fra depotets beholdning (på nøglen). Papirer uden handler tilbage forsvinder, og estimaterne regnes om. */
export function withoutTrades(d: AppData, refs: Set<string>, depotId?: string, today = new Date().toISOString().slice(0, 10)): AppData {
  const touched = new Set<string>();
  const holdings = (d.holdings ?? []).flatMap((h) => {
    if (depotId && h.accountId !== depotId) return [h];
    const changes = h.changes.filter((c) => !c.ref || !refs.has(c.ref));
    if (changes.length === h.changes.length) return [h];
    touched.add(h.accountId);
    return changes.length ? [{ ...h, changes }] : [];
  });
  if (!touched.size) return d;
  let out: AppData = { ...d, holdings };
  for (const id of touched) if (d.valuations.some((v) => v.accountId === id && v.auto)) out = withDepotValues(out, id, today).data;
  return out;
}

export interface BrokerPlan {
  group: DepotGroup;
  target: DepotTarget;
}

export interface BrokerResult {
  data: AppData;
  /** De depoter, der fik handler. */
  depotIds: string[];
  done: { name: string; fresh: number; trades: number; moved: number }[];
}

/**
 * Importerer filen: opretter de depoter, der mangler, lægger transaktionerne på hvert depots kontantkonto og køb/salg i
 * dets beholdning. Køb og salg bliver flytninger mellem kontanter og papirer, og udbytte en indtægt. Ind- og udbetalinger
 * parres med din bankkonto som andre overførsler. Det, du selv har afgjort, røres ikke.
 */
export function importBroker(d: AppData, plans: BrokerPlan[], m: ColumnMapping, opts: { fileName: string; from?: string; to?: string; periodId?: string; now?: string; signature?: string }): BrokerResult {
  const now = opts.now ?? new Date().toISOString();
  let out = d;
  const depotIds: string[] = [];
  const done: BrokerResult['done'] = [];
  for (const { group: g, target } of plans) {
    // 1. Depotet og dets kontantkonto.
    let secId: string | undefined, cashId: string;
    if (target.to === 'new') {
      const r = withDepot(out, { name: target.name, type: target.type, no: g.no || undefined, cash: 'new' }, opts.periodId);
      out = r.data; secId = r.id; cashId = r.cashId!;
    } else if (target.to === 'cash') {
      cashId = target.id;
      if (g.trades.length) {
        const cash = out.accounts.find((a) => a.id === cashId)!;
        const r = withDepot(out, { name: `${cash.name} – værdipapirer`, no: g.no || undefined, cash: cashId }, opts.periodId);
        out = r.data; secId = r.id;
      }
    } else {
      secId = target.id;
      const acc = out.accounts.find((a) => a.id === secId)!;
      const cash = cashOf(out, acc).cash;
      cashId = cash?.id ?? uid('acc');
      if (!cash) out = withAccountInPeriods({ ...out, accounts: [...out.accounts, cashAccount(cashId, acc.name, g.no, acc.typeId)] }, cashId, opts.periodId);
      out = { ...out, accounts: out.accounts.map((a) => (a.id === secId ? { ...a, cashAccountId: cashId, depotNo: a.depotNo ?? (g.no || undefined) } : a)) };
    }
    // Nummeret huskes også på kontoen, så den genkendes i overførselstekster.
    if (g.no) out = { ...out, accounts: out.accounts.map((a) => (a.id === cashId && !a.aliases.some((x) => same(x, g.no)) ? { ...a, aliases: [...a.aliases, g.no] } : a)) };

    // 2. Transaktionerne.
    const pv = previewDepot(out, g, m, secId ? { to: 'depot', id: secId } : { to: 'cash', id: cashId }, opts);
    const byId = new Map(pv.txs.map((t) => [t.id, t]));
    const isDepot = new Set(out.accounts.filter((a) => a.inDepot || isDepotAccount(out, a)).map((a) => a.id));
    const cls = (t: Tx): Classification | undefined => {
      const k = pv.kinds.get(t.id);
      if ((k === 'buy' || k === 'sell') && secId) return { type: 'internal', targetAccountId: secId };
      if (k === 'dividend' && t.amount > 0) return { type: 'income', categoryId: dividendCategory(out) };
      return undefined;
    };
    if (pv.moved.size) out = moveTxs(out, new Map([...pv.moved].map(([id, old]) => [old.id, id])), cashId);
    // Flyttede handler pegede på det gamle depot – de hører til dette.
    const retarget = <T extends Classification>(c: T): T => (secId && c.type === 'internal' && c.targetAccountId && isDepot.has(c.targetAccountId) && c.targetAccountId !== secId ? { ...c, targetAccountId: secId } : c);
    const txs = out.txs.map((t) => {
      const f = byId.get(t.id);
      if (!f) return t;
      const n: Tx = { ...t, ...(f.paper ? { paper: f.paper } : {}), ...(f.trade && !t.trade ? { trade: f.trade } : {}), ...(f.note && !t.note ? { note: f.note } : {}) };
      if (pv.moved.has(t.id)) {
        if (n.manual) n.manual = retarget(n.manual);
        if (n.splits) n.splits = n.splits.map((s): Split => retarget(s));
      }
      const c = !n.manual && !n.splits?.length ? cls(n) : undefined;
      return c ? { ...n, manual: c } : n;
    });
    const added = pv.fresh.filter((t) => !pv.moved.has(t.id)).map((t) => { const c = cls(t); return c ? { ...t, manual: c } : t; });
    out = { ...out, txs: [...txs, ...added] };

    // 3. Køb og salg i beholdningen – og væk fra et andet depot, hvis de lå der.
    let trades = 0;
    if (secId && g.trades.length) {
      const refs = new Set(g.trades.map((t) => t.ref));
      for (const id of new Set((out.holdings ?? []).filter((h) => h.accountId !== secId && h.changes.some((c) => c.ref && refs.has(c.ref))).map((h) => h.accountId))) out = withoutTrades(out, refs, id);
      const r = withBrokerTrades(out, secId, g.trades);
      out = r.data; trades = r.added;
      depotIds.push(secId);
    }
    const rec: ImportRecord = {
      id: uid('imp'), fileName: opts.fileName, accountId: cashId, importedAt: now, txIds: pv.txs.map((t) => t.id), from: opts.from, to: opts.to,
      ...(secId && g.trades.length ? { depotId: secId, tradeRefs: g.trades.map((t) => t.ref) } : {}),
    };
    out = { ...out, imports: [...(out.imports ?? []), rec] };
    done.push({ name: out.accounts.find((a) => a.id === (secId ?? cashId))!.name, fresh: pv.fresh.length - pv.moved.size, trades, moved: pv.moved.size });
  }
  if (opts.signature) out = { ...out, importProfiles: { ...out.importProfiles, [opts.signature]: m } };
  return { data: out, depotIds, done };
}

/** Flyt transaktioner til en anden konto (gammelt id → nyt id), så dine valg, parringer og afstemninger følger med. */
function moveTxs(d: AppData, ids: Map<string, string>, accountId: string): AppData {
  const key = (k: string) => (k.startsWith('tx:') && ids.has(k.slice(3)) ? `tx:${ids.get(k.slice(3))}` : k);
  return {
    ...d,
    txs: d.txs.map((t) => {
      const id = ids.get(t.id);
      const pairWith = t.pairWith && ids.get(t.pairWith);
      return id || pairWith ? { ...t, ...(id ? { id, accountId } : {}), ...(pairWith ? { pairWith } : {}) } : t;
    }),
    matches: (d.matches ?? []).map((x) => ({ ...x, keys: x.keys.map(key) })),
    periods: d.periods.map((p) => (p.settleCarry ? { ...p, settleCarry: p.settleCarry.map(key) } : p)),
    imports: (d.imports ?? []).map((r) => ({ ...r, txIds: r.txIds.filter((x) => !ids.has(x)) })).filter((r) => r.txIds.length || r.tradeRefs?.length),
  };
}
