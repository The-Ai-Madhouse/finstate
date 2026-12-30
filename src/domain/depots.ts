/**
 * Et depot er to ting, der hører sammen: værdipapirerne (en værdipost med en beholdning) og de likvide midler (en
 * bankkonto med depotets transaktioner). Penge sættes ind på kontantkontoen, køb flytter dem over i papirerne, og salg
 * og udbytte lander på kontantkontoen igen. Begge poster står hver for sig på balancen – her knyttes de sammen.
 */
import { isValuationAny, suggestCategory, withAccountInPeriods } from './accountTypes';
import { avgCost, textKind, tradeTxs, type BrokerKind } from './brokerTrades';
import { depotCash, type Resolved } from './classify';
import { balancesAt, type BsRow, type Ledger } from './ledger';
import { depotTypeOf, type DepotType } from './paperTax';
import { anchorOffset, priceAt, qtyAt } from './prices';
import type { Account, AppData, Holding, HoldingChange, Tx } from './types';
import { uid } from './util';

export interface Depot {
  /** Værdiposten med papirerne. */
  account: Account;
  /** Aktiver, der ligger i depotet som selvstændige værdipapirer (Account.inDepot). */
  members: Account[];
  /** Kontoen med depotets likvide midler. */
  cash?: Account;
  /** Kontantkontoen er gættet (ikke valgt af dig). */
  cashGuessed: boolean;
  type: DepotType;
  no?: string;
}

const DEPOT_NAME = /depot|aktiesparekonto|værdipapir/i;

/** Er posten et depot? Ikke, hvis den selv ligger i et. Kun værdiposter – en bil eller et lån er det ikke, medmindre du har gjort den til det. */
export function isDepotAccount(d: Pick<AppData, 'holdings'>, a: Account): boolean {
  return isValuationAny(a) && a.side === 'asset' && !a.archived && !a.inDepot
    && (!!a.depotType || !!a.cashAccountId || !!a.depotNo || DEPOT_NAME.test(a.name) || (d.holdings ?? []).some((h) => h.accountId === a.id));
}

/** Depotets kontantkonto: dit valg – ellers gættet ud fra navnet eller den konto, handlerne er betalt fra. */
export function cashOf(d: AppData, a: Account): { cash?: Account; guessed: boolean } {
  const banks = d.accounts.filter((x) => x.kind === 'bank');
  if (a.cashAccountId !== undefined) return { cash: banks.find((x) => x.id === a.cashAccountId), guessed: false };
  const taken = new Set(d.accounts.map((x) => x.cashAccountId).filter(Boolean));
  const free = banks.filter((x) => !taken.has(x.id));
  const named = free.find((x) => a.name === `${x.name} – værdipapirer`);
  if (named) return { cash: named, guessed: true };
  const count = new Map<string, number>();
  for (const t of d.txs) {
    if (!t.trade && t.paper?.kind !== 'buy' && t.paper?.kind !== 'sell') continue;
    if (t.manual?.targetAccountId === a.id || t.splits?.some((s) => s.targetAccountId === a.id)) count.set(t.accountId, (count.get(t.accountId) ?? 0) + 1);
  }
  const best = [...count].sort((x, y) => y[1] - x[1])[0]?.[0];
  return { cash: free.find((x) => x.id === best), guessed: true };
}

export function depotOf(d: AppData, a: Account): Depot {
  const { cash, guessed } = cashOf(d, a);
  return { account: a, members: d.accounts.filter((x) => x.inDepot === a.id && !x.archived), cash, cashGuessed: guessed && !!cash, type: depotTypeOf(a), no: a.depotNo };
}

export const depots = (d: AppData): Depot[] => d.accounts.filter((a) => isDepotAccount(d, a)).map((a) => depotOf(d, a));

/** Posterne med depotets papirer: depotet selv og de aktiver, der ligger i det. */
export const paperAccounts = (depot: Depot): Account[] => [depot.account, ...depot.members];

