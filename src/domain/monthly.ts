/**
 * Periodens økonomi måned for måned – til indsigterne nederst i regnskabet:
 * indtægter, udgifter, resultat, nettoformue og udgifter pr. hovedkategori.
 */
import { ancestors, descendants } from './categories';
import { balancesAt, isBalanceRef, type Ledger } from './ledger';
import { addDays } from './util';
import { elapsedEnd } from './periods';
import type { Category, Period, Tx } from './types';

export interface MonthRow {
  /** "2025-03" */
  month: string;
  income: number;
  expense: number;
  /** income − expense */
  net: number;
  /** Nettoformue (egenkapital) ved månedens udgang. */
  equity: number;
  /** Saldo pr. balancepost (ref → beløb, aktiv +, gæld −) ved månedens udgang – så nettoformuen kan vises for udvalgte poster. */
  balances: Map<string, number>;
  /** Udgifter pr. hovedkategori (id → beløb, positivt = udgift). */
  byCategory: Map<string, number>;
}

/** Månederne i perioden – for et igangværende år kun til og med i dag. */
export function monthsOf(p: Pick<Period, 'start' | 'end'>, today?: string): string[] {
  const end = elapsedEnd(p, today).slice(0, 7);
  const out: string[] = [];
  let [y, m] = p.start.slice(0, 7).split('-').map(Number);
  for (;;) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    if (k > end) break;
    out.push(k);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return addDays(next, -1);
};

export function monthlyRows(categories: Category[], ledger: Ledger, p: Pick<Period, 'start' | 'end'>, today?: string): MonthRow[] {
  const months = monthsOf(p, today);
  const rows = new Map(months.map((m) => [m, { month: m, income: 0, expense: 0, net: 0, equity: 0, balances: new Map<string, number>(), byCategory: new Map<string, number>() } as MonthRow]));
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]));
  const rootOf = new Map<string, string>();
  const root = (id: string) => rootOf.get(id) ?? rootOf.set(id, ancestors(categories, id)[0]?.id ?? id).get(id)!;
  // En "begge veje"-kategori (fx Renter & afkast) står på den side, dens nettobeløb giver – her for hver måned for sig:
  // en måned med negativt afkast er en udgift, ikke en negativ indtægt.
  const bothNet = new Map<string, number>();
  for (const x of ledger.postings) {
    if (x.date < p.start || x.date > p.end || !x.ref.startsWith('cat:')) continue;
    const id = x.ref.slice(4);
    if (kindOf.get(id) !== 'both') continue;
    const k = `${x.date.slice(0, 7)}|${root(id)}`;
    bothNet.set(k, (bothNet.get(k) ?? 0) + x.amount);
  }
  for (const x of ledger.postings) {
    if (x.date < p.start || x.date > p.end) continue;
    const r = rows.get(x.date.slice(0, 7));
    if (!r) continue;
    let catId: string | undefined;
    let kind: Category['kind'] | undefined;
    if (x.ref.startsWith('cat:')) { catId = x.ref.slice(4); kind = kindOf.get(catId) ?? (x.amount >= 0 ? 'income' : 'expense'); }
    else if (x.ref === 'uncat:income') kind = 'income';
    else if (x.ref === 'uncat:expense') kind = 'expense';
    else continue;
    // En refusion trækker fra udgiften (og omvendt).
    const isIncome = kind === 'income' || (kind === 'both' && (bothNet.get(`${x.date.slice(0, 7)}|${root(catId!)}`) ?? 0) >= 0);
    if (isIncome) r.income += x.amount;
    else {
      r.expense -= x.amount;
      const k = catId ? root(catId) : 'uncat';
      r.byCategory.set(k, (r.byCategory.get(k) ?? 0) - x.amount);
    }
  }
  for (const r of rows.values()) {
    r.net = r.income - r.expense;
    const b = balancesAt(ledger, monthEnd(r.month) > p.end ? p.end : monthEnd(r.month));
    let eq = 0;
    for (const [ref, v] of b) if (isBalanceRef(ref)) { eq += v; r.balances.set(ref, v); }
    r.equity = eq;
  }
  return [...rows.values()];
}

/** Nettoformue for udvalgte poster: summen af saldi undtagen de fravalgte refs. */
export function equityExcluding(balances: Map<string, number>, exclude: ReadonlySet<string>): number {
  let s = 0;
  for (const [ref, v] of balances) if (!exclude.has(ref)) s += v;
  return s;
}

/** Saldi pr. balancepost dagen før periodens start (primo). */
export function balancesBefore(ledger: Ledger, p: Pick<Period, 'start'>): Map<string, number> {
  const m = new Map<string, number>();
  for (const [ref, v] of balancesAt(ledger, addDays(p.start, -1))) if (isBalanceRef(ref)) m.set(ref, v);
  return m;
}

