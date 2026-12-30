// Alle beløb er heltal i øre (12.345,67 kr = 1234567) for at undgå afrundingsfejl.
// Datoer er ISO-strenge 'YYYY-MM-DD' (sorterer korrekt som tekst).

export type TxType = 'income' | 'expense' | 'internal' | 'outlay';

export const TX_TYPE_LABEL: Record<TxType, string> = {
  income: 'Indtægt',
  expense: 'Udgift',
  internal: 'Intern',
  outlay: 'Udlæg / gæld',
};

export interface Category {
  id: string;
  name: string;
  /**
   * income/expense: altid indtægt hhv. udgift (fx "Gaver modtaget" / "Gaver givet").
   * both: kan gå begge veje (fx renter, afkast) – positivt beløb er indtægt, negativt er udgift.
   */
  kind: 'income' | 'expense' | 'both';
  /** Undefined = hovedkategori. Ellers id på hovedkategorien. */
  parentId?: string;
  /** Passiv indkomst (penge der arbejder for dig). Undefined = gæt ud fra navnet. */
  passive?: boolean;
}

export interface Account {
  id: string;
  name: string;
  /**
   * bank: har importerede transaktioner med saldo.
   * valuation: værdi angives manuelt pr. dato (lån, depot, pension ...); ændring ud over overførsler = afkast/renter.
   * tracked: saldoen følger alene dine overførsler (fx "Jonas skylder mig", depositum).
   */
  kind: 'bank' | 'valuation' | 'tracked';
  /**
   * Postens naturlige side – bruges kun til fortegnet, når man taster en værdi (gæld skrives som positivt tal).
   * I balancen placeres posten efter sit faktiske fortegn: positiv = aktiv, negativ = passiv.
   */
  side: 'asset' | 'liability';
  /** Brugerens egen type (se AppData.accountTypes). Uden = "Ingen type". */
  typeId?: string;
  /** Ældre, foruddefineret type – migreres til en brugertype. */
  subtype?: string;
  /** Tekster der identificerer kontoen i andre kontis posteringstekster, fx "Min opsparing". */
  aliases: string[];
  /** For værdikonti: hvor ændringer, der ikke er forklaret af overførsler, bogføres (fx afkast eller renter). */
  defaultCategoryId?: string;
  /**
   * Typen pr. regnskabsår (periode-id → tast selv / følger overførsler), når den er ændret for ét år. Andre år bruger
   * kind. Gælder ikke bankkonti.
   */
  kindByPeriod?: Record<string, 'tracked' | 'valuation'>;
  /** Depot: hvilken slags konto (frit depot, aktiesparekonto, pension, børneopsparing) – afgør beskatningen. */
  depotType?: import('./paperTax').DepotType;
  /**
   * Depot: bankkontoen med depotets likvide midler – køb betales herfra, og salg og udbytte lander her (se depots.ts).
   * Tom tekst = brugeren har valgt, at depotet ikke har en kontantkonto. Undefined = gættes.
   */
  cashAccountId?: string;
  /** Depot: depotnummeret hos banken/Nordnet – så en eksport med flere depoter lander de rigtige steder. */
  depotNo?: string;
  /**
   * Værdipapir: depotet (posten), det ligger i. Posten beholder sit eget navn, sine værdier og overførsler, men vises
   * under depotet. Kontotypen (skat) er depotets.
   */
  inDepot?: string;
  /** Brugerens kommentar pr. periode (periodId → tekst). Kopieres til en ny periode fra den forrige. */
  notes?: Record<string, string>;
  /** Ældre: med i afstemningen i alle perioder – migreres til Period.settle (afstemning vælges nu pr. periode). */
  settle?: boolean;
  /** Ældre kommentar uden periode – migreres til notes. */
  note?: string;
  /** Automatisk bankimport: kontoen i banken (Enable Banking identification_hash), som denne konto hentes fra. */
  bankLink?: string;
  /** Automatisk bankimport: sidste gang, der blev hentet (eller forsøgt) til kontoen. */
  bankFetch?: FetchStatus;
  /** De seneste hentninger med deres periode – så "sidst hentet" kan vises pr. financial statement. */
  bankFetches?: FetchStatus[];
  /** Manuel åbningssaldo for bankkonti (ellers udledes den af første transaktions saldo). */
  openingBalance?: number;
  archived?: boolean;
}

