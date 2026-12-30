/**
 * Skat af værdipapirer: hvilken slags papir det er (aktie, ETF, investeringsforening …) og hvilken slags konto det ligger
 * på (frit depot, aktiesparekonto, pension, børneopsparing) afgør, hvordan gevinsten beskattes.
 *
 * - Frit depot: aktier og udloddende investeringsforeninger beskattes ved salg (realisation) som aktieindkomst.
 *   ETF'er og akkumulerende foreninger beskattes af årets værdistigning (lager) – aktieindkomst, hvis papiret er på Skats
 *   positivliste (aktiebaseret), ellers kapitalindkomst. Obligationer: kapitalindkomst ved salg.
 * - Aktiesparekonto: 17 % af årets værdistigning (lager) – trækkes af banken på kontoen, ikke på årsopgørelsen.
 * - Pension: 15,3 % pensionsafkastskat (PAL) – trækkes af banken. Børneopsparing: skattefri.
 * Alt er vejledende – din banks/Nordnets skatterapport er facit. Gennemsnitsmetoden bruges ved salg.
 */
import { addDays } from './util';
import { priceAt, qtyAt, tradeCost } from './prices';
import type { Account, AppData, Holding } from './types';

export type DepotType = 'frit' | 'ask' | 'pension' | 'boern';
export type PaperType = 'aktie' | 'etf' | 'etfKapital' | 'forening' | 'foreningAkk' | 'obligation';

export const DEPOT_LABEL: Record<DepotType, string> = { frit: 'Frit depot', ask: 'Aktiesparekonto', pension: 'Pension', boern: 'Børneopsparing' };
export const DEPOT_HINT: Record<DepotType, string> = {
  frit: 'Almindeligt depot – gevinst beskattes på din årsopgørelse',
  ask: '17 % af årets værdistigning – banken trækker skatten på kontoen',
  pension: '15,3 % pensionsafkastskat – banken trækker den. Ikke på din årsopgørelse',
  boern: 'Skattefri, så længe den er bundet',
};
export const PAPER_LABEL: Record<PaperType, string> = {
  aktie: 'Aktie', etf: 'ETF (positivlisten)', etfKapital: 'ETF (ikke positivlisten)', forening: 'Investeringsforening (udloddende)',
  foreningAkk: 'Investeringsforening (akkumulerende)', obligation: 'Obligation',
};
export const PAPER_HINT: Record<PaperType, string> = {
  aktie: 'Beskattes, når du sælger – aktieindkomst',
  etf: 'Aktiebaseret ETF på Skats positivliste – beskattes af årets stigning, aktieindkomst',
  etfKapital: 'ETF, der ikke er aktiebaseret/på positivlisten – beskattes af årets stigning, kapitalindkomst',
  forening: 'Dansk udloddende forening – beskattes, når du sælger (og af udbyttet), aktieindkomst',
  foreningAkk: 'Akkumulerende forening – beskattes af årets stigning, aktieindkomst (kapitalindkomst, hvis obligationsbaseret)',
  obligation: 'Beskattes, når du sælger – kapitalindkomst',
};

export const ASK_RATE = 0.17;
export const PAL_RATE = 0.153;
/** Værdigrænse for indskud på aktiesparekonto (kr.). Kilde: Skatteministeriet. */
export const ASK_LIMIT: Record<number, number> = { 2025: 166_200, 2026: 174_200, 2027: 179_300 };
export const askLimit = (year: number) => ASK_LIMIT[year] ?? ASK_LIMIT[Math.max(...Object.keys(ASK_LIMIT).map(Number).filter((y) => y <= year), 2025)];

export const isLager = (t: PaperType) => t === 'etf' || t === 'etfKapital' || t === 'foreningAkk';
export const isKapital = (t: PaperType) => t === 'etfKapital' || t === 'obligation';

/** Gæt kontotypen ud fra navnet. */
export function guessDepotType(a: Pick<Account, 'name'>): DepotType {
  const n = a.name.toLowerCase();
  if (/aktiesparekonto|\bask\b/.test(n)) return 'ask';
  if (/pension|rate|livrente|alderssparing|aldersopsparing/.test(n)) return 'pension';
  if (/børneopsparing|boerneopsparing/.test(n)) return 'boern';
  return 'frit';
}
export const depotTypeOf = (a: Account): DepotType => a.depotType ?? guessDepotType(a);

/** Gæt papirtypen ud fra navnet (fra kurserne eller eksporten). */
export function guessPaperType(name: string): PaperType {
  const n = name.toLowerCase();
  if (/obligation|bond|stat(s)?gæld|realkredit/.test(n) && !/etf|ucits/.test(n)) return 'obligation';
  if (/\betf\b|ucits|ishares|vanguard|xtrackers|spdr|amundi|lyxor|invesco|wisdomtree|vaneck/.test(n)) return /bond|obligation|treasury|aggregate|govt|corporate/.test(n) ? 'etfKapital' : 'etf';
  if (/\binvest\b|sparinvest|danske invest|nordea invest|bankinvest|maj invest|jyske invest|syd ?invest|lån & spar invest|c ?worldwide|nykredit invest|velliv invest|\bkl\b|\bklasse\b|indeks|index|akk/.test(n)) return /\bakk|akkumul/.test(n) ? 'foreningAkk' : 'forening';
  return 'aktie';
}

const paperName = (d: AppData, h: Holding) => d.prices?.[h.symbol]?.name ?? h.name ?? h.symbol;
export const paperTypeOf = (d: AppData, h: Holding): PaperType => h.paperType ?? guessPaperType(paperName(d, h));

