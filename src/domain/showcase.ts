/**
 * Fyldige, fiktive demodata til `npm run demo` og "Prøv med fiktive demodata": fem års financial statements (2022–2026)
 * for en opdigtet person – så alle dele af Finstate har noget at vise. Alle navne og firmaer er opdigtede.
 * Genereres deterministisk (samme data hver gang).
 *
 * Historien: Lønkonto, opsparing og (fra 2023) en investeringskonto med aktiedepot. Billån, der betales ud i 2026,
 * bilen som værdipost, depositum ved flytning i 2024, en ven der lægger ud, abonnementer med prisstigninger og opsigelser,
 * kurtage på handler, en forsinket overførsel hen over nytår og en ferie med venner, der betaler deres del tilbage.
 * 2022–2025 er færdige og afstemte. 2026 er i gang: de seneste uger mangler at blive gennemgået, og der er lidt at rydde op.
 */
import { buildTxs, guessMapping, isCompleteMapping, parseCsv } from './csv';
import { emptyData } from './defaults';
import { buildEngine } from './engine';
import { normalizeText } from './normalize';
import type { Account, AppData, Category, Classification, Goal, Period, Rule, Split, Tx, Valuation } from './types';
import { pairItems, settleState } from './settle';
import { detectSubscriptions } from './subscriptions';
import { addDays } from './util';

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/** Dagen, hvor demoens data slutter – og hvorfra intet er gennemgået endnu. */
export const SHOWCASE_LAST_DAY = '2026-12-08';
const REVIEWED_UNTIL = '2026-10-31';
const YEARS = [2022, 2023, 2024, 2025, 2026];

// ------------------------------------------------------------------ kategorier

const C = {
  lon: 'in-loen', lonFast: 'in-loen--fast-loen', bonus: 'in-loen--bonus',
  freelance: 'in-freelance', afkast: 'bo-renter-afkast', skat: 'bo-skat', gaveInd: 'in-gaver-modtaget', diverseInd: 'in-diverse-indtaegter',
  bolig: 'ex-bolig', husleje: 'ex-bolig--husleje', el: 'ex-bolig--el-varme', internet: 'ex-bolig--internet', indbo: 'ex-bolig--forsikring', istand: 'ex-bolig--istandsaettelse',
  dagligvarer: 'ex-dagligvarer',
  spise: 'ex-spisesteder', restaurant: 'ex-spisesteder--restaurant', cafe: 'ex-spisesteder--cafe', takeaway: 'ex-spisesteder--takeaway',
  transport: 'ex-transport', braendstof: 'ex-transport--braendstof', offentlig: 'ex-transport--offentlig-transport', vaerksted: 'ex-transport--vaerksted',
  bilforsikring: 'ex-transport--forsikring-og-afgift', vaerditab: 'ex-transport--vaerditab-bil',
  abon: 'ex-abonnementer', streaming: 'ex-abonnementer--streaming', musik: 'ex-abonnementer--musik', mobil: 'ex-abonnementer--mobil', avis: 'ex-abonnementer--avis', cloud: 'ex-abonnementer--cloud',
  hobby: 'ex-hobby-sport', fitness: 'ex-hobby-sport--fitness-og-klatring', oplevelser: 'ex-hobby-sport--koncerter-og-oplevelser',
  toej: 'ex-beklaedning', sundhed: 'ex-sundhed', elektronik: 'ex-elektronik', gaveUd: 'ex-gaver-givet', rejser: 'ex-rejser',
  renteUd: 'ex-renteudgifter', skatUd: 'ex-skat', aSkat: 'ex-skat--a-skat', amBidrag: 'ex-skat--am-bidrag', atp: 'ex-atp', kurtage: 'ex-gebyrer-kurtage', diverseUd: 'ex-diverse-udgifter',
};

function categories(): Category[] {
  const t: [string, Category['kind'], string, [string, string][]][] = [
    [C.lon, 'income', 'Løn', [[C.lonFast, 'Fast løn'], [C.bonus, 'Bonus']]],
    [C.freelance, 'income', 'Freelance', []],
    [C.afkast, 'both', 'Renter & afkast', []],
    [C.skat, 'both', 'Skat (restskat / overskydende)', []],
    [C.gaveInd, 'income', 'Gaver modtaget', []],
    [C.diverseInd, 'income', 'Diverse indtægter', []],
    [C.bolig, 'expense', 'Bolig', [[C.husleje, 'Husleje'], [C.el, 'El & varme'], [C.internet, 'Internet'], [C.indbo, 'Forsikring'], [C.istand, 'Istandsættelse']]],
    [C.dagligvarer, 'expense', 'Dagligvarer', []],
    [C.spise, 'expense', 'Spisesteder', [[C.restaurant, 'Restaurant'], [C.cafe, 'Café'], [C.takeaway, 'Takeaway']]],
    [C.transport, 'expense', 'Transport', [[C.braendstof, 'Brændstof'], [C.offentlig, 'Offentlig transport'], [C.vaerksted, 'Værksted'], [C.bilforsikring, 'Forsikring og afgift'], [C.vaerditab, 'Værditab bil']]],
    [C.abon, 'expense', 'Abonnementer', [[C.streaming, 'Streaming'], [C.musik, 'Musik'], [C.mobil, 'Mobil'], [C.avis, 'Avis'], [C.cloud, 'Cloud']]],
    [C.hobby, 'expense', 'Hobby & sport', [[C.fitness, 'Fitness og klatring'], [C.oplevelser, 'Koncerter og oplevelser']]],
    [C.toej, 'expense', 'Beklædning', []],
    [C.sundhed, 'expense', 'Sundhed', []],
    [C.elektronik, 'expense', 'Elektronik', []],
    [C.gaveUd, 'expense', 'Gaver givet', []],
    [C.rejser, 'expense', 'Rejser', []],
    [C.renteUd, 'expense', 'Renteudgifter', []],
    [C.skatUd, 'expense', 'Skat', [[C.aSkat, 'A-skat'], [C.amBidrag, 'AM-bidrag']]],
    [C.atp, 'expense', 'ATP', []],
    [C.kurtage, 'expense', 'Gebyrer & kurtage', []],
    [C.diverseUd, 'expense', 'Diverse udgifter', []],
  ];
  const out: Category[] = [];
  for (const [id, kind, name, subs] of t) {
    out.push({ id, name, kind, ...(id === C.afkast ? { passive: true } : {}) });
    for (const [sid, sname] of subs) out.push({ id: sid, name: sname, kind, parentId: id });
  }
  return out;
}