/** Klassifikation af (en del af) en transaktion. */
export interface Classification {
  type: TxType;
  categoryId?: string;
  /** Udlæg: modpart (person). */
  counterparty?: string;
  /** Intern: modtagerkonto (valgfri; værdikonti bogføres direkte). */
  targetAccountId?: string;
  /** Intern: pengene kommer fra (eller er) penge undervejs fra en tidligere periode – fx "transit:<konto>" eller "transit". */
  transitRef?: string;
}

export interface Split extends Classification {
  amount: number;
  note?: string;
}

export interface Tx {
  id: string;
  accountId: string;
  date: string;
  text: string;
  amount: number;
  balance?: number;
  bankCategory?: string;
  bankSubcategory?: string;
  /** Rækkefølge i importfilen (kronologisk), bruges som tie-break ved saldokæde. */
  seq: number;
  importedAt: string;
  /** Brugerens endelige afgørelse. Har altid forrang. */
  manual?: Classification;
  /** Opdeling af transaktionen. Summen skal give amount. Har forrang over manual. */
  splits?: Split[];
  /** Kommentar fra bankens eksport (fx en "Kommentar"-kolonne). Overskrives aldrig af brugeren. */
  note?: string;
  /** Brugerens egen note, skrevet i Finstate. */
  memo?: string;
  /** Parret manuelt med denne transaktion (modposten peger tilbage). Har forrang over automatisk parring. */
  pairWith?: string;
  /** Brugeren har ophævet en automatisk parring – transaktionen parres ikke automatisk igen. */
  noAutoPair?: boolean;
  /** "Hører sammen": transaktioner med samme værdi er knyttet sammen af brugeren (kun en note – ændrer ikke regnskabet). */
  link?: string;
  /** Køb/salg af værdipapirer med kurtage (fundet ved import). Ændrer intet af sig selv – bruges til at foreslå en opdeling. */
  trade?: TradeInfo;
  /** Papiret, transaktionen handler om (køb, salg, udbytte) – fra en depot-eksport. */
  paper?: TxPaper;
  /** Hvor transaktionen kommer fra, når det ikke er banken: "kontoudtog" = en rentetilskrivning fra kontoudtoget for studiegæld, du har godkendt. */
  origin?: 'kontoudtog';
  /** Vedhæftede filer (fx lønsedlen). Selve filerne ligger krypteret i datamappen (attachments/<id>.json). */
  attachments?: Attachment[];
}

export interface Attachment {
  id: string;
  name: string;
  /** Bytes. */
  size: number;
  type: string;
  addedAt: string;
  /** Hvad det er – vises i stedet for filnavnet, fx "Lønseddel". */
  label?: string;
  /** En lønseddel: det vigtigste fra aflæsningen (til oversigten over lønsedler). Beløb i øre. */
  payslip?: {
    periodFrom?: string; periodTo?: string; payDate?: string; gross?: number; net?: number; provider?: string;
    /** Trækkene (til skatteberegningen). v = 2: aflæst med trækkene. */
    aSkat?: number; amBidrag?: number; atp?: number; pensionOwn?: number; pensionEmployer?: number; v?: 2;
  };
}

export interface TxPaper {
  isin: string;
  name: string;
  kind: 'buy' | 'sell' | 'dividend' | 'other';
  /** Handlens nøgle i depotets beholdning (HoldingChange.ref). */
  ref?: string;
}

/** Kurtage på en handel (alle beløb i øre, uden fortegn). Køb: i alt = pris + kurtage. Salg: i alt = pris − kurtage. */
export interface TradeInfo {
  /** Kurtage og gebyrer. */
  fee: number;
  /** Købs- eller salgsprisen uden kurtage. */
  gross: number;
  side: 'buy' | 'sell';
}

