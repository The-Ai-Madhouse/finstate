/**
 * Et depot er to ting, der hører sammen: værdipapirerne (en værdipost med en beholdning) og de likvide midler (en
 * bankkonto med depotets transaktioner). Penge sættes ind på kontantkontoen, køb flytter dem over i papirerne, og salg
 * og udbytte lander på kontantkontoen igen. Begge poster står hver for sig på balancen – her knyttes de sammen.
 */
import { isValuationAny, suggestCategory, withAccountInPeriods } from './accountTypes';
import { avgCost, textKind, tradeTxs, type BrokerKind } from './brokerTrades';
import { depotCash, type Resolved } from './classify';
import { balancesAt, type Ledger } from './ledger';
import { depotTypeOf, type DepotType } from './paperTax';
import { anchorOffset, priceAt, qtyAt } from './prices';
import type { Account, AppData, Holding, HoldingChange, Tx } from './types';
import { uid } from './util';

export interface Depot {
  /** Værdiposten med papirerne. */
  account: Account;
  /** Kontoen med depotets likvide midler. */
  cash?: Account;
  /** Kontantkontoen er gættet (ikke valgt af dig). */
  cashGuessed: boolean;
  type: DepotType;
  no?: string;
}

const DEPOT_NAME = /depot|aktiesparekonto|værdipapir/i;

/** Er posten et depot? Kun værdiposter – en bil eller et lån er det ikke, medmindre du har gjort den til det. */
export function isDepotAccount(d: Pick<AppData, 'holdings'>, a: Account): boolean {
  return isValuationAny(a) && a.side === 'asset' && !a.archived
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
  return { account: a, cash, cashGuessed: guessed && !!cash, type: depotTypeOf(a), no: a.depotNo };
}

export const depots = (d: AppData): Depot[] => d.accounts.filter((a) => isDepotAccount(d, a)).map((a) => depotOf(d, a));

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
  const hs = (d.holdings ?? []).filter((h) => h.accountId === depot.account.id && h.changes.length);
  const atCost: string[] = [];
  let priceDate: string | undefined;
  // Uden beholdning – eller helt uden kurser – er værdien den, posten står til i regnskabet.
  let papers = bal.get(`acc:${depot.account.id}`) ?? 0;
  if (hs.some((h) => d.prices?.[h.symbol]?.days.length)) {
    papers = anchorOffset(d, depot.account.id)(date);
    for (const h of hs) {
      const q = qtyAt(h, date);
      if (!q) continue;
      const p = priceAt(d.prices?.[h.symbol], date);
      if (p) { papers += Math.round(q * p.price); if (!priceDate || p.date > priceDate) priceDate = p.date; }
      else { papers += Math.round(q * (avgCost(h) ?? 0)); atCost.push(paperName(d, h)); }
    }
  } else atCost.push(...hs.filter((h) => qtyAt(h, date)).map((h) => paperName(d, h)));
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
    row.parts.push({ depotId: h.accountId, qty });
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
  const own = (d.holdings ?? []).filter((h) => h.accountId === depot.account.id);
  const trades = tradeTxs(d, resolved, depot.account.id);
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
  return { ...d, accounts: d.accounts.map((a) => (a.id === id ? { ...a, ...patch } : patch.cashAccountId && a.cashAccountId === patch.cashAccountId ? { ...a, cashAccountId: '' } : a)) };
}