// ------------------------------------------------------------------ konti

const A = { loen: 'acc-loen', ops: 'acc-ops', inv: 'acc-inv', depot: 'acc-depot', bil: 'acc-bil', billaan: 'acc-billaan', jonas: 'acc-jonas', venner: 'acc-venner', depositum: 'acc-depositum' };

function accounts(): Account[] {
  return [
    { id: A.loen, name: 'Lønkonto', kind: 'bank', typeId: 'type-bank', side: 'asset', aliases: ['Lønkonto'] },
    { id: A.ops, name: 'Opsparing', kind: 'bank', typeId: 'type-bank', side: 'asset', aliases: ['Opsparing'] },
    { id: A.inv, name: 'Investeringskonto', kind: 'bank', typeId: 'type-inv', side: 'asset', aliases: ['Investeringskonto'] },
    { id: A.depot, name: 'Aktiedepot', kind: 'valuation', typeId: 'type-inv', side: 'asset', aliases: ['Aktiedepot'], defaultCategoryId: C.afkast, depotType: 'frit', cashAccountId: A.inv },
    { id: A.bil, name: 'Bil (Toyota Yaris)', kind: 'valuation', typeId: 'type-ting', side: 'asset', aliases: [], defaultCategoryId: C.vaerditab },
    { id: A.billaan, name: 'Billån', kind: 'valuation', typeId: 'type-loan', side: 'liability', aliases: ['billån'], defaultCategoryId: C.renteUd },
    { id: A.jonas, name: 'Jonas skylder mig', kind: 'tracked', typeId: 'type-people', side: 'asset', aliases: [] },
    { id: A.venner, name: 'Ida og Sara skylder mig', kind: 'tracked', typeId: 'type-people', side: 'asset', aliases: [] },
    { id: A.depositum, name: 'Depositum lejlighed', kind: 'tracked', typeId: 'type-ting', side: 'asset', aliases: [] },
  ];
}

// ------------------------------------------------------------------ rækker i bankens eksport

interface Row {
  date: string;
  text: string;
  amount: number;
  /** Bankens egen kategori og underkategori. */
  bank: [string, string];
  note?: string;
  /** Kurtage (øre) – kun på investeringskontoen. */
  fee?: number;
  /** Brugerens afgørelse (sættes kun på det, der er gennemgået). Uden: en regel eller automatisk parring klarer den. */
  cls?: Classification;
  splits?: Split[];
  memo?: string;
  link?: string;
  pairWith?: string;
  tag?: string;
}