/** En importeret fil: hvilke transaktioner den indeholdt (også dem, der fandtes i forvejen). */
export interface ImportRecord {
  id: string;
  fileName: string;
  accountId: string;
  importedAt: string;
  txIds: string[];
  /** Perioden filen dækker (fx bankens eksportperiode) – også dage uden bevægelser. Standard: første og sidste transaktion. */
  from?: string;
  to?: string;
  /** Depot-eksport: depotet, handlerne blev lagt i, og handlernes nøgler – så de kan fjernes igen med filen. */
  depotId?: string;
  tradeRefs?: string[];
}

export interface Rule {
  id: string;
  /** Normaliseret tekst (se normalize.ts). */
  pattern: string;
  match: 'exact' | 'contains';
  sign?: 'in' | 'out';
  accountId?: string;
  then: Classification;
  /**
   * Husket opdeling: faste beløb (øre; positivt = samme retning som transaktionen, negativt = modsat, fx skat på en
   * løn) + præcis én linje uden beløb, der får resten. Fx en løn: [{Pension: 1.000 kr}, {Løn: resten}].
   */
  splits?: { cls: Classification; amount?: number }[];
  createdAt: string;
}

export interface BankMapEntry {
  type: TxType;
  categoryId?: string;
}

export interface Valuation {
  id: string;
  accountId: string;
  date: string;
  /** Fortegnsbestemt: aktiver positive, gæld negativ. */
  value: number;
  /** Specificerede dele af værdiændringen (fx renter, skat). Fortegn = effekt på egenkapital. */
  adjustments: { id: string; categoryId: string; amount: number; note?: string }[];
  note?: string;
  /** Beregnet ud fra beholdning × kurs (se prices.ts) – erstattes, næste gang depotværdien opdateres. */
  auto?: 'prices' | 'suloan';
}

/** Hentede kurser for ét papir (aktie, ETF, investeringsforening). */
export interface PriceSeries {
  /** Kursleverandørens id, fx "NOVO-B.CO". */
  symbol: string;
  name: string;
  /** Papirets egen valuta – kurserne herunder er omregnet til kroner. */
  currency: string;
  exchange?: string;
  /** [dato, lukkekurs i øre pr. stk.], stigende efter dato. */
  days: [string, number][];
  fetchedAt: string;
}

/** Hvor mange stk. af et papir der ligger i et depot (en værdipost) – som ændringer over tid. */
export interface Holding {
  id: string;
  symbol: string;
  /** Værdiposten (depotet), papiret ligger i. */
  accountId: string;
  /** Papirets ISIN, når det kendes (fx fra en Nordnet-eksport). */
  isin?: string;
  /** Hvilken slags papir (afgør beskatningen – se paperTax.ts). Undefined = gættet ud fra navnet. */
  paperType?: import('./paperTax').PaperType;
  /** Navnet fra eksporten – vises, indtil der er hentet kurser. */
  name?: string;
  /** Køb (+) og salg (−) i stk.; brøkdele er tilladt (fx månedsopsparing i en forening). */
  changes: HoldingChange[];
}

export interface HoldingChange {
  id: string;
  date: string;
  qty: number;
  /** Rækkens nøgle i eksportfilen – så samme handel ikke kommer med to gange. */
  ref?: string;
  /** Handlens beløb i øre (kroner, uden fortegn) – fra eksporten. */
  amount?: number;
  /** Kursen i handlen, i papirets valuta. */
  price?: number;
  currency?: string;
}

/** Manuelt tilgodehavende/gæld over for en person. */
export interface OpenItem {
  id: string;
  date: string;
  counterparty: string;
  /** + = personen skylder mig, − = jeg skylder personen. */
  amount: number;
  /** Posten på balancen (fx "Jonas skylder mig"). Uden: ældre data, bogføres pr. personnavn. */
  accountId?: string;
  /** Uden kategori = åbningspost (dateres bogføringsstart). Med kategori = bogføres som indtægt/udgift. */
  categoryId?: string;
  note?: string;
}

