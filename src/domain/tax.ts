/**
 * Skat: et vejledende skøn over årsopgørelsen – hvor meget skat du skal betale af året, hvor meget der er trukket, og
 * om du ender med restskat eller penge tilbage. Plus skattetrin (bund-, mellem-, top- og toptopskat).
 *
 * Alt regnes lokalt ud fra dine data i Finstate: lønsedler (løn før skat, A-skat, AM-bidrag, pension), renter fra banken
 * og dine lån, og det, du selv skriver ind (fx SU før skat og fradrag). Finstate har ingen forbindelse til Skat.
 * Satser: Skatteministeriets beløbsgrænser (2026/2027) og skat.dk. Forenklet: én person, fuldt skattepligtig hele året,
 * ingen ægtefælle, ingen virksomhed – Skats årsopgørelse er facit.
 */
import type { AppData, Category } from './types';
import { newCategoryId } from './defaults';
import { kr } from './format';
import { avgRates, kommuneRates, type KommuneFetch } from './kommuner';
import type { Ledger } from './ledger';

export interface TaxStep { name: string; rate: number; limit: number }

export interface TaxRates {
  am: number;
  personfradrag: number;
  bund: number;
  /** Mellem-/top-/toptopskat (2025: kun topskat) – grundlag: personlig indkomst + pensionsindbetalinger + positiv kapitalindkomst over bundfradraget. */
  steps: TaxStep[];
  /** Skatteloft for kommuneskat + bundskat + første trin (kirkeskat tæller ikke med). */
  loft: number;
  beskRate: number; beskMax: number;
  jobRate: number; jobMax: number; jobLimit: number;
  /** Bundfradrag for positiv nettokapitalindkomst i grundlaget for mellem-/topskat. */
  kapBund: number;
  /** Negativ nettokapitalindkomst: ekstra nedslag (procentpoint) for op til grænsen. */
  negKapLimit: number; negKapNedslag: number;
  aktieLimit: number; aktieLow: number; aktieHigh: number;
  /** Kørselsfradrag pr. km: 25–120 km og over 120 km (tur/retur pr. dag). */
  km: [number, number];
  fagforening: number;
  gaver: number;
  service: number;
  /** Bro-fradrag pr. tur: Storebælt og Øresund, i bil/motorcykel og med tog/bus. */
  bro?: { sbCar: number; sbTrain: number; osCar: number; osTrain: number };
  /** Kørselsfradrag pr. km for yderkommuner og småøer (25+ km). */
  kmUdkant?: number;
  /** Andre lønmodtagerudgifter: kun det, der er over bundgrænsen, giver fradrag. */
  loenmodtagerBund?: number;
  /** Børnebidrag: fradrag pr. barn pr. måned (normalbidrag). */
  boernebidragMd?: number;
  /** Højeste fradrag for indbetaling på privat ratepension. */
  ratepensionMax?: number;
  /** Ekstra pensionsfradrag: procent af pensionsindbetalinger op til loftet (12 % / 32 % med under 15 år til folkepension). */
  ekstraPensionCap?: number;
}

/** Et felt, der ikke kendes for året: brug nærmeste år, der har det (exact = false). */
export function rateField<K extends keyof TaxRates>(year: number, key: K, s?: Pick<TaxSettings, 'rateOverrides'>): { value: NonNullable<TaxRates[K]>; exact: boolean; year: number } | undefined {
  const own = s?.rateOverrides?.[String(year)]?.[key];
  if (own !== undefined) return { value: own as NonNullable<TaxRates[K]>, exact: true, year };
  if (TAX_RATES[year]?.[key] !== undefined) return { value: TAX_RATES[year][key] as NonNullable<TaxRates[K]>, exact: true, year };
  const ys = Object.keys(TAX_RATES).map(Number).filter((y) => TAX_RATES[y][key] !== undefined).sort((a, b) => Math.abs(a - year) - Math.abs(b - year) || b - a);
  return ys.length ? { value: TAX_RATES[ys[0]][key] as NonNullable<TaxRates[K]>, exact: false, year: ys[0] } : undefined;
}

const common = { am: 0.08, bund: 0.1201, jobRate: 0.045, negKapLimit: 50_000, negKapNedslag: 0.08, aktieLow: 0.27, aktieHigh: 0.42 };

/** Kroner (ikke øre). Kilder: Skatteministeriets "Beløbsgrænser i skattelovgivningen" 2026–2027, skat.dk, Skatterådet (kørsel). */
export const TAX_RATES: Record<number, TaxRates> = {
  2025: {
    ...common, personfradrag: 51_600, steps: [{ name: 'Topskat', rate: 0.15, limit: 611_800 }], loft: 0.5207,
    beskRate: 0.123, beskMax: 55_600, jobMax: 2_900, jobLimit: 224_500, kapBund: 52_400, aktieLimit: 67_500,
    km: [2.23, 1.12], fagforening: 7_000, gaver: 19_000, service: 17_600,
    bro: { sbCar: 110, sbTrain: 15, osCar: 50, osTrain: 8 },
  },
  2026: {
    ...common, personfradrag: 54_100,
    steps: [{ name: 'Mellemskat', rate: 0.075, limit: 641_200 }, { name: 'Topskat', rate: 0.075, limit: 777_900 }, { name: 'Toptopskat', rate: 0.05, limit: 2_592_700 }],
    loft: 0.4457, beskRate: 0.1275, beskMax: 63_300, jobMax: 3_100, jobLimit: 235_200, kapBund: 55_000, aktieLimit: 79_400,
    // Midlertidigt forhøjet for 2026 (vedtaget juni 2026, gælder hele året).
    km: [3.17, 1.59], fagforening: 7_000, gaver: 20_000, service: 18_300,
    bro: { sbCar: 110, sbTrain: 15, osCar: 50, osTrain: 8 }, kmUdkant: 3.51, loenmodtagerBund: 7_600, boernebidragMd: 1_483,
    ratepensionMax: 68_700, ekstraPensionCap: 87_800,
  },
  2027: {
    ...common, personfradrag: 55_700,
    steps: [{ name: 'Mellemskat', rate: 0.075, limit: 659_900 }, { name: 'Topskat', rate: 0.075, limit: 800_500 }, { name: 'Toptopskat', rate: 0.05, limit: 2_668_200 }],
    loft: 0.4457, beskRate: 0.1275, beskMax: 65_200, jobMax: 3_200, jobLimit: 242_100, kapBund: 56_600, aktieLimit: 89_600,
    km: [2.44, 1.22], fagforening: 7_000, gaver: 20_500, service: 18_800,
    bro: { sbCar: 110, sbTrain: 15, osCar: 50, osTrain: 8 }, loenmodtagerBund: 7_800, ekstraPensionCap: 90_300,
  },
};

