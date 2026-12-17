/**
 * SU-lån som gæld på balancen – med den tilskrevne rente regnet ud af Finstate.
 *
 * Udbetalinger af SU-lån og afdrag findes i bankdata og bogføres som flytninger til/fra lånet. Renten tilskrives hver
 * måned (rente af renten): 4 % om året, mens du læser, og diskontoen + højst 1 % efter (fra 1. januar året efter, du er
 * færdig – kan rettes). Restgælden, du selv skriver (fx fra årsopgørelsen for studiegæld pr. 31.12.), er facit: Finstate
 * regner videre fra den. Kilde: su.dk ("Renter på dit SU-lån"). Vejledende – Udbetaling Danmarks opgørelse er facit.
 */
import { addDays, uid } from './util';
import type { Ledger } from './ledger';
import type { AppData, Tx } from './types';

export interface SuLoanSettings {
  accountId: string;
  /** Sidste måned på uddannelsen (YYYY-MM). Uden: du læser stadig. */
  studyEnd?: string;
  /** Hvornår renten skifter til satsen efter uddannelsen (YYYY-MM-DD). Standard: 1. januar året efter studyEnd. */
  switchDate?: string;
  /** Rente efter uddannelsen i procent (diskonto + tillæg). */
  afterRate?: number;
  /** Dit faste lån pr. måned (øre) – så kan SU-betalinger med lån deles op automatisk. */
  monthlyLoan?: number;
  /** Kategorien til SU (indtægt). Uden: findes ud fra navnet (eller oprettes). */
  suCategoryId?: string;
  /** Importerede kontoudtog for studiegæld. */
  statements?: import('./studyDebt').StatementRecord[];
  /** Alle SU-betalinger indeholder lån (så kan beløbene ikke skelnes – brug lånet direkte). */
  alwaysBoth?: boolean;
}

export const STUDY_RATE = 4;
/** Diskontoen (2,10 %) + 1,0 % – gældende fra oktober 2026 (su.dk). */
export const AFTER_RATE_DEFAULT = 3.1;

export const PAYOUT = /\bsu-?l[åa]n\b|\bslutl[åa]n\b|\bsu l[åa]n\b|studiel[åa]n|uddannelsesst.*l[åa]n/i;
export const REPAY = /studieg[æa]ld|\bsu-?g[æa]ld|su-?l[åa]n|udbetaling danmark.*l[åa]n|tilbagebetaling.*su/i;

export const switchDateOf = (s: SuLoanSettings): string | undefined =>
  s.switchDate ?? (s.studyEnd ? `${Number(s.studyEnd.slice(0, 4)) + 1}-01-01` : undefined);

/** Årlig rente (procent) på datoen. */
export function rateOn(s: SuLoanSettings, date: string): number {
  const sw = switchDateOf(s);
  return sw && date >= sw ? s.afterRate ?? AFTER_RATE_DEFAULT : STUDY_RATE;
}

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

const monthEnd = (ym: string) => addDays(`${addMonthYm(ym, 1)}-01`, -1);
const addMonthYm = (ym: string, n: number) => {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + n;
  return `${y + Math.floor(m / 12)}-${String(((m % 12) + 12) % 12 + 1).padStart(2, '0')}`;
};
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export interface LoanPoint { date: string; value: number; interest: number }

/**
 * Gælden måned for måned (negativ = gæld), med renten tilskrevet ved hver måneds udgang. Flytninger til/fra lånet
 * kommer fra regnskabet; dine egne værdier nulstiller beregningen på deres dato. Kun hele måneder til og med i dag.
 */