/**
 * En afstemningsgruppe på en post, der følger overførsler (fx "Jonas skylder mig"): bevægelser,
 * der hører sammen – typisk et udlæg og tilbagebetalingen. Summen 0 = udlignet.
 * Nøgler: "tx:<transaktions-id>" eller "oi:<åben post-id>" (startsaldo/afskrivning).
 */
export interface Match {
  id: string;
  accountId: string;
  keys: string[];
  note?: string;
}

export interface Period {
  id: string;
  name: string;
  start: string;
  end: string;
  compareToId?: string;
  /** Brugeren har bekræftet, at balancen (alle aktiver og passiver) er komplet for perioden. */
  balanceConfirmed?: boolean;
  /** Poster i periodens balance (kopieres fra forrige periode). Poster med en saldo vises altid. */
  accountIds?: string[];
  /** Bankkonti hvor brugeren har accepteret, at data ikke dækker hele perioden (fx lukket konto). */
  coverageOk?: string[];
  /** Hvad Regnskab viser af året: hele året (standard) eller kun et halvår. */
  show?: 'year' | 'h1' | 'h2';
  /** Poster, der afstemmes i netop denne periode (fx "Jonas skylder mig") – vælges pr. periode. */
  settle?: string[];
  /**
   * Afstemning: det, du har accepteret ikke går op endnu og tager med til næste periode
   * (bevægelser "tx:…"/"primo:…" eller grupper "match:…"). Beløbet bliver stående på posten og indgår i næste periodes saldo primo.
   */
  settleCarry?: string[];
}

/** Brugerens egne posttyper (fx "Opsparing", "Lån"). "Ingen type" er altid en mulighed. */
export interface AccountTypeDef {
  id: string;
  name: string;
}

export interface ColumnMapping {
  date: number;
  text: number[];
  amount: number;
  balance?: number;
  category?: number;
  subcategory?: number;
  /** Brugerens egen kommentar i netbanken → note på transaktionen. */
  note?: number;
  /** Kontonavn/-nummer i filen – bruges kun til at vælge konto automatisk. */
  accountName?: number;
  /** Værdipapirhandel: kurtage/gebyrer – så kurtagen kan skilles fra købs-/salgsprisen. */
  fee?: number;
}

export interface Settings {
  /** Dagen før første periode. Åbningsbalancen dateres her; kun transaktioner efter tæller. */
  bookStart: string;
  /** Sat når brugeren selv har valgt bogføringsstart (ellers følger den data automatisk). */
  bookStartSet?: boolean;
  /** Brug bankens kategorier som første forslag (default: ja). */
  useBankCategories?: boolean;
  /** Indbygget forslag: kontonavn/alias i teksten → intern overførsel (default: ja). */
  autoAlias?: boolean;
  /** Indbygget forslag: samme beløb ind/ud på to egne konti inden for få dage → intern (default: ja). */
  autoPair?: boolean;
  /** Regler er en avanceret funktion – slået fra som standard. */
  rulesEnabled?: boolean;
  /** Guide: hjælpebokse brugeren har skjult, og om konti er gennemgået. */
  hiddenHelp?: string[];
  accountsConfirmed?: boolean;
  openingTransit: number;
  lastExportAt?: string;
  lastChangeAt?: string;
  /**
   * Regnskab: hovedkategorier, der vises netto – træk, der er opdelt fra samme transaktion (fx skat på en løn),
   * modregnes i kategorien i stedet for at stå for sig. Resultatet er det samme. Uden: alt vises brutto.
   */
  netCategories?: string[];
  /** Kurser på værdipapirer: sidste gang, der blev hentet (eller forsøgt). */
  pricesFetch?: FetchStatus;
}

/** Hvornår der sidst blev hentet data udefra (bank, kurser) – og om det lykkedes. */
export interface FetchStatus {
  /** ISO-tidspunkt. */
  at: string;
  ok: boolean;
  /** Antal nye (transaktioner/kurser). */
  added?: number;
  error?: string;
  /** Den periode, der blev hentet (fra–til). */
  from?: string;
  to?: string;
}