/** Satserne for året – ukendte år bruger nærmeste kendte (og siges at være et skøn). */
export function taxRatesFor(year: number, s?: Pick<TaxSettings, 'rateOverrides'>): { rates: TaxRates; exact: boolean; own?: boolean; year: number } {
  const own = s?.rateOverrides?.[String(year)];
  if (own) return { rates: own, exact: true, own: true, year };
  if (TAX_RATES[year]) return { rates: TAX_RATES[year], exact: true, year };
  const known = Object.keys(TAX_RATES).map(Number).sort((a, b) => a - b);
  const near = year < known[0] ? known[0] : known[known.length - 1];
  return { rates: TAX_RATES[near], exact: false, year: near };
}

/** Kendte år for skattesatserne (indbyggede). */
export const TAX_YEARS = Object.keys(TAX_RATES).map(Number).sort((a, b) => a - b);

/**
 * Skattetype for en kategori:
 * loen: løn (A-indkomst – skat og AM-bidrag er trukket) · b: honorar/freelance (B-indkomst – beløbet er før skat, intet er
 * trukket: AM-bidrag og skat betales bagefter) · overforsel: SU, dagpenge, pension (skat trukket, intet AM-bidrag) ·
 * kapital: renter (+/−) · aktie: udbytte (efter 27 % udbytteskat) · off: skattefri / tæller ikke.
 */
export type TaxKind = 'loen' | 'b' | 'overforsel' | 'kapital' | 'aktie' | 'off';

export const TAX_KIND_LABEL: Record<TaxKind, string> = { loen: 'Løn', b: 'Honorar (B)', overforsel: 'Overførsel', kapital: 'Renter', aktie: 'Udbytte', off: 'Skattefri' };
/** Kort forklaring – vises fx, når du kategoriserer en indtægt. */
export const TAX_KIND_HINT: Record<TaxKind, string> = {
  loen: 'løn – skat og AM-bidrag er trukket af arbejdsgiveren',
  b: 'B-indkomst – der er ikke trukket skat, så AM-bidrag og skat skal betales bagefter',
  overforsel: 'overførsel (fx SU, dagpenge) – skatten er trukket, intet AM-bidrag',
  kapital: 'renter – kapitalindkomst',
  aktie: 'udbytte – aktieindkomst (27 % er trukket)',
  off: 'skattefri – tæller ikke i skatten',
};

/** En indtægt, hvor skatten allerede er trukket, og som ikke står i Finstate før skat (fx SU, dagpenge, B-indkomst). */
export interface TaxExtra { id: string; label: string; /** Før skat (øre). */ gross: number; /** Trukket A-skat (øre). */ tax: number; /** AM-pligtig (fx B-indkomst, honorar). */ am?: boolean }

export type DedState = 'no' | 'done';

export interface TaxYear {
  extras?: TaxExtra[];
  /** Gevinst/tab ved salg af aktier i året (øre) – fx fra din bank/Nordnets skatterapport. */
  aktieGain?: number;
  /** Glemte fradrag: dit eget beløb (øre) og status pr. fradrag. */
  ded?: Record<string, { amount?: number; state?: DedState }>;
  /** Kørsel: km hver vej og antal arbejdsdage. */
  km?: number;
  days?: number;
  /** Bor i en yderkommune eller på en småø (højere kørselsfradrag). */
  udkant?: boolean;
  /** Broture i året (én vej = én tur). */
  bro?: { sbCar?: number; sbTrain?: number; osCar?: number; osTrain?: number };
  /** Antal børn, du betaler børnebidrag for. */
  bidragBoern?: number;
  /** Tal fra din forskudsopgørelse (øre). */
  forskud?: { loen?: number; b?: number; su?: number; fradrag?: number; kapital?: number };
  /** Den importerede forskudsopgørelse (PDF) – det aflæste, og selve filen. */
  forskudDoc?: { doc: import('./forskud').ForskudDoc; at: string; file: string; attachment?: import('./types').Attachment };
  /** Tal fra Skats årsopgørelse for året (øre) – skrevet ind eller importeret. resultat: + restskat, − penge tilbage. */
  aars?: import('./aarsopg').AarsFigures;
  /** Den importerede årsopgørelse (PDF) – det aflæste, og selve filen. */
  aarsDoc?: { doc: import('./aarsopg').AarsDoc; at: string; file: string; attachment?: import('./types').Attachment };
}

export interface TaxSettings {
  /** Din kommune – satserne slås op i kommuner.ts (pr. år). */
  kommuneName?: string;
  /** Egne satser i procent (fx 25,05 og 0,8) – bruges, når der ikke er valgt en kommune. */
  kommune?: number;
  kirke?: number;
  church: boolean;
  /** Dit link til forskudsopgørelsen på skat.dk. */
  forskudUrl?: string;
  /** Link til siden, hvor årsopgørelsen hentes (din egen genvej). */
  aarsUrl?: string;
  /** Under 15 år til folkepensionsalderen (giver 32 % ekstra pensionsfradrag i stedet for 12 %). */
  nearPension?: boolean;
  /** Kommuneskatter hentet fra Danmarks Statistik i appen. */
  kommuneFetch?: KommuneFetch;
  /** Dine egne skattesatser for et år, Finstate ikke kender (år → satser). */
  rateOverrides?: Record<string, TaxRates>;
  cats?: Record<string, TaxKind>;
  years: Record<string, TaxYear>;
}

export const defaultTaxSettings = (): TaxSettings => ({ church: true, years: {} });

