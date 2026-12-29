/**
 * SU-lån som gæld på balancen. Finstate regner ALDRIG renter selv: renten i regnskabet kommer kun fra dine egne tal –
 * restgælden i kontoudtoget for studiegæld (eller som du selv skriver den). Mellem to restgælder er renten forskellen,
 * når udbetalinger og afdrag er trukket fra. Efter den seneste restgæld kendes renten ikke, før du indlæser mere.
 *
 * SU-betalinger, der indeholder både SU og lån, deles op ud fra det lånebeløb, DU har valgt (eller de præcise beløb
 * fra kontoudtoget). Finstate kan foreslå beløbet ud fra dine betalinger, men bruger det aldrig af sig selv.
 */
import type { Ledger } from './ledger';
import type { AppData, Tx } from './types';

export interface SuLoanSettings {
  accountId: string;
  /** Dit faste lån pr. måned (øre) – så kan SU-betalinger med lån deles op automatisk. */
  monthlyLoan?: number;
  /** Posten (gæld), renterne bogføres på – fx "SU renter". Uden: samme post som hovedstolen. */
  interestAccountId?: string;
  /** Kategorien til renterne (fra kontoudtogets rentetilskrivninger). */
  interestCategoryId?: string;
  /** Kategorien til SU (indtægt). Uden: findes ud fra navnet (eller oprettes). */
  suCategoryId?: string;
  /** Dit link til siden, hvor du henter kontoudtoget (fx selvbetjening.studielaan.dk). */
  statementUrl?: string;
  /** Importerede kontoudtog for studiegæld. */
  statements?: import('./studyDebt').StatementRecord[];
  /** Alle SU-betalinger indeholder lån (så kan beløbene ikke skelnes – brug lånet direkte). */
  alwaysBoth?: boolean;
}

export const PAYOUT = /\bsu-?l[åa]n\b|\bslutl[åa]n\b|\bsu l[åa]n\b|studiel[åa]n|uddannelsesst.*l[åa]n/i;
export const REPAY = /studieg[æa]ld|\bsu-?g[æa]ld|su-?l[åa]n|udbetaling danmark.*l[åa]n|tilbagebetaling.*su/i;

/** Bank-transaktioner, der ligner udbetaling af SU-lån eller afdrag – og om de allerede er bogført på lånet. */
export function loanTxs(d: AppData, accountId: string): { tx: Tx; kind: 'payout' | 'repay'; booked: boolean }[] {
  const out: { tx: Tx; kind: 'payout' | 'repay'; booked: boolean }[] = [];
  for (const t of d.txs) {
    if (t.accountId === accountId || t.splits?.length) continue;
    const kind = t.amount > 0 && PAYOUT.test(t.text) ? 'payout' : t.amount < 0 && REPAY.test(t.text) ? 'repay' : undefined;
    if (!kind) continue;
    out.push({ tx: t, kind, booked: t.manual?.type === 'internal' && t.manual.targetAccountId === accountId });
  }
  return out.sort((a, b) => (a.tx.date < b.tx.date ? -1 : 1));
}

/** Bogfør de fundne udbetalinger/afdrag som flytninger til/fra lånet. */
export function withLoanTxsBooked(d: AppData, accountId: string, txIds: string[]): AppData {
  const ids = new Set(txIds);
  return { ...d, txs: d.txs.map((t) => (ids.has(t.id) ? { ...t, manual: { type: 'internal', targetAccountId: accountId } } : t)) };
}

export interface KnownDebt {
  /** Seneste restgæld, du har (fra kontoudtog eller skrevet af dig) – negativ = gæld. */
  last?: { date: string; value: number; note?: string };
  /** Udbetalt (negativ) og afdraget (positiv) siden – kendte beløb fra banken. */
  movedSince: number;
}