/** Dagligt budget: hvor ofte et abonnement eller en fast udgift trækkes. */
export type Cadence = 'monthly' | 'quarterly' | 'halfyear' | 'yearly';

/** Et abonnement, brugeren selv har tilføjet – eller rettet (så har det key fra det fundne abonnement). */
export interface Subscription {
  id: string;
  /** Nøglen på det automatisk fundne abonnement, der er rettet ("<konto>|<normaliseret tekst>"). Uden = tilføjet manuelt. */
  key?: string;
  name: string;
  /** Beløb pr. træk (positive øre). */
  amount: number;
  cadence: Cadence;
  /** En dato, hvor det trækkes – de øvrige regnes ud herfra. */
  anchor: string;
  accountId?: string;
  /** Tekst i banken, der genkender trækket (manuelle abonnementer). Standard: navnet. */
  match?: string;
  note?: string;
}

/** Dagligt budget – helt adskilt fra financial statementet. Kun brugerens rettelser gemmes; resten findes i transaktionerne. */
export interface BudgetData {
  subscriptions: Subscription[];
  /** Fundne abonnementer, brugeren har sagt ikke er abonnementer (nøgler). */
  dismissed: string[];
}

export interface AppData {
  version: 1;
  settings: Settings;
  accounts: Account[];
  /** Brugerens egne posttyper. */
  accountTypes: AccountTypeDef[];
  categories: Category[];
  rules: Rule[];
  bankMap: Record<string, BankMapEntry>;
  txs: Tx[];
  valuations: Valuation[];
  openItems: OpenItem[];
  /** Importerede filer. */
  imports: ImportRecord[];
  /** Afstemning af udlæg/tilgodehavender: hvad hører sammen. */
  matches: Match[];
  /** "Hører sammen"-grupper (Tx.link): en afskrevet difference (beløbet, da den blev godkendt) og evt. en note. */
  linkGroups?: Record<string, { accepted?: number; note?: string }>;
  periods: Period[];
  /** periodId -> slideKey -> brugerens tekst (overstyrer forslag). */
  slideNotes: Record<string, Record<string, string>>;
  /** header-signatur -> kolonnemapping. */
  importProfiles: Record<string, ColumnMapping>;
  /** Dagligt budget (abonnementer og faste udgifter). Mangler i ældre data. */
  budget?: BudgetData;
  /** Opsparingsmål (kun planlægning – flytter ingen penge og påvirker ikke regnskabet). Mangler i ældre data. */
  goals?: Goal[];
  /** Hentede kurser pr. papir (symbol → kurser). Mangler i ældre data. */
  prices?: Record<string, PriceSeries>;
  /** Beholdninger i depoter. Mangler i ældre data. */
  holdings?: Holding[];
  /** SU: fribeløb-indstillinger (måneder med SU, børn, hvilke indtægter der tæller). Mangler, til SU er sat op. */
  su?: import('./su').SuSettings;
  tax?: import('./tax').TaxSettings;
}

export type GoalKind = 'travel' | 'holiday' | 'buffer' | 'car' | 'home' | 'gift' | 'education' | 'other';

/** En post i målets budget, fx "Fly 8.000 kr." (øre). */
export interface GoalCost { id: string; label: string; amount: number }

/** Et opsparingsmål – til at se, hvad der skal til, og om det er realistisk. */
export interface Goal {
  id: string;
  name: string;
  kind: GoalKind;
  /** Målbeløbet (øre). Har målet budgetposter, er målet summen af dem. */
  target: number;
  costs?: GoalCost[];
  /** Det, du allerede har sparet op til målet (skrevet ind af dig – flytter ingen penge). */
  saved: number;
  /** Hvornår pengene skal være der. */
  deadline?: string;
  /** Hvad du regner med at kunne spare op pr. måned til målet (øre). */
  monthly?: number;
  priority: 1 | 2 | 3;
  note?: string;
  createdAt: string;
}

export const bankKey = (cat?: string, sub?: string) => `${cat ?? ''}|${sub ?? ''}`;