/** Beholdningerne i depotet – også dem på aktiver, der ligger i det. */
export const holdingsIn = (d: Pick<AppData, 'holdings'>, depot: Depot): Holding[] => {
  const ids = new Set(paperAccounts(depot).map((a) => a.id));
  return (d.holdings ?? []).filter((h) => ids.has(h.accountId));
};

// ------------------------------------------------------------------ værdien

export interface DepotNow {
  papers: number;
  cash: number;
  total: number;
  priceDate?: string;
  /** Papirer uden kurs – de tæller med købsprisen. */
  atCost: string[];
}

/** Hvad depotet er værd på datoen: papirerne (beholdning × kurs, rettet ind efter dine egne værdier) + likvide midler. */
export function depotNow(d: AppData, ledger: Ledger, depot: Depot, date: string): DepotNow {
  const bal = balancesAt(ledger, date);
  const cash = depot.cash ? bal.get(`acc:${depot.cash.id}`) ?? 0 : 0;
  const atCost: string[] = [];
  let priceDate: string | undefined;
  let papers = 0;
  for (const { id } of paperAccounts(depot)) {
    const hs = (d.holdings ?? []).filter((h) => h.accountId === id && h.changes.length);
    // Uden beholdning – eller helt uden kurser – er værdien den, posten står til i regnskabet.
    if (!hs.some((h) => d.prices?.[h.symbol]?.days.length)) {
      papers += bal.get(`acc:${id}`) ?? 0;
      atCost.push(...hs.filter((h) => qtyAt(h, date)).map((h) => paperName(d, h)));
      continue;
    }
    papers += anchorOffset(d, id)(date);
    for (const h of hs) {
      const q = qtyAt(h, date);
      if (!q) continue;
      const p = priceAt(d.prices?.[h.symbol], date);
      if (p) { papers += Math.round(q * p.price); if (!priceDate || p.date > priceDate) priceDate = p.date; }
      else { papers += Math.round(q * (avgCost(h) ?? 0)); atCost.push(paperName(d, h)); }
    }
  }
  return { papers, cash, total: papers + cash, priceDate, atCost };
}

export const paperName = (d: Pick<AppData, 'prices'>, h: Holding) => d.prices?.[h.symbol]?.name ?? h.name ?? h.symbol;

export interface PaperRow {
  key: string;
  name: string;
  qty: number;
  /** Værdien ved seneste kurs – undefined, hvis et af depoterne mangler en kurs. */
  value?: number;
  parts: { depotId: string; qty: number }[];
}

/** Samme papir på tværs af depoter (lagt sammen på ISIN eller symbol) – kun det, du har nu. */
export function papersAcross(d: AppData, date: string): PaperRow[] {
  const out: PaperRow[] = [];
  const isinOf = (h: Holding) => h.isin ?? (d.holdings ?? []).find((x) => x.symbol === h.symbol && x.isin)?.isin;
  for (const h of d.holdings ?? []) {
    const qty = qtyAt(h, date);
    if (!qty) continue;
    const key = isinOf(h) ?? h.symbol;
    const p = priceAt(d.prices?.[h.symbol], date);
    let row = out.find((x) => x.key === key);
    if (!row) out.push((row = { key, name: paperName(d, h), qty: 0, value: 0, parts: [] }));
    row.qty += qty;
    row.value = p && row.value !== undefined ? row.value + Math.round(qty * p.price) : undefined;
    const depotId = d.accounts.find((a) => a.id === h.accountId)?.inDepot ?? h.accountId;
    row.parts.push({ depotId, qty });
  }
  return out.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
}

// ------------------------------------------------------------------ transaktionerne gennem depotet

export interface DepotMove {
  id: string;
  date: string;
  kind: BrokerKind;
  text: string;
  /** Bevægelsen på kontantkontoen (køb negativt). Undefined = handlen har ingen transaktion på kontoen. */
  amount?: number;
  balance?: number;
  tx?: Tx;
  /** Papiret og handlen, når transaktionen er et køb eller salg i beholdningen. */
  holding?: Holding;
  change?: HoldingChange;
}