/** Det, der vides om gælden: seneste restgæld og flytninger siden. Ingen renter regnes. */
export function knownDebt(d: AppData, ledger: Ledger, accountId: string): KnownDebt {
  const vals = d.valuations.filter((v) => v.accountId === accountId && !v.auto).sort((a, b) => (a.date < b.date ? -1 : 1));
  const last = vals[vals.length - 1];
  const movedSince = ledger.postings.filter((p) => p.ref === `acc:${accountId}` && p.txId && (!last || p.date > last.date)).reduce((a, p) => a + p.amount, 0);
  return { last: last ? { date: last.date, value: last.value, note: last.note } : undefined, movedSince };
}

// ---------------------------------------------------------------------------------------------------------------------
// SU og SU-lån i samme betaling: opdel automatisk

export type SuPayKind = 'su' | 'both' | 'loan';
const SU_TEXT = /\bSU\b|statens uddannelsesst|uddannelses- og forskningsstyrelsen|su-styrelsen|\bsu-?l[åa]n\b|slutl[åa]n/i;

/** Indbetalinger fra SU (med eller uden lån). */
export const suPayments = (d: AppData): Tx[] => d.txs.filter((t) => t.amount > 0 && SU_TEXT.test(t.text)).sort((a, b) => (a.date < b.date ? -1 : 1));

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/**
 * Gæt dit faste lån pr. måned ud fra beløbene: SU-betalinger falder i to grupper (kun SU og SU + lån), og forskellen er
 * lånet. Kræver mindst 2 af hver. undefined = kan ikke ses.
 */
export function guessMonthlyLoan(d: AppData): number | undefined {
  const a = suPayments(d).map((t) => t.amount).sort((x, y) => x - y);
  if (a.length < 4) return undefined;
  let best = 0, at = -1;
  for (let i = 1; i < a.length; i++) if (a[i] - a[i - 1] > best) { best = a[i] - a[i - 1]; at = i; }
  const lo = a.slice(0, at), hi = a.slice(at);
  if (lo.length < 2 || hi.length < 2) return undefined;
  const diff = median(hi) - median(lo);
  // Grupperne skal hver især være tætte (SU varierer lidt med skatten) og forskellen tydelig.
  if (diff < 500_00 || median(lo) - lo[0] > diff / 3 || hi[hi.length - 1] - median(hi) > diff / 3) return undefined;
  return Math.round(diff / 100) * 100;   // hele kroner (lånet er ikke altid et rundt beløb, fx det fulde lån)
}

/** Hvad en SU-betaling indeholder – ud fra dit faste lån (og om alle betalinger har lån). */
export function suPayKind(amount: number, all: number[], loan: number, alwaysBoth = false): SuPayKind {
  const tol = Math.max(loan * 0.05, 50_00);
  if (Math.abs(amount - loan) <= tol) return 'loan';
  if (alwaysBoth) return amount > loan ? 'both' : 'su';
  // Typisk SU alene: betalinger, der ikke ligner lån, og som ikke er "SU + lån" af en anden betaling.
  const others = all.filter((x) => Math.abs(x - loan) > tol);
  const low = others.filter((x) => !others.some((y) => Math.abs(x - loan - y) <= Math.max(y * 0.1, 200_00)));
  const typical = median(low.length ? low : others);
  return Math.abs(amount - loan - typical) < Math.abs(amount - typical) ? 'both' : 'su';
}

export interface SuPayPlan { tx: Tx; kind: SuPayKind; loanPart: number; /** Bogført sådan i forvejen. */ done: boolean; /** Du har selv kategoriseret/opdelt den anderledes. */ own: boolean }