/**
 * Kommune- og kirkeskat for året: din kommunes satser → dine egne satser → landsgennemsnittet.
 * Kirkeskatten er 0, hvis du ikke er medlem af folkekirken.
 */
export function localRates(s: Pick<TaxSettings, 'kommuneName' | 'kommune' | 'kirke' | 'church' | 'kommuneFetch'>, year: number): { kommune: number; kirke: number; source: 'kommune' | 'own' | 'avg'; exact: boolean; year: number } {
  const k = kommuneRates(s.kommuneName, year, s.kommuneFetch);
  const avg = avgRates(year, s.kommuneFetch);
  const r = k ? { kommune: k.kommune, kirke: k.kirke, source: 'kommune' as const, exact: k.exact, year: k.year }
    : s.kommune !== undefined ? { kommune: s.kommune, kirke: s.kirke ?? avg.kirke, source: 'own' as const, exact: true, year }
    : { kommune: avg.kommune, kirke: avg.kirke, source: 'avg' as const, exact: avg.exact, year: avg.year };
  return { ...r, kirke: s.church ? r.kirke : 0 };
}

/** Skattetypen gættet ud fra navnet – undefined, hvis navnet ikke siger noget (så arves fra hovedkategorien). */
export function guessTaxKindStrong(c: Pick<Category, 'name' | 'kind'>): TaxKind | undefined {
  const n = c.name.toLowerCase();
  if (/udbytte/.test(n)) return 'aktie';
  if (/rente/.test(n)) return 'kapital';
  if (c.kind === 'expense') return 'off';
  if (/honorar|freelance|b-indkomst|foredrag|konsulent|faktura|selvstændig/.test(n)) return 'b';
  if (/\bsu\b|stipendi|dagpenge|kontanthjælp|sygedagpenge|barselsdagpenge|folkepension|pension udbetal|efterløn|overførsel(sindkomst)?$|uddannelseshjælp|ydelse/.test(n)) return 'overforsel';
  if (/gave|arv|refusion|tilbagebetal|skat|børnepenge|børne- og ungeydelse|boligstøtte|salg af|lommepenge/.test(n)) return 'off';
  if (/løn|feriepenge|bonus|overarbejde|tillæg|provision/.test(n)) return 'loen';
  return undefined;
}

/** Hvordan en kategori tæller i skatten, gættet ud fra navnet (Diverse og lignende tæller ikke). */
export const guessTaxKind = (c: Pick<Category, 'name' | 'kind'>): TaxKind => guessTaxKindStrong(c) ?? 'off';

/**
 * Skattetypen for en kategori (også en underkategori): din egen indstilling for kategorien → din indstilling for
 * hovedkategorien → gættet ud fra underkategoriens navn → gættet ud fra hovedkategoriens navn.
 */
export function taxKindOf(d: Pick<AppData, 'categories'>, s: Pick<TaxSettings, 'cats'>, catId: string): TaxKind {
  const c = d.categories.find((x) => x.id === catId);
  if (!c) return s.cats?.[catId] ?? 'off';
  const parent = c.parentId ? d.categories.find((x) => x.id === c.parentId) : undefined;
  return s.cats?.[c.id] ?? (parent && s.cats?.[parent.id]) ?? guessTaxKindStrong(c) ?? (parent ? guessTaxKind(parent) : 'off');
}

/** Er skattetypen din egen (sat for kategorien), arvet fra hovedkategorien, eller gættet? */
export function taxKindSource(d: Pick<AppData, 'categories'>, s: Pick<TaxSettings, 'cats'>, catId: string): 'own' | 'parent' | 'guess' {
  const c = d.categories.find((x) => x.id === catId);
  if (s.cats?.[catId]) return 'own';
  if (c?.parentId && s.cats?.[c.parentId]) return 'parent';
  return 'guess';
}

export const rootCat = (cats: Category[], id: string) => {
  let c = cats.find((x) => x.id === id);
  while (c?.parentId) c = cats.find((x) => x.id === c!.parentId);
  return c?.id ?? id;
};

// ---------------------------------------------------------------------------------------------------------------------
// Selve beregningen (kroner → øre: alt herunder er øre)

export interface TaxInput {
  /** AM-grundlag: løn før skat minus egen pension og ATP (øre). */
  amBase: number;
  /** Faktisk AM-bidrag (fra lønsedler); ellers 8 % af grundlaget. */
  am?: number;
  /** Pensionsindbetalinger via arbejdsgiver (egen + arbejdsgivers) – lægges til grundlaget for mellem-/topskat. */
  pension: number;
  /** Anden personlig indkomst uden AM-bidrag (fx SU, dagpenge), før skat. */
  otherPersonal: number;
  /** Nettokapitalindkomst (renteindtægter − renteudgifter). */
  kapital: number;
  /** Aktieindkomst (udbytte før udbytteskat + gevinst/tab). */
  aktie: number;
  /** Ligningsmæssige fradrag ud over beskæftigelses- og jobfradrag (kørsel, fagforening, a-kasse, gaver, service …). */
  deductions: number;
  /** Indbetaling på privat ratepension (trækkes fra i den personlige indkomst – men tæller med i grundlaget for mellem-/topskat). */
  privatePension?: number;
  kommune: number;
  kirke: number;
}

export interface TaxLine { key: string; label: string; amount: number; note?: string; /** Læs mere: hvad det er, og hvordan tallet er regnet. */ explain?: string }

export interface TaxCalc {
  personlig: number;
  skattepligtig: number;
  besk: number;
  job: number;
  /** Grundlaget for mellem-/top-/toptopskat (til skattetrin). */
  stepBase: number;
  lines: TaxLine[];
  total: number;
  /** Værdien af 1 kr. ekstra fradrag (marginal, ca.). */
  deductionValue: number;
}

const ore = (kr: number) => Math.round(kr * 100);

