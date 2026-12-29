/**
 * Glemte fradrag: Finstate gennemgår dine banktransaktioner for året og finder mulige fradrag – fagforening, a-kasse,
 * gaver til velgørenhed, håndværkere (servicefradrag) – og regner kørselsfradraget ud fra din vej til arbejde.
 * Nogle indberettes automatisk til Skat (tjek bare, at de står der); andre skal du selv skrive ind på skat.dk.
 * Alt sker lokalt. Finstate indberetter intet.
 */
import type { AppData, Tx } from './types';
import type { Ledger } from './ledger';
import { kapitalIn, rateField, taxRatesFor, type TaxRates, type TaxSettings, type TaxYear } from './tax';

export type DedKey = 'befordring' | 'fagforening' | 'akasse' | 'gaver' | 'service' | 'renter' | 'loenmodtager' | 'boernebidrag' | 'ratepension';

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
  /** Trækkes fra i den personlige indkomst (privat ratepension) – ikke et ligningsmæssigt fradrag. */
  personal?: boolean;
  /** Længere forklaring (Læs mere). */
  more?: string;
  /** Beløbsgrænsen er fra et andet år (året kendes ikke). */
  approx?: string;
  link: string;
}

const FAGFORENING = /fagforening|\b(hk|3f|djøf|djoef|foa|krifa|bupl|dlf|prosa|dsr|ida|dansk metal|lederne|serviceforbundet|teknisk landsforbund|ingeniørforeningen|journalistforbundet|socialrådgiverforeningen|dansk sygeplejeråd|dansk magisterforening|danske fysioterapeuter|blik ?og ?rør|malerforbundet|fødevareforbundet|nnf|kristelig fagbevægelse|det faglige hus)\b/i;
const AKASSE = /a-?kasse|\bakasse\b|akademikernes|\base\b|frie funktionærer|ma a|ca a-|min a-kasse|magistrenes|lærernes a|kristelig a/i;
const GAVER = /røde kors|unicef|kræftens bekæmpelse|læger uden grænser|red barnet|redbarnet|flygtningehjælp|folkekirkens nødhjælp|\bwwf\b|amnesty|hjerteforeningen|børnecancerfonden|kirkens korshær|frelsens hær|dyrenes beskyttelse|sos børnebyerne|plan børnefonden|greenpeace|naturfredningsforening|care danmark|mellemfolkeligt samvirke|blå kors|julemærke|dansk folkehjælp|scleroseforeningen|alzheimerforeningen|diabetesforeningen|astma-allergi|kofoeds skole|danmissions?|mission øst|danchurchaid|gigtforeningen|knæk cancer|landsindsamling/i;
const SERVICE = /\bvvs\b|el-?install|elektriker|tømrer|snedker|maler(firma|mester)|murer|blikkenslager|kloak|rengøring|vinduespolering|vinduespudser|havearbejde|haveservice|snerydning|varmepumpe|isolering|håndværk|glarmester|tagdækker|anlægsgartner|skorstensfejer|energirenovering|ladestander|bredbånd.*install|fjernvarme.*tilslut|reparation af hus/i;

/** Kørselsfradrag pr. dag for en vej på km (hver vej). Yderkommuner/småøer: højere sats for alle km over 24. */
export function kmPerDay(km: number, r: TaxRates, udkant = false): number {
  const round = km * 2;
  if (udkant && r.kmUdkant) return Math.max(0, round - 24) * r.kmUdkant;
  return Math.max(0, Math.min(round, 120) - 24) * r.km[0] + Math.max(0, round - 120) * r.km[1];
}

/** Bro-fradrag for året (øre): antal ture × satsen pr. tur. */
export function broFradrag(yr: Pick<TaxYear, 'bro'>, r: TaxRates): number {
  const b = yr.bro, rr = r.bro;
  if (!b || !rr) return 0;
  return Math.round(((b.sbCar ?? 0) * rr.sbCar + (b.sbTrain ?? 0) * rr.sbTrain + (b.osCar ?? 0) * rr.osCar + (b.osTrain ?? 0) * rr.osTrain) * 100);
}