/** De største udgiftskategorier i perioden (hovedkategorier), så resten samles i "Andet". */
export function topExpenseCategories(rows: MonthRow[], n = 5): string[] {
  const tot = new Map<string, number>();
  for (const r of rows) for (const [k, v] of r.byCategory) tot.set(k, (tot.get(k) ?? 0) + v);
  return [...tot].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
}

/** Største enkeltudgift i perioden (bankens beløb). */
export function biggestExpense(txs: Tx[], p: Pick<Period, 'start' | 'end'>, isExpense: (t: Tx) => boolean): Tx | undefined {
  let best: Tx | undefined;
  for (const t of txs) if (t.date >= p.start && t.date <= p.end && t.amount < 0 && isExpense(t) && (!best || t.amount < best.amount)) best = t;
  return best;
}

// ------------------------------------------------------------------ følg kategorier måned for måned

export interface TrendSeries {
  /** Kategoriens id – eller "<id>:own" for det, der står direkte på en overkategori (uden underkategori), når den er delt op. */
  id: string;
  label: string;
  /** Pr. måned: + = penge ind (indtægt/refusion), − = penge ud (udgift). */
  values: number[];
  total: number;
}

/**
 * Valgte kategorier måned for måned – med underkategorier lagt sammen, eller (split) én serie pr. underkategori
 * (hver med sine egne underkategorier lagt sammen) plus det, der står direkte på overkategorien.
 */
export function categoryTrend(categories: Category[], ledger: Ledger, p: Pick<Period, 'start' | 'end'>, ids: string[], split: boolean, today?: string): { months: string[]; series: TrendSeries[] } {
  const months = monthsOf(p, today);
  const idx = new Map(months.map((m, i) => [m, i]));
  // ancestors() giver kæden fra hovedkategorien og ned til og med kategorien selv: "Bolig › El & varme".
  const path = (id: string) => ancestors(categories, id).map((c) => c.name).join(' › ') || id;
  // Hvilke kategori-id'er tæller med i hver serie.
  const groups: { id: string; label: string; cats: Set<string> }[] = [];
  for (const id of ids) {
    const kids = categories.filter((c) => c.parentId === id);
    if (!split || !kids.length) { groups.push({ id, label: path(id), cats: new Set(descendants(categories, id)) }); continue; }
    groups.push({ id: `${id}:own`, label: `${path(id)} (uden underkategori)`, cats: new Set([id]) });
    for (const k of kids) groups.push({ id: k.id, label: path(k.id), cats: new Set(descendants(categories, k.id)) });
  }
  const series = groups.map((g) => ({ id: g.id, label: g.label, values: months.map(() => 0), total: 0 }));
  for (const x of ledger.postings) {
    if (x.date < p.start || x.date > p.end || !x.ref.startsWith('cat:')) continue;
    const i = idx.get(x.date.slice(0, 7));
    if (i === undefined) continue;
    const c = x.ref.slice(4);
    groups.forEach((g, j) => { if (g.cats.has(c)) { series[j].values[i] += x.amount; series[j].total += x.amount; } });
  }
  // Delt op: underkategorier (og "direkte") uden bevægelser i perioden vises ikke. En valgt kategori vises altid.
  return { months, series: series.filter((s) => ids.includes(s.id) || s.values.some((v) => v !== 0)) };
}

/**
 * Hovedbogen uden de fravalgte posters gevinst/tab (fx et depots afkast eller en bils værditab) – til månedsoversigterne.
 * Kun resultatsiden fjernes: posternes saldi og dine overførsler til dem røres ikke (en overførsel er aldrig en udgift).
 */
export function withoutValuationResults(ledger: Ledger, valuations: { id: string; accountId: string }[], accountIds: ReadonlySet<string>): Ledger {
  if (!accountIds.size) return ledger;
  const drop = new Set(valuations.filter((v) => accountIds.has(v.accountId)).map((v) => v.id));
  return { ...ledger, postings: ledger.postings.filter((x) => !(x.valuationId && drop.has(x.valuationId) && !isBalanceRef(x.ref) && x.ref !== 'opening')) };
}

/** Hvad hver værdipost har givet i resultatet i perioden (gevinst +, tab −) – kun poster med noget. */
export function valuationResults(ledger: Ledger, valuations: { id: string; accountId: string }[], p: Pick<Period, 'start' | 'end'>): Map<string, number> {
  const acc = new Map(valuations.map((v) => [v.id, v.accountId]));
  const out = new Map<string, number>();
  for (const x of ledger.postings) {
    if (!x.valuationId || x.date < p.start || x.date > p.end || isBalanceRef(x.ref) || x.ref === 'opening') continue;
    const a = acc.get(x.valuationId);
    if (a) out.set(a, (out.get(a) ?? 0) + x.amount);
  }
  for (const [k, v] of out) if (!v) out.delete(k);
  return out;
}