export function calcTax(i: TaxInput, r: TaxRates): TaxCalc {
  const am = i.am ?? Math.round(Math.max(0, i.amBase) * r.am);
  const personlig = i.amBase - am + i.otherPersonal - (i.privatePension ?? 0);
  const besk = Math.round(Math.min(Math.max(0, i.amBase) * r.beskRate, ore(r.beskMax)));
  const job = Math.round(Math.min(Math.max(0, i.amBase - ore(r.jobLimit)) * r.jobRate, ore(r.jobMax)));
  const skattepligtig = personlig + i.kapital - besk - job - i.deductions;
  const pf = ore(r.personfradrag);
  const kk = (i.kommune + i.kirke) / 100;
  const kommune = Math.round(kk * Math.max(0, skattepligtig - pf));
  const bund = Math.round(r.bund * Math.max(0, personlig + Math.max(0, i.kapital) - pf));
  const nedslag = i.kapital < 0 ? Math.round(r.negKapNedslag * Math.min(-i.kapital, ore(r.negKapLimit))) : 0;
  const stepBase = personlig + (i.privatePension ?? 0) + i.pension + Math.max(0, i.kapital - ore(r.kapBund));
  const k = (v: number) => kr(v);
  const lines: TaxLine[] = [
    { key: 'am', label: 'AM-bidrag (8 %)', amount: am,
      explain: `Arbejdsmarkedsbidrag: 8 % af løn og honorarer, før anden skat (pension via arbejdsgiveren og ATP er trukket fra først). Grundlag ${k(Math.max(0, i.amBase))}.${i.am !== undefined ? ' Tallet er det faktiske fra dine lønsedler (+ 8 % af honorarer).' : ''}` },
    { key: 'kommune', label: `Kommune- og kirkeskat (${fmtPct(i.kommune + i.kirke)})`, amount: kommune,
      explain: `Betales af den skattepligtige indkomst over personfradraget. Skattepligtig indkomst = personlig indkomst ${k(personlig)} ${i.kapital < 0 ? '−' : '+'} kapitalindkomst ${k(Math.abs(i.kapital))} − beskæftigelsesfradrag ${k(besk)} − jobfradrag ${k(job)}${i.deductions ? ` − dine fradrag ${k(i.deductions)}` : ''} = ${k(skattepligtig)}. Minus personfradrag ${k(pf)} = ${k(Math.max(0, skattepligtig - pf))} × ${fmtPct(i.kommune)} kommuneskat${i.kirke ? ` + ${fmtPct(i.kirke)} kirkeskat` : ''}. Det er her, fradrag (også renteudgifter) gør en forskel.` },
    { key: 'bund', label: `Bundskat (${fmtPct(r.bund * 100)})`, amount: bund,
      explain: `Statsskat af personlig indkomst ${k(personlig)}${i.kapital > 0 ? ` + positiv kapitalindkomst ${k(i.kapital)}` : ''} over personfradraget (${k(pf)}). Ligningsmæssige fradrag (kørsel, fagforening, renter …) trækker ikke fra her.` },
  ];
  r.steps.forEach((s, idx) => {
    // Skatteloftet: kommuneskat + bundskat + første trin må højst være loftet (kirkeskat tæller ikke med).
    const rate = idx === 0 ? Math.max(0, Math.min(s.rate, r.loft - r.bund - i.kommune / 100)) : s.rate;
    const v = Math.round(rate * Math.max(0, stepBase - ore(s.limit)));
    if (v > 0) lines.push({ key: `step${idx}`, label: `${s.name} (${fmtPct(rate * 100)})`, amount: v, note: rate < s.rate ? 'nedsat af skatteloftet' : undefined,
      explain: `${fmtPct(rate * 100)} af grundlaget over ${k(ore(s.limit))}. Grundlaget er personlig indkomst + pensionsindbetalinger via arbejdsgiveren${i.kapital > ore(r.kapBund) ? ' + kapitalindkomst over bundfradraget' : ''} = ${k(stepBase)}.${rate < s.rate ? ` Satsen er nedsat fra ${fmtPct(s.rate * 100)}, så kommuneskat + bundskat + ${s.name.toLowerCase()} ikke overstiger skatteloftet på ${fmtPct(r.loft * 100)}.` : ''}` });
  });
  if (nedslag) lines.push({ key: 'nedslag', label: 'Nedslag for renteudgifter', amount: -nedslag, note: `${Math.round(r.negKapNedslag * 100)} % ekstra af de første ${r.negKapLimit.toLocaleString('da-DK')} kr.`,
    explain: `Renteudgifter (negativ kapitalindkomst ${k(-i.kapital)}) trækkes fra i kommuneskatten (ca. ${fmtPct(i.kommune + i.kirke)}) – og for de første ${r.negKapLimit.toLocaleString('da-DK')} kr. får du ${Math.round(r.negKapNedslag * 100)} % ekstra i nedslag. Samlet er fradraget for renter derfor værd ca. ${fmtPct(i.kommune + i.kirke + r.negKapNedslag * 100)}.` });
  if (i.aktie > 0) {
    const low = Math.min(i.aktie, ore(r.aktieLimit));
    lines.push({ key: 'aktie', label: 'Aktieskat (27 % / 42 %)', amount: Math.round(low * r.aktieLow + Math.max(0, i.aktie - low) * r.aktieHigh),
      explain: `Aktieindkomst ${k(i.aktie)} (udbytte før udbytteskat, gevinst ved salg og årets stigning på ETF'er): 27 % af de første ${k(ore(r.aktieLimit))} og 42 % af resten. Udbytteskat, der allerede er trukket, står under "Allerede trukket".` });
  }
  const total = lines.reduce((s, l) => s + l.amount, 0);
  return { personlig, skattepligtig, besk, job, stepBase, lines, total, deductionValue: kk };
}

const fmtPct = (p: number) => `${(Math.round(p * 100) / 100).toLocaleString('da-DK')} %`;

/**
 * Løn uden lønseddel (kun det udbetalte beløb): find lønnen før skat, der giver det udbetalte – under antagelse af, at
 * skatten er trukket korrekt. Så tæller lønnen med i skattetrinene, men giver hverken restskat eller penge tilbage.
 */