/** Alt, der er sket i depotet, nyeste først: kontantkontoens transaktioner koblet til papirerne – og handler uden transaktion. */
export function depotMoves(d: AppData, resolved: Map<string, Resolved>, depot: Depot): DepotMove[] {
  const own = holdingsIn(d, depot);
  const trades = paperAccounts(depot).flatMap((a) => tradeTxs(d, resolved, a.id));
  const byTx = new Map(trades.map((t) => [t.tx.id, t]));
  const seen = new Set<string>();
  const out: (DepotMove & { seq: number })[] = [];
  const push = (tx: Tx) => {
    const t = byTx.get(tx.id);
    if (t) seen.add(t.change.id);
    const holding = t?.holding ?? (tx.paper ? own.find((h) => h.isin === tx.paper!.isin) : undefined);
    out.push({
      id: tx.id, date: tx.date, seq: tx.seq, text: tx.text, amount: tx.amount, balance: tx.balance, tx, holding, change: t?.change,
      kind: t ? (t.change.qty > 0 ? 'buy' : 'sell') : tx.paper && tx.paper.kind !== 'other' ? tx.paper.kind : textKind(tx),
    });
  };
  if (depot.cash) for (const tx of d.txs) if (tx.accountId === depot.cash.id) push(tx);
  // Handler betalt fra en anden konto (depotet har ingen – eller en forkert – kontantkonto).
  for (const t of trades) if (!seen.has(t.change.id)) push(t.tx);
  for (const h of own) for (const c of h.changes) {
    if (seen.has(c.id)) continue;
    out.push({ id: c.id, date: c.date, seq: 0, kind: c.qty > 0 ? 'buy' : 'sell', text: paperName(d, h), holding: h, change: c });
  }
  return out.sort((a, b) => (a.date === b.date ? b.seq - a.seq : a.date < b.date ? 1 : -1)).map(({ seq: _s, ...m }) => m);
}

/**
 * Overførsler, der er bogført direkte til papirerne, selvom pengene lander på depotets kontantkonto. De tæller dobbelt:
 * både som indskud i papirerne og som pengene, papirerne bagefter købes for.
 */
export function directDeposits(d: AppData, resolved: Map<string, Resolved>, depot: Depot): Tx[] {
  const cash = depotCash(d).get(depot.account.id);
  if (!cash) return [];
  return d.txs.filter((t) => t.accountId !== cash.cashId && t.date >= cash.from && !t.splits?.length
    && resolved.get(t.id)?.lines.some((l) => l.type === 'internal' && l.targetAccountId === depot.account.id));
}

export function withDepositsToCash(d: AppData, depot: Depot, txIds: string[]): AppData {
  const ids = new Set(txIds);
  const cash = depot.cash;
  if (!cash) return d;
  return { ...d, txs: d.txs.map((t) => (ids.has(t.id) ? { ...t, manual: { type: 'internal' as const, targetAccountId: cash.id } } : t)) };
}

// ------------------------------------------------------------------ opret og ret

export interface NewDepot {
  name: string;
  type?: DepotType;
  no?: string;
  /** En konto, du allerede har · 'new' = opret "<navn> – kontanter" · undefined = ingen likvide midler. */
  cash?: string;
}