/** Kørselsfradrag for året (øre) – km og broer. */
export function befordring(yr: Pick<TaxYear, 'km' | 'days' | 'udkant' | 'bro'>, r: TaxRates): number {
  const km = yr.km && yr.days ? Math.round(kmPerDay(yr.km, r, yr.udkant) * yr.days * 100) : 0;
  return km + broFradrag(yr, r);
}

const BRO = /storebælt|storebaelt|sund ?& ?bælt|brobizz|øresundsbro|oresundsbro|øresund bridge|oeresund/i;
/** Betalinger for broer i året (til forslag om bro-fradrag). */
export function broTxs(d: AppData, year: number): Tx[] {
  return d.txs.filter((t) => t.amount < 0 && t.date.slice(0, 4) === String(year) && BRO.test(t.text));
}

/** Alle fradrag for året – fundne beløb, dine egne rettelser og status. */
export function findDeductions(d: AppData, ledger: Ledger, s: TaxSettings, year: number): DedInfo[] {
  const { rates } = taxRatesFor(year, s);
  const y = String(year);
  const yr = s.years[y] ?? {};
  const own = (k: DedKey) => yr.ded?.[k];
  const out = (t: Tx) => t.amount < 0 && t.date.slice(0, 4) === y && !t.splits?.length;
  const buckets: Record<'fagforening' | 'akasse' | 'gaver' | 'service' | 'boernebidrag' | 'ratepension', Tx[]> = { fagforening: [], akasse: [], gaver: [], service: [], boernebidrag: [], ratepension: [] };
  // Privat ratepension: flytninger til en post, der hedder noget med ratepension/livrente – eller tekst, der siger det.
  const rateAcc = new Set(d.accounts.filter((a) => /ratepension|rate-pension|livrente/i.test(a.name)).map((a) => a.id));
  // Kategorinavne pr. transaktion (kun udgifter i året) – så fx en kategori "Fagforening" også findes.
  const names = new Map<string, string>();
  for (const p of ledger.postings) {
    if (!p.txId || !p.ref.startsWith('cat:') || p.date.slice(0, 4) !== y || p.amount >= 0) continue;
    names.set(p.txId, `${names.get(p.txId) ?? ''} ${d.categories.find((c) => c.id === p.ref.slice(4))?.name ?? ''}`);
  }
  for (const t of d.txs) {
    if (!out(t)) continue;
    const txt = `${t.text} ${t.memo ?? ''} ${names.get(t.id) ?? ''}`;
    const toRate = (t.manual?.type === 'internal' && t.manual.targetAccountId && rateAcc.has(t.manual.targetAccountId)) || /ratepension|livrente/i.test(t.text);
    if (toRate) buckets.ratepension.push(t);
    else if (/udbetaling danmark|børnebidrag|boernebidrag/i.test(txt) && /bidrag/i.test(txt)) buckets.boernebidrag.push(t);
    else if (AKASSE.test(txt)) buckets.akasse.push(t);
    else if (FAGFORENING.test(txt)) buckets.fagforening.push(t);
    else if (GAVER.test(txt) || /velgørenhed|donation/i.test(txt)) buckets.gaver.push(t);
    else if (SERVICE.test(txt)) buckets.service.push(t);
  }
  const sum = (l: Tx[]) => l.reduce((a, t) => a - t.amount, 0);
  const capped = (v: number, cap?: number) => (cap === undefined ? v : Math.min(v, cap));
  const mk = (key: DedKey, label: string, rule: string, auto: boolean, txs: Tx[], cap: number | undefined, defaultAmount: number, link: string, info = false, extra: Partial<DedInfo> = {}): DedInfo => {
    const o = own(key);
    const found = sum(txs);
    const amount = o?.state === 'no' ? 0 : extra.amount !== undefined ? extra.amount : capped(o?.amount ?? defaultAmount, cap);
    return { key, label, rule, auto, txs, found, cap, info, link, ...extra, amount, own: o?.amount !== undefined, state: o?.state };
  };
  const lb = rateField(year, 'loenmodtagerBund', s);
  const bb = rateField(year, 'boernebidragMd', s);
  const rp = rateField(year, 'ratepensionMax', s);
  const approx = (f?: { exact: boolean; year: number }) => (f && !f.exact ? `Grænsen for ${year} kendes ikke – ${f.year}-grænsen er brugt.` : undefined);
  const bidragCap = bb ? bb.value * 100 * 12 * Math.max(1, yr.bidragBoern ?? 1) : undefined;
  const loenOwn = own('loenmodtager')?.amount ?? 0;
  const kap = kapitalIn(d, ledger, s, year);
  const km = befordring(yr, rates);
  return [
    mk('befordring', 'Kørsel til og fra arbejde', `Over 24 km om dagen tur/retur: ${fmtKr(rates.km[0])} pr. km fra 25–120 km og ${fmtKr(rates.km[1])} over 120 km – uanset om du kører, cykler eller tager toget. Plus bro-fradrag for Storebælt og Øresund.`,
      false, broTxs(d, year), undefined, km, 'https://skat.dk/borger/fradrag/koerselsfradrag/koerselsfradrag-befordringsfradrag', false, {
        more: `Fradraget regnes pr. arbejdsdag ud fra den korteste vej mellem hjem og arbejde – også hvis du cykler eller tager toget. Bor du i en yderkommune eller på en småø, er satsen ${rates.kmUdkant ? fmtKr(rates.kmUdkant) : 'højere'} pr. km (se listen på skat.dk). Bro-fradrag pr. tur: Storebælt ${rates.bro?.sbCar ?? 110} kr. i bil / ${rates.bro?.sbTrain ?? 15} kr. med tog, Øresund ${rates.bro?.osCar ?? 50} kr. / ${rates.bro?.osTrain ?? 8} kr. – kun én i bilen kan få det. Tjener du under 391.500 kr., giver Skat selv et ekstra tillæg til kørselsfradraget (op til 30.800 kr. i 2026). Skriv km og antal dage på forskudsopgørelsen (eller årsopgørelsen for tidligere år).`,
      }),
    mk('fagforening', 'Fagforening', `Kontingent til fagforening giver fradrag op til ${rates.fagforening.toLocaleString('da-DK')} kr. om året. Fagforeningen indberetter det som regel selv.`,
      true, buckets.fagforening, rates.fagforening * 100, sum(buckets.fagforening), 'https://skat.dk/borger/fradrag/fradrag-for-fagforening-a-kasse-efterloen-og-fleksydelse', false, { more: 'Fagforeningen indberetter kontingentet til Skat, og fradraget kommer af sig selv. Er dit kontingent til a-kasse og fagforening opkrævet samlet, deles det i to: a-kassedelen har intet loft, fagforeningsdelen højst loftet. Tjek tallene på din forskudsopgørelse.' }),
    mk('akasse', 'A-kasse', 'Kontingent til a-kasse (og efterløn) giver fuldt fradrag. A-kassen indberetter det selv.',
      true, buckets.akasse, undefined, sum(buckets.akasse), 'https://skat.dk/borger/fradrag/fradrag-for-fagforening-a-kasse-efterloen-og-fleksydelse', false, { more: 'A-kassen indberetter selv. Efterlønsbidrag giver også fradrag. Har du skiftet a-kasse i løbet af året, så tjek, at begge står på opgørelsen.' }),
    mk('gaver', 'Gaver til velgørenhed', `Gaver til godkendte foreninger giver fradrag op til ${rates.gaver.toLocaleString('da-DK')} kr. Foreningen indberetter det, hvis den har dit cpr-nummer – ellers får du intet fradrag.`,
      true, buckets.gaver, rates.gaver * 100, sum(buckets.gaver), 'https://skat.dk/borger/fradrag', false, { more: 'Kun gaver til foreninger, Skat har godkendt (fx de store nødhjælps- og sygdomsorganisationer), og kun hvis foreningen har dit cpr-nummer – så indberetter den selv. MobilePay-indsamlinger uden cpr-nummer giver ikke fradrag. Mangler en gave, så kontakt foreningen og giv dit cpr-nummer.' }),
    mk('service', 'Håndværker og service (servicefradrag)', `Arbejdsløn (ikke materialer) til fx håndværkere, rengøring og havearbejde i dit hjem, betalt digitalt – op til ${rates.service.toLocaleString('da-DK')} kr. Du skal selv indberette det på skat.dk.`,
      false, buckets.service, rates.service * 100, 0, 'https://skat.dk/borger/fradrag', false, { more: 'Gælder arbejde i eller ved din bolig (også sommerhus og forældres bolig i visse tilfælde): fx rengøring, havearbejde, vinduespudsning, energiforbedringer og reparationer. Kun arbejdsløn, ikke materialer, og betalingen skal være digital (ikke kontant). Du indberetter selv på skat.dk med firmaets CVR-nummer og fakturaen.' }),
    mk('loenmodtager', 'Andre lønmodtagerudgifter', `Faglitteratur, kurser, særligt arbejdstøj (fx uniform), it-udstyr brugt som arbejdsredskab – kun det, der er over bundgrænsen på ${lb ? (lb.value).toLocaleString('da-DK') : '?'} kr., giver fradrag. Du skal selv indberette det (rubrik 58).`,
      false, [], undefined, 0, 'https://skat.dk/borger/fradrag/arbejdsrelaterede-fradrag/arbejdstoej-faglitteratur-og-kurser-med-mere', false, {
        amount: own('loenmodtager')?.state === 'no' ? 0 : Math.max(0, loenOwn - (lb ? lb.value * 100 : 0)),
        approx: approx(lb),
        more: 'Skriv alle udgifterne i året – Finstate trækker bundgrænsen fra. Almindeligt tøj, mad, sundhed, privat it og telefonabonnement giver ikke fradrag. Hjemmekontor kun i helt særlige tilfælde. Gem kvitteringerne.',
      }),
    mk('boernebidrag', 'Børnebidrag', `Betaler du børnebidrag for et barn under 18, der ikke bor hos dig, får du fradrag – op til ${bb ? bb.value.toLocaleString('da-DK') : '?'} kr. pr. barn pr. måned (normalbidrag). Via Udbetaling Danmark sker det automatisk; ellers rubrik 56.`,
      true, buckets.boernebidrag, bidragCap, sum(buckets.boernebidrag), 'https://skat.dk/borger/fradrag/boernebidrag-og-aegtefaellebidrag/fradrag-for-boernebidrag', false, { approx: approx(bb) }),
    mk('ratepension', 'Privat ratepension', `Indbetaling på en ratepension i banken trækkes fra i din personlige indkomst – op til ${rp ? rp.value.toLocaleString('da-DK') : '?'} kr. Banken indberetter det normalt selv. (Aldersopsparing giver ikke fradrag.)`,
      true, buckets.ratepension, rp ? rp.value * 100 : undefined, sum(buckets.ratepension), 'https://skat.dk/borger/fradrag/ekstra-pensionsfradrag', false, {
        personal: true, approx: approx(rp),
        more: 'Finstate finder flytninger til en post, der hedder noget med "ratepension" eller "livrente", og betalinger med det i teksten. Fradraget gælder i bund- og kommuneskat, men pengene tæller stadig med i grundlaget for mellem- og topskat. Du får desuden automatisk et ekstra pensionsfradrag (se Årsopgørelse).',
      }),
    mk('renter', 'Renteudgifter', 'Renter på lån (bolig, bil, SU-lån, kassekredit) trækkes fra i kapitalindkomsten. Banken indberetter dem selv – tjek, at alle lån er med.',
      true, [], undefined, kap.expense, 'https://skat.dk/borger/fradrag', true, { more: 'Banker og realkreditinstitutter indberetter renterne. Lån fra familie eller venner indberettes ikke – dem skal du selv skrive ind. Renter på SU-lån står også på opgørelsen. Fradraget er ca. 25–33 % af renten.' }),
  ];
}

/** Ligningsmæssige fradrag i alt (øre) – det, skatteberegningen skal bruge ud over beskæftigelses- og jobfradrag. */
export const deductionTotal = (list: DedInfo[]) => list.filter((x) => !x.info && !x.personal).reduce((a, x) => a + x.amount, 0);
/** Privat ratepension (trækkes fra i den personlige indkomst). */
export const privatePensionOf = (list: DedInfo[]) => list.filter((x) => x.personal).reduce((a, x) => a + x.amount, 0);

/** Fradrag, du formentlig skal gøre noget ved: fundet, ikke automatisk og ikke markeret som klaret/ikke relevant. */
export const openDeductions = (list: DedInfo[]) => list.filter((x) => !x.state && !x.auto && (x.found > 0 || x.amount > 0));

const fmtKr = (v: number) => `${v.toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr.`;