export function loanPoints(d: AppData, ledger: Ledger, s: SuLoanSettings, today: string): LoanPoint[] {
  const ref = `acc:${s.accountId}`;
  const flows = ledger.postings.filter((p) => p.ref === ref && p.txId).map((p) => ({ date: p.date, amount: p.amount }));
  const anchors = d.valuations.filter((v) => v.accountId === s.accountId && !v.auto).map((v) => ({ date: v.date, value: v.value }));
  const events = [...flows.map((f) => ({ ...f, kind: 'flow' as const })), ...anchors.map((a) => ({ date: a.date, amount: a.value, kind: 'anchor' as const }))]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === 'anchor' ? 1 : -1));
  if (!events.length) return [];
  const out: LoanPoint[] = [];
  // Ingen gæld før første udbetaling (og ingen værdi fra dig før): gælden er 0 ved bogføringsstart.
  if (events[0].kind === 'flow' && d.settings.bookStart < events[0].date) out.push({ date: d.settings.bookStart, value: 0, interest: 0 });
  let bal = 0, accrued = 0, last = events[0].date, i = 0;
  const accrue = (to: string) => {
    // Renten løber dag for dag på gælden (også på tilskrevne renter) – skifter satsen midt i perioden, deles den.
    let from = last;
    while (from < to) {
      const sw = switchDateOf(s);
      const seg = sw && from < sw && sw < to ? sw : to;
      accrued += -bal * (rateOn(s, from) / 100) * (days(from, seg) / 365);
      from = seg;
    }
    last = to;
  };
  let ym = events[0].date.slice(0, 7);
  const lastYm = addDays(today, 1).slice(0, 7) === today.slice(0, 7) ? addMonthYm(today.slice(0, 7), -1) : today.slice(0, 7);
  while (ym <= lastYm) {
    const end = monthEnd(ym);
    for (; i < events.length && events[i].date <= end; i++) {
      const e = events[i];
      accrue(e.date);
      if (e.kind === 'anchor') { bal = e.amount; accrued = 0; } else bal += e.amount;
    }
    accrue(end);
    const interest = Math.round(accrued);
    bal -= interest;   // tilskrevet: gælden vokser
    accrued -= interest;
    out.push({ date: end, value: Math.round(bal), interest });
    ym = addMonthYm(ym, 1);
  }
  // Mellem dine egne værdier (fx restgælden ved hver rentetilskrivning fra kontoudtoget) er de facit – ingen skøn dér.
  if (anchors.length > 1) {
    const first = anchors.reduce((m, x) => (x.date < m ? x.date : m), anchors[0].date);
    const last = anchors.reduce((m, x) => (x.date > m ? x.date : m), anchors[0].date);
    return out.filter((p) => p.date <= first || p.date >= last);
  }
  return out;
}

/** Lægger de beregnede månedsværdier ind på lånet (erstatter tidligere beregnede). Dine egne værdier bliver stående. */
export function withSuLoanValues(d: AppData, ledger: Ledger, s: SuLoanSettings, today: string): { data: AppData; written: number } {
  const manualDates = new Set(d.valuations.filter((v) => v.accountId === s.accountId && !v.auto).map((v) => v.date));
  const old = new Map(d.valuations.filter((v) => v.accountId === s.accountId && v.auto).map((v) => [v.date, v]));
  const add = loanPoints(d, ledger, s, today).filter((p) => !manualDates.has(p.date)).map((p) => {
    const ex = old.get(p.date);
    return { id: ex?.id ?? uid('val'), accountId: s.accountId, date: p.date, value: p.value, adjustments: ex?.adjustments ?? [], note: ex?.note, auto: 'suloan' as const };
  });
  const keep = d.valuations.filter((v) => v.accountId !== s.accountId || !v.auto);
  return { data: { ...d, valuations: [...keep, ...add] }, written: add.length };
}

/** Er de gemte beregnede værdier forældede (nye måneder, udbetalinger eller ændrede indstillinger)? */
export function loanStale(d: AppData, ledger: Ledger, s: SuLoanSettings, today: string): boolean {
  const want = loanPoints(d, ledger, s, today).filter((p) => !d.valuations.some((v) => v.accountId === s.accountId && !v.auto && v.date === p.date));
  const have = d.valuations.filter((v) => v.accountId === s.accountId && v.auto === 'suloan');
  if (want.length !== have.length) return true;
  const m = new Map(have.map((v) => [v.date, v.value]));
  return want.some((p) => m.get(p.date) !== p.value);
}

/** Renter tilskrevet i året (øre, positivt). */
export const interestInYear = (points: LoanPoint[], year: number) => points.filter((p) => p.date.startsWith(String(year))).reduce((a, p) => a + p.interest, 0);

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
    txs: d.txs.map((t) => (t.manual?.targetAccountId === from || t.splits?.some((x) => x.targetAccountId === from)
      ? { ...t, manual: t.manual ? re(t.manual) : t.manual, splits: t.splits?.map(re) } : t)),
    valuations: d.valuations.filter((v) => !(v.accountId === from && v.auto)).map((v) => (v.accountId === from && /kontoudtog/i.test(v.note ?? '') ? { ...v, accountId: to } : v)),
    su: d.su?.loan ? { ...d.su, loan: { ...d.su.loan, accountId: to } } : d.su,
  };
}
