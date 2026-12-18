/**
 * SU og fribeløb: hvor meget må du tjene ved siden af SU, hvor meget har du tjent, og hvor ender du?
 *
 * Fribeløbet er et årsbeløb (jan–dec) sammensat af 12 månedsfribeløb – før skat, men efter AM-bidrag. Tjener du mere,
 * skal du betale SU tilbage efter året. Kilde: su.dk ("Satser for månedsfribeløb", "Om årsfribeløb", "Du har tjent for meget").
 * Alt her er vejledende: SU's indkomstkontrol bygger på Skats tal.
 */
import { addDays } from './util';
import type { AppData, Category } from './types';
import type { Ledger } from './ledger';

export type SuLevel = 'videregaaende' | 'ungdom';
/** su: måned med SU · fravalgt: indskrevet, men SU fravalgt (eller orlov/lønnet praktik) · ingen: ingen ret til SU. */
export type SuMonth = 'su' | 'fravalgt' | 'ingen';
/** am: AM-pligtig (løn, freelance – tæller efter AM-bidrag, dvs. × 0,92) · plain: tæller fuldt (fx renter) · off: tæller ikke. */
export type SuIncomeKind = 'am' | 'plain' | 'off';

export interface SuSettings {
  level: SuLevel;
  children: number;
  /** År → 12 måneder. */
  years: Record<string, SuMonth[]>;
  /** SU-lån som gæld på balancen (med beregnet rente). */
  loan?: import('./suLoan').SuLoanSettings;
  /** Dine egne satser for et år, Finstate ikke kender (år → satser). */
  rates?: Record<string, SuRates>;
  /** Hovedkategori → hvordan den tæller. Mangler en kategori, gættes ud fra navnet (se guessKind). */
  cats?: Record<string, SuIncomeKind>;
}

export interface SuRates { laveste: number; lavesteUngdom: number; mellemste: number; hoejeste: number; barn: number }

/** Månedsfribeløb (kr., før skat, efter AM-bidrag) og tillæg pr. barn under 18 (årligt). */
export const SU_RATES: Record<number, SuRates> = {
  2026: { laveste: 20_749, lavesteUngdom: 15_297, mellemste: 23_598, hoejeste: 45_420, barn: 34_129 },
  2027: { laveste: 21_351, lavesteUngdom: 16_926, mellemste: 24_282, hoejeste: 46_737, barn: 35_119 },
};

/** Satserne for året – ukendte år bruger nærmeste kendte (og siges at være et skøn). */
export function ratesFor(year: number, s?: Pick<SuSettings, 'rates'>): { rates: SuRates; exact: boolean; own?: boolean; year: number } {
  const own = s?.rates?.[String(year)];
  if (own) return { rates: own, exact: true, own: true, year };
  if (SU_RATES[year]) return { rates: SU_RATES[year], exact: true, year };
  const known = Object.keys(SU_RATES).map(Number).sort((a, b) => a - b);
  const near = year < known[0] ? known[0] : known[known.length - 1];
  return { rates: SU_RATES[near], exact: false, year: near };
}

export const defaultMonths = (): SuMonth[] => Array(12).fill('su');

/** Årsfribeløb i øre. */
export function yearFribeloeb(year: number, months: SuMonth[], level: SuLevel, children: number, s?: Pick<SuSettings, 'rates'>): number {
  const { rates } = ratesFor(year, s);
  const low = level === 'ungdom' ? rates.lavesteUngdom : rates.laveste;
  const kr = months.reduce((s, m) => s + (m === 'su' ? low : m === 'fravalgt' ? rates.mellemste : rates.hoejeste), 0) + children * rates.barn;
  return kr * 100;
}

/** Hvordan en hovedkategori tæller, gættet ud fra navnet. SU selv og gaver tæller ikke. */
export function guessKind(c: Pick<Category, 'name' | 'kind'>): SuIncomeKind {
  const n = c.name.toLowerCase();
  if (c.kind === 'expense') return 'off';
  if (/\bsu\b|stipendi|gave|arv|refusion|tilbagebetal|skat/.test(n)) return 'off';
  if (/løn|freelance|honorar|feriepenge|bonus|b-indkomst|selvstændig|faktura/.test(n)) return 'am';
  if (/rente|udbytte/.test(n)) return 'plain';
  return 'off';
}