const exp = (categoryId: string): Classification => ({ type: 'expense', categoryId });
const inc = (categoryId: string): Classification => ({ type: 'income', categoryId });
const to = (targetAccountId: string): Classification => ({ type: 'internal', targetAccountId });

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const fmt = (ore: number) =>
  (ore < 0 ? '-' : '') + new Intl.NumberFormat('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true }).format(Math.abs(ore) / 100);
const dk = (iso: string) => iso.split('-').reverse().join('.');
const short = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/** Bankens CSV for én konto og ét år (nyeste først, som bankerne typisk eksporterer). */
function bankCsv(rows: Row[], opening: number): { csv: string; closing: number } {
  let bal = opening;
  const lines = rows.map((r) => {
    bal += r.amount;
    return [dk(r.date), r.text, fmt(r.amount), fmt(bal), r.bank[0], r.bank[1], r.note ?? ''].map((c) => `"${c}"`).join(';');
  });
  lines.reverse();
  return { csv: ['"Bogføringsdato";"Beskrivelse";"Beløb";"Saldo";"Kategori";"Underkategori";"Kommentar"', ...lines].join('\n'), closing: bal };
}

/** Investeringskontoens eksport fra den (opdigtede) Depotbanken – med en kurtagekolonne. */
function brokerCsv(rows: Row[], opening: number): { csv: string; closing: number } {
  let bal = opening;
  const lines = rows.map((r) => {
    bal += r.amount;
    return [r.date, r.text, fmt(r.amount), fmt(r.fee ?? 0), fmt(bal)].map((c) => `"${c}"`).join(';');
  });
  return { csv: ['"Dato";"Tekst";"Beløb";"Kurtage";"Saldo"', ...lines].join('\n'), closing: bal };
}

export function showcaseData(): AppData {
  const r = rng(2026);
  const between = (min: number, max: number) => Math.round((min + r() * (max - min)) * 100);
  const rows: Record<string, Row[]> = { [A.loen]: [], [A.ops]: [], [A.inv]: [] };
  const add = (acc: string, row: Row) => { if (row.date <= SHOWCASE_LAST_DAY) rows[acc].push(row); };

  // Bevægelser på værdiposterne, som simuleres bagefter (køb i depotet, afdrag på billånet).
  const depotBuys: { date: string; amount: number }[] = [];
  const loanPayments: { date: string; amount: number }[] = [];
  let loan = 98_000_00; // restgæld primo 2022
  const loanRate = 0.049;

  for (const y of YEARS) {
    for (let m = 1; m <= 12; m++) {
      const ym = `${y}-${pad(m)}`;
      const d = (day: number) => `${ym}-${pad(Math.min(day, lastDay(y, m)))}`;
      if (d(1) > SHOWCASE_LAST_DAY) break;
      const yi = y - 2022;

      // --- Indtægter
      const salary = [22_800, 23_600, 24_300, 25_100, 26_400][yi] * 100;
      add(A.loen, { date: d(1), text: 'Løn Nordlys Design ApS', amount: salary, bank: ['Indkomst', 'Løn'] });
      if (y === 2025 && m === 12) add(A.loen, { date: d(19), text: 'Bonus Nordlys Design ApS', amount: 8_000_00, bank: ['Indkomst', 'Løn'], cls: inc(C.bonus) });
      if (y === 2026 && m === 6) add(A.loen, { date: d(30), text: 'Bonus Nordlys Design ApS', amount: 5_500_00, bank: ['Indkomst', 'Løn'], cls: inc(C.bonus) });
      if (m % 3 === 2) add(A.loen, { date: d(19), text: `Faktura ${y}-${pad(m)} Atelier Krogh`, amount: between(2_800, 5_200), bank: ['Indkomst', 'Øvrig indkomst'], cls: inc(C.freelance) });
      if (m === 4 && y <= 2025) {
        const back = [2_140, 860, 1_320, -1_250][yi] * 100;
        add(A.loen, back > 0
          ? { date: d(14), text: 'Skattestyrelsen overskydende skat', amount: back, bank: ['Indkomst', 'Øvrig indkomst'], cls: { type: 'income', categoryId: C.skat } }
          : { date: d(20), text: 'Skattestyrelsen restskat', amount: back, bank: ['Øvrige udgifter', 'Skat'], cls: { type: 'expense', categoryId: C.skat } });
      }
      if (y === 2026 && m === 4) add(A.loen, { date: d(15), text: 'Skattestyrelsen overskydende skat', amount: 1_980_00, bank: ['Indkomst', 'Øvrig indkomst'], cls: { type: 'income', categoryId: C.skat } });

      // --- Bolig: flytning 1. april 2024
      const moved = ym >= '2024-04';
      if (moved) add(A.loen, { date: d(1), text: 'Husleje Boligforeningen Kastanjen', amount: -(y >= 2026 ? 8_690_00 : 8_450_00), bank: ['Bolig', 'Husleje'] });
      else add(A.loen, { date: d(1), text: 'Husleje Ejendomsselskabet Søndergade', amount: -(y >= 2023 ? 7_350_00 : 7_200_00), bank: ['Bolig', 'Husleje'] });
      const winter = [1, 2, 3, 11, 12].includes(m);
      add(A.loen, { date: d(4), text: 'Betalingsservice Lysværket', amount: -between(winter ? 640 : 380, winter ? 980 : 560) - (y === 2022 && winter ? 350_00 : 0), bank: ['Bolig', 'El og varme'], cls: exp(C.el) });
      add(A.loen, { date: d(5), text: 'Betalingsservice Fiberby', amount: -(ym >= '2025-01' ? 279_00 : 249_00), bank: ['Bolig', 'Internet'], cls: exp(C.internet) });
      if ([1, 4, 7, 10].includes(m)) add(A.loen, { date: d(3), text: 'Betalingsservice Tryghed Forsikring indbo', amount: -(y >= 2025 ? 645_00 : 612_00), bank: ['Bolig', 'Forsikring'], cls: exp(C.indbo) });

      // --- Abonnementer (med prisstigninger, et skifte og en opsigelse)
      add(A.loen, { date: d(6), text: 'Streamio abonnement', amount: -(ym >= '2024-09' ? 119_00 : 99_00), bank: ['Fritid', 'Streaming'] });
      add(A.loen, { date: d(7), text: 'Lydstrøm Premium', amount: -(ym >= '2025-03' ? 99_00 : 79_00), bank: ['Fritid', 'Streaming'], cls: exp(C.musik) });
      add(A.loen, { date: d(8), text: 'Mobilselskabet Prik', amount: -129_00, bank: ['Bolig', 'Telefon'], cls: exp(C.mobil) });
      if (ym <= '2024-08') add(A.loen, { date: d(9), text: 'Fitness Puls medlemskab', amount: -279_00, bank: ['Fritid', 'Sport'], cls: exp(C.fitness) });
      else add(A.loen, { date: d(9), text: 'Klatrehallen Greb medlemskab', amount: -349_00, bank: ['Fritid', 'Sport'], cls: exp(C.fitness) });
      if (ym >= '2023-05' && ym <= '2025-06') add(A.loen, { date: d(11), text: 'Avisen Dagen digital', amount: -149_00, bank: ['Fritid', 'Abonnementer'], cls: exp(C.avis) });
      if (m === 11) add(A.loen, { date: d(2), text: 'Sky+ cloudlager årsabonnement', amount: -(y >= 2025 ? 599_00 : 499_00), bank: ['Fritid', 'Abonnementer'], cls: exp(C.cloud) });
      if (m === 3) add(A.loen, { date: d(2), text: 'Betalingsservice Tryghed Forsikring bil', amount: -[5_640, 5_940, 6_180, 6_420, 6_690][yi] * 100, bank: ['Transport', 'Forsikring'], cls: exp(C.bilforsikring) });
      if (m === 1 || m === 7) add(A.loen, { date: d(20), text: 'Motorstyrelsen ejerafgift', amount: -1_380_00, bank: ['Transport', 'Afgifter'], cls: exp(C.bilforsikring) });

      // --- Opsparing, investering og billån
      const save = [3_000, 3_500, 3_000, 4_000, 4_500][yi] * 100;
      add(A.loen, { date: d(10), text: 'Overførsel til Opsparing', amount: -save, bank: ['Overførsler', 'Egne konti'] });
      add(A.ops, { date: d(10), text: 'Overførsel fra Lønkonto', amount: save, bank: ['Overførsler', 'Egne konti'] });
      if (ym >= '2023-02') {
        const invest = (y >= 2025 ? 2_000 : 1_500) * 100;
        add(A.loen, { date: d(26), text: 'Overførsel til Investeringskonto', amount: -invest, bank: ['Overførsler', 'Egne konti'] });
        add(A.inv, { date: d(27), text: 'Indbetaling fra Lønkonto', amount: invest, bank: ['', ''] });
        // Køb hver anden måned (kurtage 29 kr.), resten står som kontanter til næste køb.
        if (m % 2 === 0) {
          const gross = invest * 2 - 29_00 - (ym === '2023-02' ? invest : 0);
          const date = d(28);
          add(A.inv, { date, text: 'Køb Indeksfond Global Akk', amount: -(gross + 29_00), fee: 29_00, bank: ['', ''] });
          depotBuys.push({ date, amount: gross });
        }
        if (m === 3 && y >= 2024) add(A.inv, { date: d(15), text: 'Udbytte Højrente Obligationer', amount: [0, 0, 410, 560, 690][yi] * 100, bank: ['', ''], cls: inc(C.afkast) });
      }
      if (loan > 0) {
        const interest = Math.round(loan * loanRate / 12);
        const pay = Math.min(2_100_00, loan + interest);
        loan = loan + interest - pay;
        add(A.loen, { date: d(15), text: 'Afdrag billån Bilfinans', amount: -pay, bank: ['Overførsler', 'Lån'] });
        loanPayments.push({ date: d(15), amount: pay });
      }
      if (m % 3 === 0) add(A.ops, { date: d(lastDay(y, m)), text: 'Rente', amount: [0, 85, 160, 175, 150][yi] * 100 + (1 + Math.round(r() * 40)) * 100, bank: ['Indkomst', 'Renter'], cls: inc(C.afkast) });

      // --- Dagligvarer, transport, café
      const xmas = m === 12;
      for (let w = 0; w < 4; w++) {
        const day = d(3 + w * 7);
        const shop = w % 2 === 0 ? 'Købmand Hansen' : 'Superbilligt';
        add(A.loen, { date: day, text: `Kortkøb ${shop} ${short(day)}`, amount: -between(480 + yi * 25, (xmas ? 1_400 : 960) + yi * 30), bank: ['Dagligvarer', 'Supermarked'] });
      }
      for (const day of [6, 15, 23, 27]) add(A.loen, { date: d(day), text: `Kortkøb Superbilligt ${short(d(day))}`, amount: -between(90, 260), bank: ['Dagligvarer', 'Supermarked'] });
      if (r() < 0.6) add(A.loen, { date: d(25), text: `Webshoppen Kurven ordre ${y}${pad(m)}`, amount: -between(250, 1_300), bank: ['Shopping', 'Online'], cls: exp(C.diverseUd) });
      if (r() < 0.5) add(A.loen, { date: d(20), text: `Kortkøb Biografen Lyset ${short(d(20))}`, amount: -between(120, 260), bank: ['Fritid', 'Underholdning'], cls: exp(C.oplevelser) });
      for (const day of [2, 9, 16, 23]) add(A.loen, { date: d(day), text: `Kortkøb Byens Bageri ${short(d(day))}`, amount: -between(45, 110), bank: ['Dagligvarer', 'Bager'], cls: exp(C.dagligvarer) });
      if (m % 2 === 1) add(A.loen, { date: d(17), text: `Frisør Saks & Co ${short(d(17))}`, amount: -between(320, 420), bank: ['Personlig pleje', 'Frisør'], cls: exp(C.diverseUd) });
      add(A.loen, { date: d(29), text: `Kortkøb Vinbaren Krogen ${short(d(29))}`, amount: -between(280, 760), bank: ['Mad og drikke', 'Restaurant'], cls: exp(C.restaurant) });
      add(A.loen, { date: d(26), text: `Kortkøb Café Solsikke ${short(d(26))}`, amount: -between(60, 190), bank: ['Mad og drikke', 'Café'], cls: exp(C.cafe) });
      add(A.loen, { date: d(12), text: `Kortkøb Tankstation Vest ${short(d(12))}`, amount: -between(330, 640), bank: ['Transport', 'Brændstof'], cls: exp(C.braendstof) });
      if (m % 2 === 0) add(A.loen, { date: d(21), text: `Rejsekort optankning ${short(d(21))}`, amount: -between(150, 300), bank: ['Transport', 'Offentlig transport'], cls: exp(C.offentlig) });
      add(A.loen, { date: d(18), text: `Kortkøb Café Solsikke ${short(d(18))}`, amount: -between(55, 160), bank: ['Mad og drikke', 'Café'], cls: exp(C.cafe) });
      if (m % 2 === 1) add(A.loen, { date: d(24), text: `Kortkøb Pizzeria Romano ${short(d(24))}`, amount: -between(140, 260), bank: ['Mad og drikke', 'Fastfood'], cls: exp(C.takeaway) });
      if (r() < 0.35) add(A.loen, { date: d(16), text: `Apoteket Torvet ${short(d(16))}`, amount: -between(60, 240), bank: ['Sundhed', 'Apotek'], cls: exp(C.sundhed) });
      if ([1, 4, 9].includes(m)) add(A.loen, { date: d(13), text: `Kortkøb Tøjhuset ${short(d(13))}`, amount: -between(350, 1_100), bank: ['Shopping', 'Tøj'], cls: exp(C.toej) });
      if (m === 10) add(A.loen, { date: d(22), text: 'Tandlægerne i Byen', amount: -between(650, 1_150), bank: ['Sundhed', 'Tandlæge'], cls: exp(C.sundhed) });

      // --- Jonas: middage og koncerter, hvor jeg lægger ud, og han betaler sin halvdel tilbage
      if (m % 4 === 2) {
        const total = between(800, 1_400) & ~1;
        const half = total / 2;
        const concert = m === 6;
        const what = concert ? 'Billetlugen koncert' : 'Restaurant Havnehuset';
        const date = d(14);
        add(A.loen, { date, text: `Kortkøb ${what} ${short(date)}`, amount: -total, bank: concert ? ['Fritid', 'Underholdning'] : ['Mad og drikke', 'Restaurant'],
          splits: [{ ...exp(concert ? C.oplevelser : C.restaurant), amount: -half }, { ...to(A.jonas), amount: -half, note: 'Jonas’ halvdel' }] });
        // I 2026 mangler han at betale den seneste tilbage.
        if (!(y === 2026 && m === 10)) add(A.loen, { date: addDays(date, 2 + Math.floor(r() * 9)), text: 'MobilePay Jonas Lind', amount: half, bank: ['Overførsler', 'MobilePay'], cls: to(A.jonas), note: concert ? 'Koncert' : 'Middag' });
      }
    }
  }

  // --- Engangsting, der gør månederne forskellige (og giver månedsdetaljen noget at forklare)
  const one = (acc: string, row: Row) => add(acc, row);
  one(A.loen, { date: '2022-01-14', text: 'MobilePay Jonas Lind', amount: 200_00, bank: ['Overførsler', 'MobilePay'], cls: to(A.jonas), note: 'Koncertbilletten fra december' });
  one(A.loen, { date: '2022-07-08', text: 'Feriehus Klitten ophold', amount: -4_650_00, bank: ['Fritid', 'Rejser'], cls: exp(C.rejser) });
  one(A.loen, { date: '2022-07-08', text: 'Færgeselskabet Bølgen billetter', amount: -1_240_00, bank: ['Fritid', 'Rejser'], cls: exp(C.rejser) });
  one(A.loen, { date: '2023-07-03', text: 'Nordfly billetter Lissabon', amount: -3_380_00, bank: ['Fritid', 'Rejser'], cls: exp(C.rejser) });
  one(A.loen, { date: '2023-07-12', text: 'Hotel Azulejo Lissabon', amount: -5_120_00, bank: ['Fritid', 'Rejser'], cls: exp(C.rejser) });
  one(A.loen, { date: '2023-09-19', text: 'Autoværkstedet Gnisten', amount: -4_800_00, bank: ['Transport', 'Værksted'], cls: exp(C.vaerksted), memo: 'Ny kobling' });
  one(A.loen, { date: '2023-11-24', text: 'Elektronikhuset Black Friday', amount: -9_999_00, bank: ['Shopping', 'Elektronik'], cls: exp(C.elektronik), memo: 'Ny bærbar' });
  one(A.loen, { date: '2024-07-10', text: 'Togrejsen Europa Interrail', amount: -3_990_00, bank: ['Fritid', 'Rejser'], cls: exp(C.rejser) });
  one(A.loen, { date: '2024-07-16', text: 'Pensione Lucia Firenze', amount: -4_260_00, bank: ['Fritid', 'Rejser'], cls: exp(C.rejser) });
  one(A.loen, { date: '2024-04-02', text: 'Flyttefirmaet Rask', amount: -3_450_00, bank: ['Bolig', 'Øvrige'], cls: exp(C.diverseUd), memo: 'Flytning til Kastanjen' });
  one(A.loen, { date: '2024-04-06', text: 'Kortkøb Møbelladen Plads', amount: -6_780_00, bank: ['Bolig', 'Inventar'], cls: exp(C.diverseUd) });
  one(A.loen, { date: '2025-05-21', text: 'Autoværkstedet Gnisten', amount: -7_250_00, bank: ['Transport', 'Værksted'], cls: exp(C.vaerksted), memo: 'Tandrem og bremser' });
  one(A.loen, { date: '2025-08-06', text: 'Færgeselskabet Bølgen Bornholm', amount: -1_840_00, bank: ['Fritid', 'Rejser'], cls: exp(C.rejser) });
  one(A.loen, { date: '2025-08-07', text: 'Sommerhusudlejning Østersøen', amount: -5_600_00, bank: ['Fritid', 'Rejser'], cls: exp(C.rejser) });
  one(A.loen, { date: '2026-02-11', text: 'Kortkøb Sportsbutikken Fjeld', amount: -2_340_00, bank: ['Fritid', 'Sport'], cls: exp(C.hobby), memo: 'Klatresko og sele' });
  one(A.loen, { date: '2026-04-11', text: 'Tandlægerne i Byen', amount: -2_850_00, bank: ['Sundhed', 'Tandlæge'], cls: exp(C.sundhed), memo: 'Krone' });
  for (const y of YEARS) {
    if (`${y}-12-18` > SHOWCASE_LAST_DAY) continue;
    one(A.loen, { date: `${y}-12-14`, text: `Kortkøb Legetøjsbutikken Pip ${y}`, amount: -between(600, 1_100), bank: ['Shopping', 'Gaver'], cls: exp(C.gaveUd) });
    one(A.loen, { date: `${y}-12-18`, text: `Kortkøb Boghandlen Ordet ${y}`, amount: -between(350, 700), bank: ['Shopping', 'Gaver'], cls: exp(C.gaveUd) });
    one(A.loen, { date: `${y}-12-24`, text: 'MobilePay Faster Grete', amount: 500_00, bank: ['Overførsler', 'MobilePay'], cls: inc(C.gaveInd), note: 'Glædelig jul' });
  }
  for (const y of YEARS) one(A.loen, { date: `${y}-05-03`, text: 'MobilePay Mor', amount: 1_000_00, bank: ['Overførsler', 'MobilePay'], cls: inc(C.gaveInd), note: 'Tillykke' });

  // Køb med opdeling: storindkøb, hvor noget var tøj.
  one(A.loen, { date: '2025-11-29', text: 'Kortkøb Varehuset Bilka 29.11', amount: -1_486_00, bank: ['Dagligvarer', 'Supermarked'],
    splits: [{ ...exp(C.dagligvarer), amount: -887_00 }, { ...exp(C.toej), amount: -599_00, note: 'Vinterjakke' }] });
  // Et køb og en refundering, der "hører sammen" (byttet – fik pengene igen).
  one(A.loen, { date: '2025-01-09', text: 'Kortkøb Tøjhuset 09.01', amount: -899_00, bank: ['Shopping', 'Tøj'], cls: exp(C.toej), link: 'lnk-toej' });
  one(A.loen, { date: '2025-01-20', text: 'Tøjhuset refundering', amount: 899_00, bank: ['Shopping', 'Tøj'], cls: exp(C.toej), link: 'lnk-toej' });

  // Flytningen i 2024: nyt depositum ud, det gamle tilbage (minus istandsættelse).
  one(A.ops, { date: '2024-03-15', text: 'Overførsel Boligforeningen Kastanjen depositum', amount: -25_350_00, bank: ['Bolig', 'Depositum'], cls: to(A.depositum) });
  one(A.ops, { date: '2024-06-20', text: 'Ejendomsselskabet Søndergade depositum retur', amount: 19_800_00, bank: ['Bolig', 'Depositum'], cls: to(A.depositum) });

  // Den forsinkede overførsel: sendt nytårsaften 2025, landet 2. januar 2026 (penge undervejs).
  one(A.loen, { date: '2025-12-31', text: 'Overførsel til Opsparing nytår', amount: -6_000_00, bank: ['Overførsler', 'Egne konti'] });
  one(A.ops, { date: '2026-01-02', text: 'Overførsel fra Lønkonto nytår', amount: 6_000_00, bank: ['Overførsler', 'Egne konti'] });

  // Sommerhus med vennerne i 2026: jeg lægger ud for alle tre, Ida og Sara betaler hver deres del tilbage.
  one(A.loen, { date: '2026-07-04', text: 'Sommerhusudlejning Klitten 3 nætter', amount: -6_300_00, bank: ['Fritid', 'Rejser'],
    splits: [{ ...exp(C.rejser), amount: -2_100_00, note: 'Min del' }, { ...to(A.venner), amount: -4_200_00, note: 'Ida og Saras del' }] });
  one(A.loen, { date: '2026-07-06', text: 'MobilePay Ida Krogh', amount: 2_100_00, bank: ['Overførsler', 'MobilePay'], cls: to(A.venner), note: 'Sommerhus' });
  one(A.loen, { date: '2026-07-09', text: 'MobilePay Sara Holt', amount: 2_100_00, bank: ['Overførsler', 'MobilePay'], cls: to(A.venner), note: 'Sommerhus 🏖' });

  // Japan-opsparingen: flyttet til opsparingen ved siden af den faste overførsel.
  one(A.loen, { date: '2026-06-30', text: 'Overførsel til Opsparing Japan', amount: -5_000_00, bank: ['Overførsler', 'Egne konti'] });
  one(A.ops, { date: '2026-06-30', text: 'Overførsel fra Lønkonto Japan', amount: 5_000_00, bank: ['Overførsler', 'Egne konti'] });

  // Ugerne, der ikke er gennemgået endnu (efter 31. oktober 2026): bl.a. en overførsel til en konto, der ikke er importeret,
  // og et par nye ting uden bankkategori.
  one(A.loen, { date: '2026-11-12', text: 'Overførsel til Feriekonto', amount: -2_500_00, bank: ['Overførsler', 'Egne konti'] });
  one(A.loen, { date: '2026-11-17', text: 'Kortkøb Elektronikhuset 17.11', amount: -1_299_00, bank: ['Shopping', 'Elektronik'] });
  one(A.loen, { date: '2026-11-22', text: 'Kortkøb Billetnet Juleshow 22.11', amount: -780_00, bank: ['', ''] });
  one(A.loen, { date: '2026-11-28', text: 'MobilePay Sara Holt', amount: -150_00, bank: ['Overførsler', 'MobilePay'] });
  one(A.loen, { date: '2026-12-02', text: 'Kortkøb Juletræssalg Gården', amount: -350_00, bank: ['', ''] });

  // ------------------------------------------------------------------ data
  const data: AppData = {
    ...emptyData(),
    accountTypes: [
      { id: 'type-bank', name: 'Bankkonti' },
      { id: 'type-inv', name: 'Investeringer' },
      { id: 'type-ting', name: 'Ting og depositum' },
      { id: 'type-loan', name: 'Lån' },
      { id: 'type-people', name: 'Personer' },
    ],
    accounts: accounts(),
    categories: categories(),
  };
  data.settings.bookStart = '2021-12-31';
  data.settings.bookStartSet = true;
  data.settings.accountsConfirmed = true;

  // Regler (en avanceret funktion): de faste ting kategoriseres af sig selv – også i de uger, der ikke er gennemgået.
  data.settings.rulesEnabled = true;
  const rule = (id: string, text: string, then: Classification, sign: 'in' | 'out', splits?: Rule['splits']): Rule =>
    ({ id, pattern: normalizeText(text), match: 'contains', sign, then, splits, createdAt: '2022-02-01T10:00:00.000Z' });
  data.rules = [
    rule('rule-loen', 'Løn Nordlys Design', inc(C.lonFast), 'in'),
    rule('rule-husleje', 'Husleje', exp(C.husleje), 'out'),
    rule('rule-streamio', 'Streamio', exp(C.streaming), 'out'),
    rule('rule-koebmand', 'Købmand Hansen', exp(C.dagligvarer), 'out'),
    rule('rule-superbilligt', 'Superbilligt', exp(C.dagligvarer), 'out'),
    rule('rule-billaan', 'Afdrag billån', to(A.billaan), 'out'),
  ];
  data.bankMap = {
    'Overførsler|Egne konti': { type: 'internal' },
    'Mad og drikke|Restaurant': { type: 'expense', categoryId: C.restaurant },
  };

  const IMPORTED = '2026-12-08T19:30:00.000Z';
  const byKey = new Map<string, Row[]>();
  const txOf = (accountId: string, list: Row[], fileName: string, build: (rows: Row[], opening: number) => { csv: string; closing: number }, opening: number) => {
    const { csv, closing } = build(list, opening);
    const sheet = parseCsv(csv);
    const mapping = guessMapping(sheet);
    if (!isCompleteMapping(mapping)) throw new Error(`demo: kolonner i ${fileName}`);
    data.importProfiles[sheet.headerSignature] = mapping;
    const txs = buildTxs(sheet, mapping, accountId).txs.map((t) => ({ ...t, importedAt: IMPORTED }));
    data.imports.push({ id: `imp-${accountId}-${fileName}`, fileName, accountId, importedAt: IMPORTED, txIds: txs.map((t) => t.id),
      from: list[0]?.date.slice(0, 4) + '-01-01', to: list[0]?.date.slice(0, 4) === '2026' ? SHOWCASE_LAST_DAY : list[0]?.date.slice(0, 4) + '-12-31' });
    for (const row of list) {
      const k = `${accountId}|${row.date}|${row.text}|${row.amount}`;
      byKey.set(k, [...(byKey.get(k) ?? []), row]);
    }
    return { txs, closing };
  };

  const openings: Record<string, number> = { [A.loen]: 9_800_00, [A.ops]: 48_000_00, [A.inv]: 0 };
  const files: Record<string, [string, typeof bankCsv]> = {
    [A.loen]: ['lonkonto', bankCsv], [A.ops]: ['opsparing', bankCsv], [A.inv]: ['depotbanken-investeringskonto', brokerCsv],
  };
  const allTxs: Tx[] = [];
  for (const acc of [A.loen, A.ops, A.inv]) {
    let bal = openings[acc];
    const sorted = [...rows[acc]].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const y of YEARS) {
      const list = sorted.filter((x) => x.date.startsWith(String(y)));
      if (!list.length) continue;
      const [name, build] = files[acc];
      const res = txOf(acc, list, `${name}-${y}.csv`, build, bal);
      bal = res.closing;
      allTxs.push(...res.txs);
    }
  }

  // Brugerens afgørelser – kun på det, der er gennemgået (til og med oktober 2026).
  const usedRows = new Map<string, number>();
  data.txs = allTxs.map((t) => {
    const k = `${t.accountId}|${t.date}|${t.text}|${t.amount}`;
    const i = usedRows.get(k) ?? 0;
    usedRows.set(k, i + 1);
    const row = byKey.get(k)?.[i];
    if (!row) return t;
    const out: Tx = { ...t };
    if (row.memo) out.memo = row.memo;
    if (row.link) out.link = row.link;
    if (t.date <= REVIEWED_UNTIL) {
      if (row.splits) out.splits = row.splits;
      else if (row.cls) out.manual = row.cls;
    }
    return out;
  });

  // 2026: lønnen er opdelt efter lønsedlerne – løn før skat, AM-bidrag, A-skat og ATP (så Regnskab kan vise brutto eller netto).
  data.txs = data.txs.map((t) => {
    if (!t.text.startsWith('Løn Nordlys') || t.date < '2026-01-01' || t.date > REVIEWED_UNTIL) return t;
    const atp = 99_00, fradrag = 4_300_00;
    // Find lønnen før skat, der giver det udbetalte (AM 8 %, trækprocent 38 %, afrundet til hele kroner).
    const net = (g: number) => { const am = Math.round((g - atp) * 0.08 / 100) * 100; const sk = Math.round((g - atp - am - fradrag) * 0.38 / 100) * 100; return { am, sk, n: g - atp - am - sk }; };
    let lo = t.amount, hi = t.amount * 3;
    while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (net(mid).n < t.amount) lo = mid; else hi = mid; }
    const { am, sk, n } = net(hi);
    const gross = hi - (n - t.amount);
    return { ...t, splits: [
      { type: 'income', categoryId: C.lonFast, amount: gross },
      { type: 'expense', categoryId: C.amBidrag, amount: -am },
      { type: 'expense', categoryId: C.aSkat, amount: -sk },
      { type: 'expense', categoryId: C.atp, amount: -atp },
    ] };
  });

  // Kurtage: handlerne til og med 2025 er opdelt i købspris (til depotet) og kurtage. Dem fra 2026 venter på "Opdel kurtage…".
  data.txs = data.txs.map((t) => {
    if (t.accountId !== A.inv || !t.trade) return t;
    if (t.date >= '2026-01-01') return { ...t, manual: to(A.depot) };
    return { ...t, splits: [{ ...to(A.depot), amount: -t.trade.gross }, { ...exp(C.kurtage), amount: -t.trade.fee, note: 'Kurtage' }] };
  });

  // ------------------------------------------------------------------ værdiposter
  const vals: Valuation[] = [];
  const val = (accountId: string, date: string, value: number, note?: string) => vals.push({ id: `v-${accountId}-${date}`, accountId, date, value, adjustments: [], ...(note ? { note } : {}) });
  const ends = ['2021-12-31', ...YEARS.flatMap((y) => [`${y}-06-30`, `${y}-12-31`])].filter((d) => d <= '2026-11-30');
  ends.push('2026-11-30');

  // Aktiedepot: køb + et afkast, der svinger fra år til år.
  const yearly: Record<number, number> = { 2023: 0.14, 2024: 0.18, 2025: 0.09, 2026: 0.07 };
  let depot = 0;
  let prev = '2021-12-31';
  for (const end of ends) {
    for (const b of depotBuys) if (b.date > prev && b.date <= end) depot += b.amount;
    const months = (Number(end.slice(0, 4)) - Number(prev.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(prev.slice(5, 7));
    depot = Math.round(depot * Math.pow(1 + (yearly[Number(end.slice(0, 4))] ?? 0), months / 12) / 100) * 100;
    val(A.depot, end, depot);
    prev = end;
  }
  // Billån: restgælden efter afdragene (renten er forskellen) – betalt ud i 2026.
  let rest = 98_000_00;
  prev = '2021-12-31';
  val(A.billaan, prev, -rest);
  for (const end of ends.slice(1)) {
    for (const p of loanPayments) if (p.date > prev && p.date <= end) rest = rest + Math.round(rest * loanRate / 12) - p.amount;
    if (rest < 0) rest = 0;
    val(A.billaan, end, -rest, rest === 0 && end.startsWith('2026') ? 'Betalt ud 🎉' : undefined);
    prev = end;
    if (rest === 0) break;
  }
  // Bilen taber værdi.
  [165_000, 151_000, 138_000, 126_000, 115_000, 106_000].forEach((v, i) => val(A.bil, i === 5 ? '2026-11-30' : `${2021 + i}-12-31`, v * 100, i === 0 ? 'Bilbasen-pris' : undefined));
  data.valuations = vals;

  // Åbningsposter: Jonas skylder for en koncertbillet, og depositum på den gamle lejlighed.
  data.openItems = [
    { id: 'oi-jonas', date: '2021-12-31', counterparty: 'Jonas skylder mig', accountId: A.jonas, amount: 200_00, note: 'Koncertbillet fra december' },
    { id: 'oi-depositum', date: '2021-12-31', counterparty: 'Depositum lejlighed', accountId: A.depositum, amount: 21_600_00, note: 'Depositum Søndergade' },
    // Udlejer beholdt 1.800 kr. til istandsættelse – afskrevet som en udgift.
    { id: 'oi-istand', date: '2024-06-20', counterparty: 'Depositum lejlighed', accountId: A.depositum, amount: -1_800_00, categoryId: C.istand, note: 'Istandsættelse ved fraflytning' },
  ];
  data.linkGroups = { 'lnk-toej': { accepted: 0, note: 'Byttet – fik pengene igen' } };

  // ------------------------------------------------------------------ financial statements
  const ids = data.accounts.map((a) => a.id);
  data.periods = YEARS.map((y, i): Period => ({
    id: `p-${y}`, name: String(y), start: `${y}-01-01`, end: `${y}-12-31`, accountIds: ids,
    compareToId: i ? `p-${y - 1}` : undefined,
    settle: y === 2026 ? [A.jonas, A.venner] : [A.jonas],
    ...(y < 2026 ? { balanceConfirmed: true } : {}),
  }));
  data.accounts = data.accounts.map((a) =>
    a.id === A.billaan ? { ...a, notes: Object.fromEntries(YEARS.map((y) => [`p-${y}`, y === 2026 ? 'Fast rente 4,9 % – sidste afdrag i 2026' : 'Fast rente 4,9 %'])) }
    : a.id === A.depot ? { ...a, notes: { 'p-2026': 'Værdi fra Depotbanken pr. 30.11.' } }
    : a.id === A.depositum ? { ...a, notes: { 'p-2024': 'Flyttede 1. april – nyt depositum til Kastanjen' } }
    : a);

  // ------------------------------------------------------------------ dagligt budget og mål
  data.budget = {
    subscriptions: [{ id: 'sub-lydbog', name: 'Ørebog lydbøger', amount: 1_188_00, cadence: 'yearly', anchor: '2026-02-15', note: 'Betales med kreditkort – ikke i bankdata' }],
    dismissed: [],
  };
  data.goals = goals();

  // Afstemning af "Jonas skylder mig": hvert udlæg er parret med hans tilbagebetaling (den seneste i 2026 mangler).
  const { ledger } = buildEngine(data);
  let out = data;
  for (const p of data.periods) {
    for (const [a, b] of settleState(out, ledger, A.jonas, p).suggestions) out = pairItems(out, A.jonas, [a.key, b.key]);
  }
  // Sommerhuset: ét udlæg og to tilbagebetalinger hører sammen.
  const venner = settleState(out, ledger, A.venner, data.periods.find((p) => p.id === 'p-2026'));
  out = pairItems(out, A.venner, venner.items.map((i) => i.key));
  // Fundne "abonnementer", der ikke er det (fx juleindkøb hvert år) – sagt fra på siden Abonnementer.
  const e2 = buildEngine(out);
  const notSubs = /købmand|superbilligt|billetlugen|boghandlen|tøjhuset|tandlæge|legetøj|café|webshoppen|bageri|frisør|vinbaren/i;
  out.budget = { ...out.budget!, dismissed: detectSubscriptions(out, e2.resolved).filter((x) => notSubs.test(x.name)).map((x) => x.key) };
  return out;
}

function goals(): Goal[] {
  const at = '2026-06-30T12:00:00.000Z';
  return [
    { id: 'goal-buffer', name: 'Buffer på tre måneders udgifter', kind: 'buffer', target: 60_000_00, saved: 45_000_00, priority: 1, createdAt: at, note: 'Står på opsparingen' },
    { id: 'goal-japan', name: 'Japan i efteråret 2027', kind: 'travel', target: 33_400_00, saved: 14_500_00, deadline: '2027-09-01', monthly: 2_000_00, priority: 2, createdAt: at,
      costs: [
        { id: 'c-fly', label: 'Fly', amount: 9_800_00 },
        { id: 'c-hotel', label: 'Hoteller og ryokan', amount: 12_000_00 },
        { id: 'c-tog', label: 'Japan Rail Pass', amount: 3_600_00 },
        { id: 'c-mad', label: 'Mad og oplevelser', amount: 8_000_00 },
      ] },
    { id: 'goal-cykel', name: 'Ny racercykel', kind: 'other', target: 12_000_00, saved: 2_000_00, deadline: '2027-04-01', priority: 3, createdAt: at },
    { id: 'goal-bolig', name: 'Udbetaling til egen lejlighed', kind: 'home', target: 250_000_00, saved: 60_000_00, deadline: '2030-12-31', priority: 2, createdAt: at },
  ];
}