/** Opretter et depot (og evt. dets kontantkonto) – med i perioden og alle senere. */
export function withDepot(d: AppData, n: NewDepot, periodId?: string): { data: AppData; id: string; cashId?: string } {
  const id = uid('acc');
  const name = n.name.trim();
  const add: Account[] = [];
  let cashId = n.cash;
  const typeId = d.accounts.find((a) => isDepotAccount(d, a) && a.typeId)?.typeId;
  if (cashId === 'new') {
    cashId = uid('acc');
    add.push(cashAccount(cashId, name, n.no, typeId));
  }
  add.unshift({ id, name, kind: 'valuation', side: 'asset', aliases: [], defaultCategoryId: suggestCategory(d.categories, 'asset'), depotType: n.type ?? 'frit', cashAccountId: cashId ?? '', ...(typeId ? { typeId } : {}), ...(n.no ? { depotNo: n.no } : {}) });
  let data: AppData = { ...d, accounts: [...d.accounts, ...add] };
  for (const a of add) data = withAccountInPeriods(data, a.id, periodId);
  return { data, id, cashId };
}

export const cashAccount = (id: string, depotName: string, no?: string, typeId?: string): Account =>
  ({ id, name: `${depotName} – kontanter`, kind: 'bank', side: 'asset', aliases: no ? [no] : [], ...(typeId ? { typeId } : {}) });

/** Ret et depots oplysninger. En kontantkonto hører kun til ét depot – vælges den her, slippes den af det andet. */
export function patchDepot(d: AppData, id: string, patch: Partial<Pick<Account, 'depotType' | 'depotNo' | 'cashAccountId' | 'name'>>): AppData {
  const old = d.accounts.find((a) => a.id === id)?.cashAccountId;
  // Et papir i depotet, der har husket depotets kontantkonto (se putInDepot), følger med over på den nye.
  const follows = (a: Account) => 'cashAccountId' in patch && a.inDepot === id && !!a.cashAccountId && a.cashAccountId === old;
  return { ...d, accounts: d.accounts.map((a) => (a.id === id ? { ...a, ...patch } : follows(a) ? { ...a, cashAccountId: patch.cashAccountId } : patch.cashAccountId && a.cashAccountId === patch.cashAccountId ? { ...a, cashAccountId: '' } : a)) };
}

/**
 * Læg et aktiv i et depot som værdipapir. Aktivet beholder navn, værdier og overførsler; depotet har sit eget navn.
 * Var aktivet selv gjort til et depot, flytter kontotype, nummer og likvide midler med over på det nye depot.
 * Har det allerede en beholdning, har papirerne deres egne navne – så er et nyt depot bare et nyt navn til posten.
 */
export function putInDepot(d: AppData, id: string, to: { depotId: string } | { name: string }, periodId?: string): { data: AppData; depotId: string } {
  const acc = d.accounts.find((a) => a.id === id);
  if (!acc) return { data: d, depotId: id };
  const was = isDepotAccount(d, acc) ? depotOf(d, acc) : undefined;
  let data = d;
  let depotId: string;
  if ('name' in to) {
    const name = to.name.trim();
    if (!acc.inDepot && (d.holdings ?? []).some((h) => h.accountId === id)) {
      // Det gamle navn huskes, så overførsler med navnet i teksten stadig genkendes.
      const aliases = acc.aliases.includes(acc.name) ? acc.aliases : [...acc.aliases, acc.name];
      return { data: { ...d, accounts: d.accounts.map((a) => (a.id === id ? { ...a, name, aliases, depotType: was?.type ?? 'frit' } : a)) }, depotId: id };
    }
    const r = withDepot(d, { name, type: was?.type, no: was?.no, cash: was?.cash?.id }, periodId);
    depotId = r.id;
    // Depotet står, hvor aktivet stod – og er med i de samme perioder.
    const made = r.data.accounts.find((a) => a.id === depotId)!;
    data = {
      ...r.data,
      accounts: r.data.accounts.filter((a) => a !== made).flatMap((a) => (a.id === id ? [{ ...made, typeId: acc.typeId ?? made.typeId }, a] : [a])),
      periods: r.data.periods.map((p) => (p.accountIds?.includes(id) && !p.accountIds.includes(depotId) ? { ...p, accountIds: [...p.accountIds, depotId] } : p)),
    };
  } else {
    depotId = to.depotId;
    if (depotId === id) return { data: d, depotId };
    const target = d.accounts.find((a) => a.id === depotId);
    // Depotet overtager det, det mangler.
    const patch: Partial<Account> = {};
    if (was?.no && target && !target.depotNo) patch.depotNo = was.no;
    if (was?.cash && target && !cashOf(d, target).cash) patch.cashAccountId = was.cash.id;
    data = { ...d, accounts: d.accounts.map((a) => (a.id === depotId ? { ...a, ...patch } : a)) };
  }
  // cashAccountId bliver stående på aktivet: overførsler med dets navn i teksten skal stadig lande på kontantkontoen.
  const accounts = data.accounts.map((a) => {
    if (a.id === id) { const { depotType: _t, depotNo: _n, ...rest } = a; return { ...rest, inDepot: depotId }; }
    return a.inDepot === id ? { ...a, inDepot: depotId } : a;
  });
  return { data: { ...data, accounts }, depotId };
}