export function kindOf(d: Pick<AppData, 'categories'>, s: Pick<SuSettings, 'cats'>, catId: string): SuIncomeKind {
  const c = d.categories.find((x) => x.id === catId);
  return s.cats?.[catId] ?? (c ? guessKind(c) : 'off');
}

const rootOf = (cats: Category[], id: string) => {
  let c = cats.find((x) => x.id === id);
  while (c?.parentId) c = cats.find((x) => x.id === c!.parentId);
  return c?.id ?? id;
};

export interface SuMonthIncome { month: number; total: number; byCat: Record<string, number> }

/**
 * Indkomst, der tæller med i fribeløbet, pr. måned (øre, efter AM-bidrag). Kun rigtige pengebevægelser (transaktioner) –
 * ikke fx et depots kursestimat. AM-pligtig indkomst (løn, freelance) tæller med 92 %.
 */
export function suIncome(d: AppData, ledger: Ledger, s: SuSettings, year: number): SuMonthIncome[] {
  const out: SuMonthIncome[] = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, total: 0, byCat: {} }));
  const kinds = new Map<string, SuIncomeKind>();
  for (const x of ledger.postings) {
    if (!x.txId || !x.ref.startsWith('cat:') || x.date.slice(0, 4) !== String(year)) continue;
    const root = rootOf(d.categories, x.ref.slice(4));
    let k = kinds.get(root);
    if (!k) { k = kindOf(d, s, root); kinds.set(root, k); }
    if (k === 'off') continue;
    const v = Math.round(x.amount * (k === 'am' ? 0.92 : 1));
    const m = out[Number(x.date.slice(5, 7)) - 1];
    m.total += v;
    m.byCat[root] = (m.byCat[root] ?? 0) + v;
  }
  return out;
}

/** Hovedkategorier med indtægt i året (til indstillingerne) – sorteret efter beløb. */
export function incomeCategories(d: AppData, ledger: Ledger, year: number): { id: string; name: string; amount: number }[] {
  const m = new Map<string, number>();
  for (const x of ledger.postings) {
    if (!x.txId || !x.ref.startsWith('cat:') || x.date.slice(0, 4) !== String(year) || x.amount <= 0) continue;
    const root = rootOf(d.categories, x.ref.slice(4));
    m.set(root, (m.get(root) ?? 0) + x.amount);
  }
  return [...m].map(([id, amount]) => ({ id, name: d.categories.find((c) => c.id === id)?.name ?? id, amount })).sort((a, b) => b.amount - a.amount);
}

/** Måneder, hvor der er kommet SU ind på en bankkonto (ud fra teksten) – til at foreslå SU-månederne. */
export function suPaymentMonths(d: AppData, year: number): { months: boolean[]; perMonth: number; total: number } {
  const months = Array(12).fill(false) as boolean[];
  const amounts: number[] = [];
  for (const t of d.txs) {
    if (t.amount <= 0 || t.date.slice(0, 4) !== String(year)) continue;
    if (!/\bSU\b|statens uddannelsesst|uddannelses- og forskningsstyrelsen|su-styrelsen/i.test(t.text)) continue;
    // Lånedelen af en betaling med både SU og lån er ikke SU.
    const loanPart = (t.splits ?? []).filter((x) => x.type === 'internal').reduce((a, x) => a + x.amount, 0);
    if (t.manual?.type === 'internal' || t.amount - loanPart <= 0) continue;
    months[Number(t.date.slice(5, 7)) - 1] = true;
    amounts.push(t.amount - loanPart);
  }
  const perMonth = amounts.length ? Math.round(amounts.reduce((a, b) => a + b, 0) / months.filter(Boolean).length) : 0;
  return { months, perMonth, total: amounts.reduce((a, b) => a + b, 0) };
}