export function grossFromNet(net: number, r: TaxRates, kommune: number, kirke: number): { gross: number; tax: number; am: number } {
  if (net <= 0) return { gross: 0, tax: 0, am: 0 };
  let lo = net, hi = net * 3;
  const netOf = (g: number) => {
    const c = calcTax({ amBase: g, pension: 0, otherPersonal: 0, kapital: 0, aktie: 0, deductions: 0, kommune, kirke }, r);
    return { n: g - c.total, c };
  };
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (netOf(mid).n < net) lo = mid; else hi = mid;
  }
  const gross = Math.round(hi);
  const { c } = netOf(gross);
  const am = c.lines.find((l) => l.key === 'am')!.amount;
  return { gross, tax: c.total - am, am };
}

// ---------------------------------------------------------------------------------------------------------------------
// Data fra Finstate

export interface SalaryInfo {
  /** Løn før skat (øre). */
  gross: number;
  aSkat: number;
  am: number;
  atp: number;
  pensionOwn: number;
  pensionEmployer: number;
  /** Antal lønninger med lønseddel / opdelt uden lønseddel / kun udbetalt beløb. */
  slips: number;
  splitOnly: number;
  netOnly: { count: number; amount: number };
  /** Måneder (1–12) med løn. */
  months: number[];
  /** Pr. måned: løn før skat og trukket skat (A-skat + AM) – til prognosen. */
  byMonth: { gross: number; withheld: number; amBase: number; pension: number; am: number; aSkat: number }[];
}

/**
 * Lønnen i året. Kilder i prioriteret rækkefølge:
 * 1. En gemt lønseddel på transaktionen (løn før skat, A-skat, AM-bidrag, ATP, pension).
 * 2. En opdeling uden lønseddel: løn før skat = lønkategorien, trukket skat = delene i skattekategorier.
 * 3. Kun det udbetalte: regnes om til løn før skat (se grossFromNet) – markeres som et skøn.
 */
export function salaryIn(d: AppData, ledger: Ledger, s: TaxSettings, year: number): SalaryInfo {
  const y = String(year);
  const out: SalaryInfo = { gross: 0, aSkat: 0, am: 0, atp: 0, pensionOwn: 0, pensionEmployer: 0, slips: 0, splitOnly: 0, netOnly: { count: 0, amount: 0 }, months: [], byMonth: Array.from({ length: 12 }, () => ({ gross: 0, withheld: 0, amBase: 0, pension: 0, am: 0, aSkat: 0 })) };
  const kind = kindCache(d, s);
  const byTx = new Map<string, { ref: string; amount: number }[]>();
  for (const p of ledger.postings) {
    if (!p.txId || !p.ref.startsWith('cat:')) continue;
    const l = byTx.get(p.txId);
    if (l) l.push(p); else byTx.set(p.txId, [p]);
  }
  const months = new Set<number>();
  const add = (date: string, g: number, aSkat: number, am: number, atp: number, pOwn: number, pEmp: number) => {
    const m = Number(date.slice(5, 7));
    months.add(m);
    out.gross += g; out.aSkat += aSkat; out.am += am; out.atp += atp; out.pensionOwn += pOwn; out.pensionEmployer += pEmp;
    const b = out.byMonth[m - 1];
    b.gross += g; b.withheld += aSkat + am; b.amBase += g - pOwn - atp; b.pension += pOwn + pEmp; b.am += am; b.aSkat += aSkat;
  };
  let netOnly = 0;
  for (const t of d.txs) {
    const slip = [...(t.attachments ?? [])].reverse().find((a) => a.payslip?.gross !== undefined)?.payslip;
    const date = slip?.payDate ?? t.date;
    if (date.slice(0, 4) !== y) continue;
    if (slip && slip.v === 2 && slip.gross !== undefined) {
      out.slips++;
      add(date, slip.gross, slip.aSkat ?? 0, slip.amBidrag ?? 0, slip.atp ?? 0, slip.pensionOwn ?? 0, slip.pensionEmployer ?? 0);
      continue;
    }
    const ps = byTx.get(t.id) ?? [];
    const loen = ps.filter((p) => kind(p.ref.slice(4)) === 'loen').reduce((a, p) => a + p.amount, 0);
    if (loen <= 0) continue;
    if (t.splits?.length) {
      // Opdelt uden (aflæst) lønseddel: skattedelene er det trukne. AM-bidraget er 8 % af lønnen; resten er A-skat.
      const withheld = -ps.filter((p) => /skat|am-?bidrag|arbejdsmarkedsbidrag/i.test(d.categories.find((c) => c.id === p.ref.slice(4))?.name ?? '')).reduce((a, p) => a + p.amount, 0);
      const am = Math.round(loen * 0.08);
      out.splitOnly++;
      add(date, loen, Math.max(0, withheld - am), Math.min(am, Math.max(0, withheld)), 0, 0, 0);
    } else {
      out.netOnly.count++;
      netOnly += loen;
      months.add(Number(date.slice(5, 7)));
    }
  }
  if (netOnly > 0) {
    // Hele årets udbetalte løn regnes om samlet (så personfradraget kun bruges én gang).
    const { rates } = taxRatesFor(year, s);
    const lr = localRates(s, year);
    const g = grossFromNet(netOnly, rates, lr.kommune, lr.kirke);
    out.netOnly.amount = netOnly;
    out.gross += g.gross; out.aSkat += g.tax; out.am += g.am;
    // Fordel skønnet på månederne i forhold til det udbetalte.
    const perMonth = new Map<number, number>();
    for (const t of d.txs) {
      if (t.date.slice(0, 4) !== y || t.splits?.length || t.attachments?.some((a) => a.payslip?.v === 2)) continue;
      const loen = (byTx.get(t.id) ?? []).filter((p) => kind(p.ref.slice(4)) === 'loen').reduce((a, p) => a + p.amount, 0);
      if (loen > 0) perMonth.set(Number(t.date.slice(5, 7)), (perMonth.get(Number(t.date.slice(5, 7))) ?? 0) + loen);
    }
    for (const [m, v] of perMonth) {
      const f = v / netOnly, b = out.byMonth[m - 1];
      b.gross += Math.round(g.gross * f); b.amBase += Math.round(g.gross * f); b.am += Math.round(g.am * f); b.aSkat += Math.round(g.tax * f);
      b.withheld += Math.round((g.am + g.tax) * f);
    }
  }
  out.months = [...months].sort((a, b) => a - b);
  return out;
}