/** Tag aktivet ud af depotet igen – så står det for sig selv. */
export const takeOutOfDepot = (d: AppData, id: string): AppData =>
  ({ ...d, accounts: d.accounts.map((a) => { if (a.id !== id) return a; const { inDepot: _i, cashAccountId: _c, ...rest } = a; return rest; }) });

// ------------------------------------------------------------------ depoterne på balancen

export interface BalanceBlock {
  /** Sat, når rækkerne hører til et depot: navnet er overskriften, og rækkerne er det, der ligger i det. */
  depot?: Depot;
  rows: BsRow[];
}

/** Depotets papirer ligger som aktiver i det, og depotets egen post er tom – så skal der ikke tastes en værdi på den. */
export const needsNoValue = (d: Pick<AppData, 'accounts' | 'holdings' | 'valuations'>, a: Account): boolean =>
  d.accounts.some((x) => x.inDepot === a.id && !x.archived) && !(d.holdings ?? []).some((h) => h.accountId === a.id) && !d.valuations.some((v) => v.accountId === a.id && v.value);

/** Samler balancens rækker (én side) pr. depot: papirerne først og de likvide midler sidst. Andre poster står for sig. */
export function balanceBlocks(d: AppData, rows: BsRow[]): BalanceBlock[] {
  const of = new Map<string, Depot>();
  for (const x of depots(d)) for (const a of [...paperAccounts(x), ...(x.cash ? [x.cash] : [])]) of.set(`acc:${a.id}`, x);
  const out: BalanceBlock[] = [];
  for (const r of rows) {
    const depot = of.get(r.ref);
    const b = depot && out.find((x) => x.depot === depot);
    if (b) b.rows.push(r); else out.push({ depot, rows: [r] });
  }
  for (const b of out) {
    if (!b.depot) continue;
    const { account, members, cash } = b.depot;
    const order = [account, ...members, ...(cash ? [cash] : [])].map((a) => `acc:${a.id}`);
    b.rows.sort((x, y) => order.indexOf(x.ref) - order.indexOf(y.ref));
    // Depotets egen post er tom, når alt ligger som aktiver i det: så er overskriften nok.
    const own = `acc:${account.id}`;
    const empty = (r: BsRow) => r.ref === own && !r.open && !r.close && needsNoValue(d, account);
    if (b.rows.length > 1) b.rows = b.rows.filter((r) => !empty(r));
  }
  return out;
}

/** Hvad en række hedder under depotets navn: papirets navn – depotets eget navn står allerede i overskriften. */
export function rowName(d: AppData, depot: Depot, r: BsRow, date: string): string {
  if (r.ref !== `acc:${depot.account.id}`) return r.label;
  const hs = (d.holdings ?? []).filter((h) => h.accountId === depot.account.id && qtyAt(h, date));
  return hs.length === 1 ? paperName(d, hs[0]) : hs.length || !depot.members.length ? 'Værdipapirer' : 'Øvrige værdipapirer';
}