export interface PaperYear {
  holding: Holding;
  name: string;
  type: PaperType;
  guessed: boolean;
  /** lager: årets værdistigning (inkl. salg) · realisation: realiseret gevinst/tab ved salg i året. */
  method: 'lager' | 'realisation';
  gain: number;
  /** Urealiseret gevinst (kun realisation – beskattes først ved salg). */
  unrealized?: number;
  /** Mangler kurser til at regne det ud. */
  missing: boolean;
}

export interface DepotYear {
  account: Account;
  type: DepotType;
  guessed: boolean;
  papers: PaperYear[];
  /** Frit depot: aktie- og kapitalindkomst. */
  aktie: number;
  kapital: number;
  /** Aktiesparekonto: årets stigning og skatten (17 %) · pension: PAL-skat. */
  lagerGain: number;
  bankTax: number;
  /** Aktiesparekonto: indskud (køb − salg) i alt – mod værdigrænsen. */
  deposits?: number;
}

const valueAt = (d: AppData, h: Holding, date: string) => {
  const q = qtyAt(h, date);
  if (!q) return 0;
  const p = priceAt(d.prices?.[h.symbol], date);
  return p ? Math.round(q * p.price) : undefined;
};

/** Gennemsnitsmetoden: realiseret gevinst ved salg i året og urealiseret gevinst ved årets udgang. */
function realised(d: AppData, h: Holding, year: number, end: string): { gain: number; unrealized?: number; missing: boolean } {
  let qty = 0, cost = 0, gain = 0, missing = false;
  for (const c of [...h.changes].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    if (c.date > end) break;
    const amt = Math.abs(tradeCost(d, h, c));
    if (!amt) missing = true;
    if (c.qty > 0) { qty += c.qty; cost += amt; continue; }
    const sold = Math.min(-c.qty, qty);
    const basis = qty ? cost * (sold / qty) : 0;
    if (c.date.slice(0, 4) === String(year)) gain += amt - basis;
    qty -= sold; cost -= basis;
  }
  const v = valueAt(d, h, end);
  return { gain: Math.round(gain), unrealized: v === undefined ? undefined : Math.round(v - cost), missing };
}

/** Lager: værdi ved årets udgang − værdi ved årets start − køb + salg i året. */
function lager(d: AppData, h: Holding, year: number, end: string): { gain: number; missing: boolean } {
  const start = `${year - 1}-12-31`;
  const v0 = valueAt(d, h, start), v1 = valueAt(d, h, end);
  const net = h.changes.filter((c) => c.date > start && c.date <= end).reduce((a, c) => a + tradeCost(d, h, c), 0);
  if (v0 === undefined || v1 === undefined) return { gain: 0, missing: true };
  return { gain: v1 - v0 - net, missing: false };
}

/** Skat af værdipapirer for året – pr. depot og papir. today: et igangværende år regnes til i dag. */
export function paperTaxYear(d: AppData, year: number, today: string): DepotYear[] {
  const end = `${year}-12-31` < today ? `${year}-12-31` : today;
  const out: DepotYear[] = [];
  const byDepot = new Map<string, Holding[]>();
  for (const h of d.holdings ?? []) {
    if (!h.changes.some((c) => c.date <= end)) continue;
    // Ligger posten i et depot, er det depotets kontotype, der gælder.
    const id = d.accounts.find((a) => a.id === h.accountId)?.inDepot ?? h.accountId;
    byDepot.set(id, [...(byDepot.get(id) ?? []), h]);
  }
  for (const [accId, hs] of byDepot) {
    const account = d.accounts.find((a) => a.id === accId);
    if (!account) continue;
    const type = depotTypeOf(account);
    const papers: PaperYear[] = hs.map((h) => {
      const pt = paperTypeOf(d, h);
      // På aktiesparekonto og pension beskattes alt af årets stigning.
      const useLager = type !== 'frit' || isLager(pt);
      const r = useLager ? lager(d, h, year, end) : realised(d, h, year, end);
      return { holding: h, name: paperName(d, h), type: pt, guessed: !h.paperType, method: useLager ? 'lager' : 'realisation', gain: r.gain, unrealized: (r as { unrealized?: number }).unrealized, missing: r.missing };
    });
    const sum = (f: (p: PaperYear) => boolean) => papers.filter(f).reduce((a, p) => a + p.gain, 0);
    const lagerGain = type === 'frit' ? 0 : sum(() => true);
    const deposits = type === 'ask' ? hs.reduce((a, h) => a + h.changes.filter((c) => c.date <= end).reduce((b, c) => b + tradeCost(d, h, c), 0), 0) : undefined;
    out.push({
      account, type, guessed: !account.depotType, papers,
      aktie: type === 'frit' ? sum((p) => !isKapital(p.type)) : 0,
      kapital: type === 'frit' ? sum((p) => isKapital(p.type)) : 0,
      lagerGain,
      bankTax: type === 'ask' ? Math.round(Math.max(0, lagerGain) * ASK_RATE) : type === 'pension' ? Math.round(Math.max(0, lagerGain) * PAL_RATE) : 0,
      deposits,
    });
  }
  return out;
}

/** Til skatteberegningen: aktie- og kapitalindkomst fra frie depoter. */
export function paperIncome(depots: DepotYear[]): { aktie: number; kapital: number } {
  return { aktie: depots.reduce((a, x) => a + x.aktie, 0), kapital: depots.reduce((a, x) => a + x.kapital, 0) };
}

export const yearStart = (year: number) => addDays(`${year}-01-01`, -1);