/** Skattetype pr. kategori (husket under én beregning). */
export function kindCache(d: AppData, s: TaxSettings): (catId: string) => TaxKind {
  const kinds = new Map<string, TaxKind>();
  return (catId: string) => {
    let k = kinds.get(catId);
    if (!k) { k = taxKindOf(d, s, catId); kinds.set(catId, k); }
    return k;
  };
}

/** Summen af transaktioner i året i kategorier med skattetypen (øre, med fortegn). */
export function incomeOfKind(d: AppData, ledger: Ledger, s: TaxSettings, year: number, k: TaxKind): { total: number; count: number } {
  const y = String(year);
  const kind = kindCache(d, s);
  let total = 0;
  const txs = new Set<string>();
  for (const p of ledger.postings) {
    if (!p.txId || !p.ref.startsWith('cat:') || p.date.slice(0, 4) !== y) continue;
    if (kind(p.ref.slice(4)) !== k) continue;
    total += p.amount;
    txs.add(p.txId);
  }
  return { total, count: txs.size };
}

export interface KapitalItem { key: string; label: string; amount: number; kind: 'loan' | 'bank'; accountId?: string }

/**
 * Nettokapitalindkomst: renter på bankkonti (transaktioner i kategorier med typen Renter) og renter på lån
 * (værdiændringen på en gældspost, der ikke er afdrag – fx billån, SU-lån, boliglån). Renter på lån tæller altid med,
 * medmindre du selv har sat lånets kategori til en anden skattetype. items: pr. lån/kategori (til visning).
 */
export function kapitalIn(d: AppData, ledger: Ledger, s: TaxSettings, year: number): { income: number; expense: number; net: number; items: KapitalItem[] } {
  const y = String(year);
  const liab = new Map(d.accounts.filter((a) => a.side === 'liability').map((a) => [a.id, a]));
  const valAcc = new Map(d.valuations.map((v) => [v.id, v.accountId]));
  const kind = kindCache(d, s);
  let income = 0, expense = 0;
  const items = new Map<string, KapitalItem>();
  // Transaktioner på selve lånet (fx godkendte rentetilskrivninger fra kontoudtoget) hører til lånet.
  const txAcc = new Map(d.txs.filter((t) => liab.has(t.accountId)).map((t) => [t.id, t.accountId]));
  for (const p of ledger.postings) {
    if (!p.ref.startsWith('cat:') || p.date.slice(0, 4) !== y) continue;
    const catId = p.ref.slice(4);
    const loanId = p.valuationId ? valAcc.get(p.valuationId) : p.txId ? txAcc.get(p.txId) : undefined;
    const loan = loanId ? liab.get(loanId) : undefined;
    if (!p.txId && !loan) continue;
    if (loan && !p.txId) {
      // Lån: tæller, medmindre du selv har valgt en anden skattetype for kategorien.
      if (kind(catId) !== 'kapital' && taxKindSource(d, s, catId) === 'own') continue;
    } else if (kind(catId) !== 'kapital') continue;
    if (p.amount > 0) income += p.amount; else expense -= p.amount;
    const key = loan ? `loan:${loan.id}` : `cat:${catId}`;
    const it = items.get(key) ?? { key, label: loan ? loan.name : d.categories.find((c) => c.id === catId)?.name ?? 'Renter', amount: 0, kind: loan ? 'loan' as const : 'bank' as const, accountId: loan?.id };
    it.amount += p.amount;
    items.set(key, it);
  }
  return { income, expense, net: income - expense, items: [...items.values()].filter((x) => x.amount).sort((a, b) => a.amount - b.amount) };
}

/** Transaktioner med "rente" i teksten, der ikke tæller som renter i skatten – måske glemt. */
export function uncountedInterest(d: AppData, ledger: Ledger, s: TaxSettings, year: number): { txId: string; text: string; amount: number; date: string }[] {
  const y = String(year);
  const kind = kindCache(d, s);
  const counted = new Set<string>();
  const cats = new Map<string, string[]>();
  for (const p of ledger.postings) {
    if (!p.txId || !p.ref.startsWith('cat:') || p.date.slice(0, 4) !== y) continue;
    if (kind(p.ref.slice(4)) === 'kapital') counted.add(p.txId);
    cats.set(p.txId, [...(cats.get(p.txId) ?? []), p.ref.slice(4)]);
  }
  return d.txs.filter((t) => t.date.slice(0, 4) === y && !counted.has(t.id) && cats.has(t.id) && /\brente|renter\b|debetrente|morarente/i.test(t.text) && !/renteswap|rentefri/i.test(t.text))
    .map((t) => ({ txId: t.id, text: t.text, amount: t.amount, date: t.date }));
}

/** Udbytte i året (som det står i banken – efter 27 % udbytteskat). */
export function udbytteIn(d: AppData, ledger: Ledger, s: TaxSettings, year: number): number {
  const y = String(year);
  let v = 0;
  for (const p of ledger.postings) {
    if (!p.txId || !p.ref.startsWith('cat:') || p.date.slice(0, 4) !== y) continue;
    if (taxKindOf(d, s, p.ref.slice(4)) === 'aktie') v += p.amount;
  }
  return v;
}

export interface TaxCatRow { id: string; name: string; amount: number; children: { id: string; name: string; amount: number }[] }

/**
 * Indtægtskategorier (og renter/udbytte) med bevægelser i året – til indstillingerne. Hovedkategorier med deres
 * underkategorier; sorteret efter beløb.
 */