export function suPayPlan(d: AppData, s: SuLoanSettings): SuPayPlan[] {
  const pays = suPayments(d);
  const loan = s.monthlyLoan ?? 0;
  const all = pays.map((t) => t.amount);
  return pays.map((t) => {
    const kind: SuPayKind = loan ? suPayKind(t.amount, all, loan, s.alwaysBoth) : 'su';
    const loanPart = kind === 'loan' ? t.amount : kind === 'both' ? loan : 0;
    const isLoanSplit = (t.splits ?? []).some((x) => x.type === 'internal' && x.targetAccountId === s.accountId);
    // Delt op efter kontoudtoget: præcist – det er facit.
    const stmt = (t.splits ?? []).find((x) => x.type === 'internal' && x.targetAccountId === s.accountId && /kontoudtog/.test(x.note ?? ''));
    if (stmt) return { tx: t, kind: 'both' as SuPayKind, loanPart: stmt.amount, done: true, own: false };
    const done = kind === 'loan' ? t.manual?.type === 'internal' && t.manual.targetAccountId === s.accountId
      : kind === 'both' ? isLoanSplit && (t.splits ?? []).find((x) => x.type === 'internal')!.amount === loanPart
      : !isLoanSplit && !(t.manual?.type === 'internal' && t.manual.targetAccountId === s.accountId);
    return { tx: t, kind, loanPart, done, own: !done && !!(t.manual || t.splits?.length) };
  });
}

/** Opdel SU-betalinger: lånedelen er en flytning fra SU-lånet, resten er SU (indtægt). only = kun disse (ellers alle uden din egen kategorisering). */
export function withSuSplits(d: AppData, s: SuLoanSettings, suCategoryId: string | undefined, only?: Set<string>): { data: AppData; changed: number } {
  if (!s.monthlyLoan && !only) return { data: d, changed: 0 };
  const plan = new Map(suPayPlan(d, s).filter((p) => !p.done && (only ? only.has(p.tx.id) : !p.own)).map((p) => [p.tx.id, p]));
  if (!plan.size) return { data: d, changed: 0 };
  const txs = d.txs.map((t) => {
    const p = plan.get(t.id);
    if (!p) return t;
    if (p.kind === 'loan') return { ...t, splits: undefined, manual: { type: 'internal' as const, targetAccountId: s.accountId } };
    if (p.kind === 'both') return { ...t, manual: undefined, splits: [{ type: 'income' as const, categoryId: suCategoryId, amount: t.amount - p.loanPart, note: 'SU' }, { type: 'internal' as const, targetAccountId: s.accountId, amount: p.loanPart, note: 'SU-lån' }] };
    return { ...t, splits: undefined, manual: { type: 'income' as const, categoryId: suCategoryId } };
  });
  return { data: { ...d, txs }, changed: plan.size };
}

/**
 * Brug en anden post som SU-lånets hovedstol: flytninger til/fra det gamle lån og værdier fra kontoudtog flyttes med,
 * så intet går tabt. Den gamle post bliver stående (du kan slette den, hvis den er tom).
 */
export function withLoanAccountMoved(d: AppData, from: string, to: string): AppData {
  if (from === to) return d;
  const re = <T extends { type: string; targetAccountId?: string }>(c: T): T => (c.type === 'internal' && c.targetAccountId === from ? { ...c, targetAccountId: to } : c);
  return {
    ...d,
    txs: d.txs.map((t) => (t.origin === 'kontoudtog' && t.accountId === from ? { ...t, accountId: to }
      : t.manual?.targetAccountId === from || t.splits?.some((x) => x.targetAccountId === from)
      ? { ...t, manual: t.manual ? re(t.manual) : t.manual, splits: t.splits?.map(re) } : t)),
    valuations: d.valuations.filter((v) => !(v.accountId === from && v.auto)).map((v) => (v.accountId === from && /kontoudtog/i.test(v.note ?? '') ? { ...v, accountId: to } : v)),
    su: d.su?.loan ? { ...d.su, loan: { ...d.su.loan, accountId: to } } : d.su,
  };
}

/**
 * Renter må kun komme fra kontoudtoget: lånets post har ingen kategori for "uforklaret ændring" (så en forskel, Finstate
 * ikke kan forklare, står uden kategori, til du tager stilling). Ældre opsætning (rentekategori på posten) flyttes over.
 */