export interface SuStatus {
  year: number;
  fribeloeb: number;
  earned: number;
  /** Måneder med data (til og med sidste hele måned / i dag). */
  monthsDone: number;
  projected: number;
  /** Over (+) eller under (−) fribeløbet ved årets slut ifølge prognosen. */
  margin: number;
  /** Skøn over tilbagebetaling (øre), før evt. 7 % tillæg – højst den SU, du har fået (hvis den kendes). */
  repay: number;
  /** SU modtaget i året ifølge dine bankdata (0 = ikke fundet). */
  suReceived: number;
  /** Året er i gang (prognose), eller slut (facit). */
  running: boolean;
  /** Hvor mange fravalgte SU-måneder der skal til for at holde sig under (0 = ingen behov; undefined = kan ikke nås). */
  fravalgNeeded?: number;
  /** Hvor meget én fravalgt måned hæver fribeløbet (øre). */
  perFravalg: number;
  exactRates: boolean;
}

/**
 * Hvor står du, og hvor ender du? Prognosen: tjent indtil nu + gennemsnittet af de seneste (højst 3) hele måneder
 * × de resterende måneder (+ en evt. ekstra indtægt, du planlægger).
 */
export function suStatus(d: AppData, ledger: Ledger, s: SuSettings, year: number, today: string, extra = 0): SuStatus {
  const months = s.years[String(year)] ?? defaultMonths();
  const fribeloeb = yearFribeloeb(year, months, s.level, s.children, s);
  const inc = suIncome(d, ledger, s, year);
  const ty = Number(today.slice(0, 4));
  // Måneder, der er gået: hele året for et tidligere år; ellers til og med den indeværende måned.
  const monthsDone = year < ty ? 12 : year > ty ? 0 : Number(today.slice(5, 7));
  const earned = inc.slice(0, monthsDone).reduce((a, m) => a + m.total, 0);
  // Indeværende måned er ikke slut: brug de seneste hele måneder til tempoet.
  const full = year === ty ? Math.max(0, monthsDone - 1) : monthsDone;
  const recent = inc.slice(Math.max(0, full - 3), full);
  const pace = recent.length ? recent.reduce((a, m) => a + m.total, 0) / recent.length : 0;
  const left = 12 - monthsDone;
  // Indeværende måned: det, der mangler op til tempoet, regnes med.
  const cur = year === ty ? Math.max(0, pace - inc[monthsDone - 1].total) : 0;
  const projected = Math.round(earned + cur + pace * left + extra);
  const margin = projected - fribeloeb;
  const { rates, exact } = ratesFor(year, s);
  const low = (s.level === 'ungdom' ? rates.lavesteUngdom : rates.laveste) * 100;
  const perFravalg = rates.mellemste * 100 - low;
  // Tilbagebetaling (skøn): en rabat på halvdelen af de første (mellemste − laveste ungdom) kr. – resten fuldt.
  const excess = Math.max(0, margin);
  const disc = (rates.mellemste - rates.lavesteUngdom) * 100;
  const received = suPaymentMonths(d, year).total;
  const raw = Math.round(Math.min(excess, disc) / 2 + Math.max(0, excess - disc));
  const repay = received > 0 ? Math.min(raw, received) : raw;
  // Fravalg: kun SU-måneder, der ikke er gået endnu, kan fravælges.
  const firstOpen = year === ty ? monthsDone - 1 : year > ty ? 0 : 12;   // indeværende måned kan stadig nås
  const canFravaelge = months.filter((m, i) => m === 'su' && i >= firstOpen).length;
  const need = excess > 0 ? Math.ceil(excess / perFravalg) : 0;
  return { year, fribeloeb, earned, monthsDone, projected, margin, repay, suReceived: received, running: year === ty, fravalgNeeded: need <= canFravaelge ? need : undefined, perFravalg, exactRates: exact };
}

/** Første dag i måneden efter – til "fravælg fra og med". */
export const nextMonthStart = (today: string) => addDays(`${today.slice(0, 7)}-01`, 32).slice(0, 7);