export function taxCategories(d: AppData, ledger: Ledger, year: number): TaxCatRow[] {
  const m = new Map<string, number>();
  for (const x of ledger.postings) {
    if (!x.ref.startsWith('cat:') || x.date.slice(0, 4) !== String(year)) continue;
    const id = x.ref.slice(4);
    const root = d.categories.find((k) => k.id === rootCat(d.categories, id));
    if (!root || (root.kind === 'expense' && !/rente|udbytte/i.test(root.name))) continue;
    if (!x.txId && x.amount > 0 && root.kind !== 'both') continue;
    m.set(id, (m.get(id) ?? 0) + x.amount);
  }
  const rows = new Map<string, TaxCatRow>();
  for (const [id, amount] of m) {
    const rid = rootCat(d.categories, id);
    const row = rows.get(rid) ?? { id: rid, name: d.categories.find((c) => c.id === rid)?.name ?? rid, amount: 0, children: [] };
    row.amount += amount;
    if (id !== rid) row.children.push({ id, name: d.categories.find((c) => c.id === id)?.name ?? id, amount });
    rows.set(rid, row);
  }
  for (const r of rows.values()) r.children.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  return [...rows.values()].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}

// ---------------------------------------------------------------------------------------------------------------------
// Årsopgørelsen

export interface TaxStatus {
  year: number;
  running: boolean;
  exactRates: boolean;
  /** Hvilket års satser der bruges (et andet år, hvis året ikke kendes), og om det er dine egne. */
  ratesYear: number;
  ownRates: boolean;
  rates: TaxRates;
  salary: SalaryInfo;
  /** Prognose: lønnen for hele året (inkl. resten af året ud fra de seneste måneder). */
  projected: { gross: number; amBase: number; pension: number; am: number; aSkat: number; monthsAdded: number };
  kapital: { income: number; expense: number; net: number; items: KapitalItem[] };
  udbytte: number;
  aktie: number;
  extras: TaxExtra[];
  /** Honorar/freelance (B-indkomst) fra kategorierne: før skat, intet trukket. tax = den skat, det giver (marginalt). */
  b: { income: number; count: number; tax: number; rate: number };
  /** Overførsler (SU, dagpenge …) fra kategorierne: udbetalt, regnet om til før skat, og den trukne skat. */
  overforsel: { net: number; gross: number; withheld: number; count: number };
  deductions: number;
  /** Ekstra pensionsfradrag (automatisk) og privat ratepension. */
  ekstraPension: { amount: number; rate: number; base: number; exact: boolean };
  privatePension: number;
  calc: TaxCalc;
  /** Trukket i alt: AM-bidrag + A-skat + skat af overførsler og anden indkomst + udbytteskat. */
  paid: { am: number; aSkat: number; overforsel: number; extras: number; udbytte: number; total: number };
  /** Positiv = restskat, negativ = penge tilbage. */
  result: number;
}

/**
 * Hele året: løn (med prognose for resten af et igangværende år), anden indkomst, kapital, aktier og fradrag → skat,
 * trukket skat og resultatet. deductions = ligningsmæssige fradrag ud over beskæftigelses- og jobfradrag (fra fradrag.ts).
 */
export function taxStatus(d: AppData, ledger: Ledger, s: TaxSettings, year: number, today: string, deductions: number, extra?: { aktie?: number; kapital?: number; aktiePaid?: number; privatePension?: number }): TaxStatus {
  const ri = taxRatesFor(year, s);
  const { rates, exact } = ri;
  const yr = s.years[String(year)] ?? {};
  const salary = salaryIn(d, ledger, s, year);
  const ty = Number(today.slice(0, 4));
  const running = year === ty;
  // Prognose: et igangværende år får resten af månederne med gennemsnittet af de seneste (højst 3) lønmåneder.
  let monthsAdded = 0;
  const p = { gross: salary.gross, amBase: salary.byMonth.reduce((a, b) => a + b.amBase, 0), pension: salary.pensionOwn + salary.pensionEmployer, am: salary.am, aSkat: salary.aSkat };
  if (running && salary.months.length) {
    const last = salary.months[salary.months.length - 1];
    const recent = salary.months.slice(-3).map((m) => salary.byMonth[m - 1]);
    monthsAdded = 12 - last;
    const avg = (f: (b: SalaryInfo['byMonth'][number]) => number) => recent.reduce((a, b) => a + f(b), 0) / recent.length;
    p.gross += Math.round(avg((b) => b.gross) * monthsAdded);
    p.amBase += Math.round(avg((b) => b.amBase) * monthsAdded);
    p.pension += Math.round(avg((b) => b.pension) * monthsAdded);
    p.am += Math.round(avg((b) => b.am) * monthsAdded);
    p.aSkat += Math.round(avg((b) => b.aSkat) * monthsAdded);
  }
  const extras = yr.extras ?? [];
  const extraAm = extras.filter((x) => x.am).reduce((a, x) => a + x.gross, 0);
  const extraPlain = extras.filter((x) => !x.am).reduce((a, x) => a + x.gross, 0);
  const kapital = kapitalIn(d, ledger, s, year);
  const udbytte = udbytteIn(d, ledger, s, year);
  const udbytteGross = Math.round(udbytte / (1 - rates.aktieLow));
  const aktie = udbytteGross + (yr.aktieGain ?? 0) + (extra?.aktie ?? 0);
  const lr = localRates(s, year);
  // Ekstra pensionsfradrag (automatisk hos Skat): 12 % (32 % med under 15 år til folkepension) af indbetalinger til
  // pension med løbende udbetalinger/ratepension – via arbejdsgiveren og privat – op til loftet. Skøn: alle ordninger regnes med.
  const privatePension = Math.max(0, extra?.privatePension ?? 0);
  const ekCap = rateField(year, 'ekstraPensionCap', s);
  const ekRate = s.nearPension ? 0.32 : 0.12;
  const ekBase = p.pension + privatePension;
  const ekstraPension = ekCap ? Math.round(ekRate * Math.min(ekBase, ekCap.value * 100)) : 0;
  const bIn = incomeOfKind(d, ledger, s, year, 'b');
  const bIncome = Math.max(0, bIn.total);
  const ov = incomeOfKind(d, ledger, s, year, 'overforsel');
  const input = (bGross: number, ovGross: number): TaxInput => ({
    amBase: p.amBase + extraAm + bGross,
    // AM-bidrag: det faktiske fra lønsedlerne + 8 % af honorarer og anden AM-pligtig indkomst (betales over årsopgørelsen).
    am: p.am + Math.round((extraAm + bGross) * rates.am),
    pension: p.pension, otherPersonal: extraPlain + ovGross, kapital: kapital.net + (extra?.kapital ?? 0), aktie, deductions: deductions + ekstraPension, privatePension, kommune: lr.kommune, kirke: lr.kirke,
  });
  // Overførsler (fx SU) står udbetalt i banken: find beløbet før skat, så skatten af dem er trukket korrekt oven i resten.
  let ovGross = 0;
  if (ov.total > 0) {
    const without = calcTax(input(bIncome, 0), rates).total;
    let lo = ov.total, hi = ov.total * 3;
    for (let k = 0; k < 50; k++) {
      const mid = (lo + hi) / 2;
      if (mid - (calcTax(input(bIncome, mid), rates).total - without) < ov.total) lo = mid; else hi = mid;
    }
    ovGross = Math.round(hi);
  }
  const calc = calcTax(input(bIncome, ovGross), rates);
  const bTax = bIncome ? calc.total - calcTax(input(0, ovGross), rates).total : 0;
  const ovWithheld = Math.max(0, ovGross - ov.total);
  const paidExtras = extras.reduce((a, x) => a + x.tax, 0);
  const udbytteTax = udbytteGross - udbytte + (extra?.aktiePaid ?? 0);
  // AM-bidrag af honorarer betales over årsopgørelsen – det er ikke trukket.
  const paid = { am: p.am, aSkat: p.aSkat, overforsel: ovWithheld, extras: paidExtras, udbytte: udbytteTax, total: p.am + p.aSkat + ovWithheld + paidExtras + udbytteTax };
  return {
    year, running, exactRates: exact, ratesYear: ri.year, ownRates: !!ri.own, rates, salary, projected: { ...p, monthsAdded }, kapital, udbytte, aktie, extras,
    b: { income: bIncome, count: bIn.count, tax: bTax, rate: bIncome ? bTax / bIncome : 0 },
    overforsel: { net: ov.total, gross: ovGross, withheld: ovWithheld, count: ov.count },
    deductions, ekstraPension: { amount: ekstraPension, rate: ekRate, base: ekBase, exact: !!ekCap?.exact }, privatePension, calc, paid,
    result: calc.total - paid.total,
  };
}