export function withLoanInterestSetup(d: AppData): AppData {
  const loan = d.su?.loan;
  const acc = loan && d.accounts.find((a) => a.id === loan.accountId);
  if (!loan || !acc) return d;
  const interestCategoryId = loan.interestCategoryId ?? acc.defaultCategoryId;
  if (interestCategoryId === loan.interestCategoryId && !acc.defaultCategoryId) return d;
  return {
    ...d,
    accounts: d.accounts.map((a) => (a.id === acc.id ? { ...a, defaultCategoryId: undefined } : a)),
    su: { ...d.su!, loan: { ...loan, interestCategoryId } },
  };
}

/** Skift rentekategori: også de renter, der allerede er bogført fra kontoudtog. */
export function withLoanInterestCategory(d: AppData, categoryId: string): AppData {
  const loan = d.su?.loan;
  if (!loan) return d;
  return {
    ...d,
    txs: d.txs.map((t) => (t.origin === 'kontoudtog' && t.accountId === loan.accountId ? { ...t, manual: { type: 'expense' as const, categoryId } } : t)),
    valuations: d.valuations.map((v) => (v.accountId === loan.accountId && v.adjustments.some((x) => /kontoudtog/i.test(x.note ?? ''))
      ? { ...v, adjustments: v.adjustments.map((x) => (/kontoudtog/i.test(x.note ?? '') ? { ...x, categoryId } : x)) } : v)),
    su: { ...d.su!, loan: { ...loan, interestCategoryId: categoryId } },
  };
}

/** Posten, renterne bogføres på (en egen renter-post eller hovedstolen). */
export const interestAccountOf = (s: Pick<SuLoanSettings, 'accountId' | 'interestAccountId'>) => s.interestAccountId ?? s.accountId;

/**
 * Bogfør renterne på en anden post (fx "SU renter"): allerede tilføjede rentetilskrivninger flyttes med. Får renterne en
 * egen post, fjernes kontoudtogets samlede restgæld fra hovedstolen (den indeholder renterne – ellers talte de dobbelt);
 * den bruges i stedet til at tjekke, at hovedstol + renter stemmer.
 */
export function withLoanInterestAccount(d: AppData, accountId: string | undefined): AppData {
  const loan = d.su?.loan;
  if (!loan) return d;
  const from = interestAccountOf(loan);
  const to = accountId && accountId !== loan.accountId ? accountId : loan.accountId;
  const separate = to !== loan.accountId;
  const stmtVals = new Set((loan.statements ?? []).flatMap((r) => r.valuationIds ?? []));
  return {
    ...d,
    txs: d.txs.map((t) => (t.origin === 'kontoudtog' && t.accountId === from ? { ...t, accountId: to } : t)),
    valuations: separate ? d.valuations.filter((v) => !stmtVals.has(v.id)) : d.valuations,
    su: { ...d.su!, loan: { ...loan, interestAccountId: separate ? to : undefined, statements: separate ? loan.statements?.map((r) => ({ ...r, valuationIds: [] })) : loan.statements } },
  };
}

/** Tjek mod kontoudtoget: din saldo på hovedstol (+ renter-posten) på udtogets sidste dato mod udtogets restgæld. */
export function statementBalanceCheck(ledger: Ledger, s: Pick<SuLoanSettings, 'accountId' | 'interestAccountId'>, anchors?: { date: string; value: number }[]): { date: string; statement: number; finstate: number; diff: number } | undefined {
  const last = anchors?.[anchors.length - 1];
  if (!last) return undefined;
  const refs = new Set([`acc:${s.accountId}`, `acc:${interestAccountOf(s)}`]);
  const finstate = ledger.postings.reduce((a, p) => (refs.has(p.ref) && p.date <= last.date ? a + p.amount : a), 0);
  return { date: last.date, statement: last.value, finstate, diff: finstate - last.value };
}
