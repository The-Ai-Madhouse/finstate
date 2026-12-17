/**
 * Glemte fradrag: Finstate gennemgår dine banktransaktioner for året og finder mulige fradrag – fagforening, a-kasse,
 * gaver til velgørenhed, håndværkere (servicefradrag) – og regner kørselsfradraget ud fra din vej til arbejde.
 * Nogle indberettes automatisk til Skat (tjek bare, at de står der); andre skal du selv skrive ind på skat.dk.
 * Alt sker lokalt. Finstate indberetter intet.
 */
import type { AppData, Tx } from './types';
import type { Ledger } from './ledger';
import { kapitalIn, taxRatesFor, type TaxRates, type TaxSettings, type TaxYear } from './tax';

export type DedKey = 'befordring' | 'fagforening' | 'akasse' | 'gaver' | 'service' | 'renter';

export interface DedInfo {
  key: DedKey;
  label: string;
  /** Kort forklaring af reglen. */
  rule: string;
  /** Indberettes automatisk af andre (fagforening, bank …) – du skal kun tjekke det. */
  auto: boolean;
  /** Fundne transaktioner (beløb uden fortegn). */
  txs: Tx[];
  found: number;
  /** Loft i øre (undefined = intet loft). */
  cap?: number;
  /** Beløbet, der regnes med i skatten (øre). */
  amount: number;
  /** Er beløbet dit eget (rettet) eller fundet? */
  own: boolean;
  state?: 'no' | 'done';
  /** Tæller ikke i ligningsmæssige fradrag (renter er kapitalindkomst – allerede med i beregningen). */
  info?: boolean;
  link: string;
}

const FAGFORENING = /fagforening|\b(hk|3f|djøf|djoef|foa|krifa|bupl|dlf|prosa|dsr|ida|dansk metal|lederne|serviceforbundet|teknisk landsforbund|ingeniørforeningen|journalistforbundet|socialrådgiverforeningen|dansk sygeplejeråd|dansk magisterforening|danske fysioterapeuter|blik ?og ?rør|malerforbundet|fødevareforbundet|nnf|kristelig fagbevægelse|det faglige hus)\b/i;
const AKASSE = /a-?kasse|\bakasse\b|akademikernes|\base\b|frie funktionærer|ma a|ca a-|min a-kasse|magistrenes|lærernes a|kristelig a/i;
const GAVER = /røde kors|unicef|kræftens bekæmpelse|læger uden grænser|red barnet|redbarnet|flygtningehjælp|folkekirkens nødhjælp|\bwwf\b|amnesty|hjerteforeningen|børnecancerfonden|kirkens korshær|frelsens hær|dyrenes beskyttelse|sos børnebyerne|plan børnefonden|greenpeace|naturfredningsforening|care danmark|mellemfolkeligt samvirke|blå kors|julemærke|dansk folkehjælp|scleroseforeningen|alzheimerforeningen|diabetesforeningen|astma-allergi|kofoeds skole|danmissions?|mission øst|danchurchaid|gigtforeningen|knæk cancer|landsindsamling/i;
const SERVICE = /\bvvs\b|el-?install|elektriker|tømrer|snedker|maler(firma|mester)|murer|blikkenslager|kloak|rengøring|vinduespolering|vinduespudser|havearbejde|haveservice|snerydning|varmepumpe|isolering|håndværk|glarmester|tagdækker|anlægsgartner|skorstensfejer|energirenovering|ladestander|bredbånd.*install|fjernvarme.*tilslut|reparation af hus/i;

/** Kørselsfradrag pr. dag for en vej på km (hver vej). */
export function kmPerDay(km: number, r: TaxRates): number {
  const round = km * 2;
  return Math.max(0, Math.min(round, 120) - 24) * r.km[0] + Math.max(0, round - 120) * r.km[1];
}

/** Kørselsfradrag for året (øre). */
export function befordring(yr: Pick<TaxYear, 'km' | 'days'>, r: TaxRates): number {
  if (!yr.km || !yr.days) return 0;
  return Math.round(kmPerDay(yr.km, r) * yr.days * 100);
}

