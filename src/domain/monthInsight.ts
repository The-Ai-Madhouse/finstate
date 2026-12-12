/**
 * "Hvorfor gik måneden, som den gik?" – til detaljerne, når man klikker på en måned i indsigterne.
 *
 *  · Indtægter, udgifter og resultat – og en gennemsnitsmåned i resten af perioden at sammenligne med.
 *  · Hvad trak: hovedkategorierne, hvor måneden afveg mest fra det normale (+ = hjalp resultatet, − = trak ned).
 *  · De største udgifter og indtægter, og engangsudgifter (en tekst, der ikke dukker op i periodens andre måneder).
 */
import { ancestors } from './categories';
import type { Ledger } from './ledger';
import { monthlyRows } from './monthly';
import { normalizeText } from './normalize';
import type { Category, Period, Tx } from './types';

export interface CatMove {
  /** Hovedkategoriens id – eller "uncat". */
  id: string;
  label: string;
  /** Kategoriens netto i måneden (+ = penge ind, − = penge ud). */
  month: number;
  /** Samme i en gennemsnitsmåned (resten af perioden). */
  avg: number;
  /** month − avg: + = hjalp resultatet, − = trak det ned. */
  effect: number;
}

export interface TxLine { tx: Tx; amount: number; category: string }

export interface MonthInsight {
  month: string;
  income: number;
  expense: number;
  net: number;
  /** Gennemsnit af periodens ANDRE måneder (undefined, hvis måneden står alene). */
  avg?: { income: number; expense: number; net: number; months: number };
  /** Kategorier, der hjalp (effect > 0) og trak ned (effect < 0) – største først. */
  helped: CatMove[];
  hurt: CatMove[];
  /** Alle kategorier i måneden: udgifter (største først) og indtægter. */
  expenses: CatMove[];
  incomes: CatMove[];
  topExpenses: TxLine[];
  topIncomes: TxLine[];
  /** Udgifter med en tekst, der ikke findes i periodens andre måneder. */
  oneOffs: TxLine[];
}

/** Under dette beløb (100 kr.) nævnes en afvigelse ikke – det er støj. */
const NOISE = 100_00;

export function monthInsight(categories: Category[], ledger: Ledger, txById: Map<string, Tx>, p: Pick<Period, 'start' | 'end'>, month: string, today?: string): MonthInsight | undefined {
  const rows = monthlyRows(categories, ledger, p, today);
  const row = rows.find((r) => r.month === month);
  if (!row) return undefined;
  const others = rows.filter((r) => r.month !== month);
  const n = others.length;
  const avg = n ? {
    income: Math.round(others.reduce((s, r) => s + r.income, 0) / n),
    expense: Math.round(others.reduce((s, r) => s + r.expense, 0) / n),
    net: Math.round(others.reduce((s, r) => s + r.net, 0) / n),
    months: n,
  } : undefined;

  const rootOf = new Map<string, string>();
  const root = (id: string) => rootOf.get(id) ?? rootOf.set(id, ancestors(categories, id)[0]?.id ?? id).get(id)!;
  const name = (id: string) => (id === 'uncat' ? 'Ukategoriseret' : categories.find((c) => c.id === id)?.name ?? id);
  const inMonths = new Set(rows.map((r) => r.month));

  // Netto pr. hovedkategori pr. måned – og pr. transaktion i den valgte måned.
  const byCat = new Map<string, Map<string, number>>();
  const txNet = new Map<string, { amount: number; cat: string }>();
  for (const x of ledger.postings) {
    if (x.date < p.start || x.date > p.end) continue;
    const m = x.date.slice(0, 7);
    if (!inMonths.has(m)) continue;
    const cat = x.ref.startsWith('cat:') ? root(x.ref.slice(4)) : x.ref.startsWith('uncat:') ? 'uncat' : undefined;
    if (!cat) continue;
    const mm = byCat.get(cat) ?? byCat.set(cat, new Map()).get(cat)!;
    mm.set(m, (mm.get(m) ?? 0) + x.amount);
    if (m === month && x.txId) {
      const t = txNet.get(x.txId) ?? { amount: 0, cat };
      t.amount += x.amount;
      txNet.set(x.txId, t);
    }
  }
  const moves: CatMove[] = [...byCat].map(([id, mm]) => {
    const cur = mm.get(month) ?? 0;
    const a = n ? Math.round(others.reduce((s, r) => s + (mm.get(r.month) ?? 0), 0) / n) : cur;
    return { id, label: name(id), month: cur, avg: a, effect: cur - a };
  });
  const significant = moves.filter((c) => Math.abs(c.effect) >= NOISE);

  // Transaktioner i måneden (kun det, der rammer indtægter/udgifter – ikke interne overførsler).
  const lines: TxLine[] = [...txNet].flatMap(([id, v]) => {
    const tx = txById.get(id);
    return tx && v.amount !== 0 ? [{ tx, amount: v.amount, category: name(v.cat) }] : [];
  });
  // Engangsudgifter: teksten findes ikke i periodens andre måneder.
  const seenElsewhere = new Set<string>();
  for (const t of txById.values()) {
    if (t.date < p.start || t.date > p.end || t.date.slice(0, 7) === month) continue;
    seenElsewhere.add(normalizeText(t.text) || t.text);
  }
  const expenses = lines.filter((l) => l.amount < 0).sort((a, b) => a.amount - b.amount);

  return {
    month, income: row.income, expense: row.expense, net: row.net, avg,
    helped: significant.filter((c) => c.effect > 0).sort((a, b) => b.effect - a.effect).slice(0, 4),
    hurt: significant.filter((c) => c.effect < 0).sort((a, b) => a.effect - b.effect).slice(0, 4),
    expenses: moves.filter((c) => c.month < 0).sort((a, b) => a.month - b.month),
    incomes: moves.filter((c) => c.month > 0).sort((a, b) => b.month - a.month),
    topExpenses: expenses.slice(0, 5),
    topIncomes: lines.filter((l) => l.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 3),
    oneOffs: n ? expenses.filter((l) => -l.amount >= 200_00 && !seenElsewhere.has(normalizeText(l.tx.text) || l.tx.text)).slice(0, 5) : [],
  };
}