/** Skattetrin: hvor ligger du i forhold til grænserne? (grundlag og grænser i øre) */
export function taxSteps(st: TaxStatus): { name: string; limit: number; reached: boolean; left: number }[] {
  const r = st.rates;
  const all = [{ name: 'Bundskat', limit: ore(r.personfradrag) }, ...r.steps.map((s) => ({ name: s.name, limit: ore(s.limit) }))];
  return all.map((s, i) => ({ ...s, reached: (i === 0 ? st.calc.personlig + Math.max(0, st.kapital.net) : st.calc.stepBase) > s.limit, left: s.limit - (i === 0 ? st.calc.personlig + Math.max(0, st.kapital.net) : st.calc.stepBase) }));
}

/** Seneste frist for at ændre årsopgørelsen (ordinær genoptagelse): 1. maj i det 4. år efter indkomståret. */
export const reopenDeadline = (year: number) => `${year + 4}-05-01`;

// ---------------------------------------------------------------------------------------------------------------------
// Anbefalede indtægtskategorier (så skatten kan regnes rigtigt)

export interface RecommendedCat { name: string; parent?: string; tax: TaxKind; why: string }

/** De anbefalede kategorier, du ikke har endnu (fundet på navnet). */
export function missingRecommended(categories: Category[]): RecommendedCat[] {
  const has = (re: RegExp) => categories.some((c) => c.kind !== 'expense' && re.test(c.name));
  const loen = categories.find((c) => !c.parentId && c.kind === 'income' && /^løn\b|^løn$/i.test(c.name));
  const out: RecommendedCat[] = [];
  if (!loen) out.push({ name: 'Løn', tax: 'loen', why: 'løn fra din arbejdsgiver' });
  if (!has(/bonus/i)) out.push({ name: 'Bonus', parent: 'Løn', tax: 'loen', why: 'trækkes i lønnen' });
  if (!has(/feriepenge/i)) out.push({ name: 'Feriepenge', parent: 'Løn', tax: 'loen', why: 'skat og AM-bidrag er trukket' });
  if (!has(/honorar|freelance|b-indkomst/i)) out.push({ name: 'Honorar & freelance', tax: 'b', why: 'B-indkomst – skatten er ikke trukket' });
  if (!has(/\bsu\b/i)) out.push({ name: 'SU', parent: 'SU & overførsler', tax: 'overforsel', why: 'skat trukket, intet AM-bidrag' });
  if (!has(/dagpenge/i)) out.push({ name: 'Dagpenge', parent: 'SU & overførsler', tax: 'overforsel', why: 'skat trukket, intet AM-bidrag' });
  return out;
}

/** Opretter de anbefalede kategorier, der mangler, og sætter deres skattetype. */
export function withRecommendedCategories(d: AppData): AppData {
  const categories = [...d.categories];
  const cats: Record<string, TaxKind> = { ...d.tax?.cats };
  const root = (name: string, tax?: TaxKind) => {
    let c = categories.find((x) => !x.parentId && x.kind !== 'expense' && x.name.toLowerCase() === name.toLowerCase());
    if (!c) {
      c = { id: newCategoryId(categories, 'income', name), name, kind: 'income' };
      categories.push(c);
      if (tax) cats[c.id] = tax;
    }
    return c;
  };
  for (const r of missingRecommended(d.categories)) {
    if (!r.parent) { root(r.name, r.tax); continue; }
    const p = r.parent === 'Løn' ? (categories.find((c) => !c.parentId && c.kind === 'income' && /^løn\b|^løn$/i.test(c.name)) ?? root('Løn', 'loen')) : root(r.parent);
    const c: Category = { id: newCategoryId(categories, p.kind, r.name, p.id), name: r.name, kind: p.kind, parentId: p.id };
    categories.push(c);
    cats[c.id] = r.tax;
  }
  return { ...d, categories, tax: { ...(d.tax ?? defaultTaxSettings()), cats } };
}