/** Alle fradrag for året – fundne beløb, dine egne rettelser og status. */
export function findDeductions(d: AppData, ledger: Ledger, s: TaxSettings, year: number): DedInfo[] {
  const { rates } = taxRatesFor(year);
  const y = String(year);
  const yr = s.years[y] ?? {};
  const own = (k: DedKey) => yr.ded?.[k];
  const out = (t: Tx) => t.amount < 0 && t.date.slice(0, 4) === y && !t.splits?.length;
  const buckets: Record<'fagforening' | 'akasse' | 'gaver' | 'service', Tx[]> = { fagforening: [], akasse: [], gaver: [], service: [] };
  // Kategorinavne pr. transaktion (kun udgifter i året) – så fx en kategori "Fagforening" også findes.
  const names = new Map<string, string>();
  for (const p of ledger.postings) {
    if (!p.txId || !p.ref.startsWith('cat:') || p.date.slice(0, 4) !== y || p.amount >= 0) continue;
    names.set(p.txId, `${names.get(p.txId) ?? ''} ${d.categories.find((c) => c.id === p.ref.slice(4))?.name ?? ''}`);
  }
  for (const t of d.txs) {
    if (!out(t)) continue;
    const txt = `${t.text} ${t.memo ?? ''} ${names.get(t.id) ?? ''}`;
    if (AKASSE.test(txt)) buckets.akasse.push(t);
    else if (FAGFORENING.test(txt)) buckets.fagforening.push(t);
    else if (GAVER.test(txt) || /velgørenhed|donation/i.test(txt)) buckets.gaver.push(t);
    else if (SERVICE.test(txt)) buckets.service.push(t);
  }
  const sum = (l: Tx[]) => l.reduce((a, t) => a - t.amount, 0);
  const capped = (v: number, cap?: number) => (cap === undefined ? v : Math.min(v, cap));
  const mk = (key: DedKey, label: string, rule: string, auto: boolean, txs: Tx[], cap: number | undefined, defaultAmount: number, link: string, info = false): DedInfo => {
    const o = own(key);
    const found = sum(txs);
    const amount = o?.state === 'no' ? 0 : capped(o?.amount ?? defaultAmount, cap);
    return { key, label, rule, auto, txs, found, cap, amount, own: o?.amount !== undefined, state: o?.state, info, link };
  };
  const kap = kapitalIn(d, ledger, s, year);
  const km = befordring(yr, rates);
  return [
    mk('befordring', 'Kørsel til og fra arbejde', `Over 24 km om dagen tur/retur: ${fmtKr(rates.km[0])} pr. km fra 25–120 km og ${fmtKr(rates.km[1])} over 120 km – uanset om du kører, cykler eller tager toget.`,
      false, [], undefined, km, 'https://skat.dk/borger/fradrag/koerselsfradrag/koerselsfradrag-befordringsfradrag'),
    mk('fagforening', 'Fagforening', `Kontingent til fagforening giver fradrag op til ${rates.fagforening.toLocaleString('da-DK')} kr. om året. Fagforeningen indberetter det som regel selv.`,
      true, buckets.fagforening, rates.fagforening * 100, sum(buckets.fagforening), 'https://skat.dk/borger/fradrag/fradrag-for-fagforening-a-kasse-efterloen-og-fleksydelse'),
    mk('akasse', 'A-kasse', 'Kontingent til a-kasse (og efterløn) giver fuldt fradrag. A-kassen indberetter det selv.',
      true, buckets.akasse, undefined, sum(buckets.akasse), 'https://skat.dk/borger/fradrag/fradrag-for-fagforening-a-kasse-efterloen-og-fleksydelse'),
    mk('gaver', 'Gaver til velgørenhed', `Gaver til godkendte foreninger giver fradrag op til ${rates.gaver.toLocaleString('da-DK')} kr. Foreningen indberetter det, hvis den har dit cpr-nummer – ellers får du intet fradrag.`,
      true, buckets.gaver, rates.gaver * 100, sum(buckets.gaver), 'https://skat.dk/borger/fradrag'),
    mk('service', 'Håndværker og service (servicefradrag)', `Arbejdsløn (ikke materialer) til fx håndværkere, rengøring og havearbejde i dit hjem, betalt digitalt – op til ${rates.service.toLocaleString('da-DK')} kr. Du skal selv indberette det på skat.dk.`,
      false, buckets.service, rates.service * 100, 0, 'https://skat.dk/borger/fradrag'),
    mk('renter', 'Renteudgifter', 'Renter på lån (bolig, bil, SU-lån, kassekredit) trækkes fra i kapitalindkomsten. Banken indberetter dem selv – tjek, at alle lån er med.',
      true, [], undefined, kap.expense, 'https://skat.dk/borger/fradrag', true),
  ];
}

/** Ligningsmæssige fradrag i alt (øre) – det, skatteberegningen skal bruge ud over beskæftigelses- og jobfradrag. */
export const deductionTotal = (list: DedInfo[]) => list.filter((x) => !x.info).reduce((a, x) => a + x.amount, 0);

/** Fradrag, du formentlig skal gøre noget ved: fundet, ikke automatisk og ikke markeret som klaret/ikke relevant. */
export const openDeductions = (list: DedInfo[]) => list.filter((x) => !x.state && !x.auto && (x.found > 0 || x.amount > 0));

const fmtKr = (v: number) => `${v.toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr.`;
