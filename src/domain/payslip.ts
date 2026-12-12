/**
 * Aflæs en dansk lønseddel (tekst fra en PDF) – helt lokalt. Virker med de almindelige lønsystemer (fx Dataløn,
 * Danløn og Shine Salary), fordi felterne hedder stort set det samme på alle danske lønsedler:
 * A-skat, AM-bidrag, ATP, pension, til udbetaling …
 *
 * Kerneidéen: "løn før skat" = det udbetalte + alt, der er trukket (A-skat, AM-bidrag, ATP, egen pension og andre træk).
 * Skattepligtige personalegoder (fri telefon, sundhedsforsikring …) er ikke penge og tæller ikke med.
 */

import type { Account, Category, Classification } from './types';

/** Et tekstelement fra pdf.js (str + position). */
export interface TextItem { str: string; transform: number[]; width?: number }

/** Tekstelementer → linjer (samme højde = samme linje), læst fra venstre mod højre, oppefra og ned. */
export function linesFromItems(items: TextItem[]): string[] {
  const rows: { y: number; parts: { x: number; s: string }[] }[] = [];
  for (const it of items) {
    const s = it.str.replace(/\s+/g, ' ').trim();
    if (!s) continue;
    const x = it.transform[4], y = it.transform[5];
    const row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
    if (row) row.parts.push({ x, s });
    else rows.push({ y, parts: [{ x, s }] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join('  '));
}

export interface PayslipLine { label: string; amount: number }

export interface Payslip {
  /** Til udbetaling (øre, positivt). */
  net?: number;
  aSkat?: number;
  amBidrag?: number;
  /** Dit eget ATP-bidrag. */
  atp?: number;
  /** Din egen pensionsindbetaling (trukket i lønnen). */
  pensionOwn?: number;
  /** Arbejdsgiverens pensionsbidrag (ikke penge, du får – kun til orientering). */
  pensionEmployer?: number;
  /** Ferietillæg/feriepenge optjent i perioden (til orientering). */
  holiday?: number;
  /** Andre træk i nettolønnen (fx frokostordning, personaleforening). */
  other: PayslipLine[];
  /** Løn før skat: udbetalt + alle træk. */
  gross?: number;
  /** Bruttoløn, som lønsedlen selv skriver den (til kontrol), hvis den findes. */
  statedGross?: number;
  periodFrom?: string;
  periodTo?: string;
  payDate?: string;
  /** Hvilket lønsystem, det ligner (kun til visning). */
  provider?: 'Dataløn' | 'Danløn' | 'Shine Salary' | 'Visma';
  /** Det, der mangler for at kunne bruge aflæsningen. */
  missing: string[];
}

// Danske beløb: 1.234,56 · -1.234,56 · 99,00 (ikke procenter som "4,5%" eller "8,00 %").
const AMOUNT = /(^|[\s:(])(-?\d{1,3}(?:\.\d{3})*,\d{2})(?!\s*%)(?=$|[\s)])/g;
const toOre = (s: string) => {
  const neg = s.startsWith('-');
  const [i, f] = s.replace('-', '').replace(/\./g, '').split(',');
  const v = Number(i) * 100 + Number(f);
  return neg ? -v : v;
};
export function amountsIn(line: string): number[] {
  return [...line.matchAll(AMOUNT)].map((m) => toOre(m[2]));
}

/** Teksten før det første tal – uden linjenumre og lønartskoder (fx "10", "0002", "007L"). */
function niceLabel(line: string): string {
  return line
    .replace(/^\s*(\d{1,3}[A-Z]?|\d{4}|\d{3}[A-Z])\s+/, '')
    .split(/\s{2,}|\s(?=-?\d)/)[0]
    .trim();
}
const labelOf = (line: string) => niceLabel(line).toLowerCase();

const DATE = /(\d{1,2})[./-](\d{1,2})[./-](\d{4})/g;
const iso = (d: string, m: string, y: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
const datesIn = (s: string) => [...s.matchAll(DATE)].map((m) => iso(m[1], m[2], m[3]));

const IS = {
  net: /^(til udbetaling|udbetalt|udbetales|nettoløn|netto løn|overført til konto|til udbetaling i alt)/,
  aSkat: /^(indeholdt\s+)?a-skat(?!te|\s*,?\s*samlet|\s*i\s*år)(\b|$)/,
  am: /^am[- ]?bidrag(?!s)(?!,?\s*samlet)(\b|$)|^arbejdsmarkedsbidrag\b/,
  atp: /^atp/,
  atpEmployer: /(arbejdsgiver|virksomhed|firma|i alt|samlet)/,
  pension: /pension/,
  pensionOwn: /(medarbejder|egen|eget|lønmodtager)/,
  pensionEmployer: /(arbejdsgiver|virksomhed|firmabidrag|firma\s*bidrag)/,
  pensionSkip: /(overføres|i alt|samlet|for \d|grundlag)/,
  holiday: /(ferietillæg.*(opsparet|optjent)|optjent ferietillæg|feriepengeopsparing|feriepenge,? optjent)/,
  gross: /^(bruttoløn|bruttoindkomst|ferieberettiget løn|grundløn|månedsløn)\b/,
  /** Personalegoder og deres udligning – ikke penge. */
  benefit: /(udligning|værdi af|beskatning af|fri telefon|fri bil|fri internet|sundhedsforsikring|personalegode)/,
  /** Kendte træk i nettolønnen, når lønsedlen skriver trækkene uden minus. */
  otherKnown: /(frokost|madordning|kantine|personaleforening|gavekasse|fagforening|kontingent|kaffeordning|fitness)/,
  /** Linjer, der kun er grundlag eller saldi – aldrig træk. */
  info: /(grundlag|pligtig|indkomst|fradrag|timer|saldo|i alt|samlet|år til dato|optjent|opsparet|afholdt|rest|arbejdsdage)/,
};

function detectProvider(text: string): Payslip['provider'] {
  if (/dataløn/i.test(text)) return 'Dataløn';
  if (/danløn|danlon/i.test(text)) return 'Danløn';
  if (/salary\.dk|shine salary|udbetalt via salary/i.test(text)) return 'Shine Salary';
  if (/visma/i.test(text)) return 'Visma';
  return undefined;
}

export function parsePayslip(lines: string[]): Payslip {
  const L = lines.map((raw) => ({ raw, label: labelOf(raw), amounts: amountsIn(raw) }));
  const first = (pred: (l: (typeof L)[number], i: number) => boolean, from = 0) => {
    for (let i = from; i < L.length; i++) if (L[i].amounts.length && pred(L[i], i)) return i;
    return -1;
  };
  const last = (i: number) => (i >= 0 ? L[i].amounts[L[i].amounts.length - 1] : undefined);

  const iSkat = first((l) => IS.aSkat.test(l.label));
  const iAm = first((l) => IS.am.test(l.label));
  const iAtp = first((l) => IS.atp.test(l.label) && !IS.atpEmployer.test(l.label));
  const iPen = first((l) => IS.pension.test(l.label) && IS.pensionOwn.test(l.label) && !IS.pensionEmployer.test(l.label) && !IS.pensionSkip.test(l.label));
  let iPenEmp = first((l) => IS.pension.test(l.label) && IS.pensionEmployer.test(l.label) && !/i alt|samlet/.test(l.label));
  // Dataløn: "Pension overføres til …" med arbejdsgiverens del (fx "Virksomhedsprocent") på linjerne under.
  if (iPenEmp < 0) {
    const head = L.findIndex((l) => /pension.*overføres/.test(l.label));
    if (head >= 0) iPenEmp = first((l, i) => i <= head + 3 && IS.pensionEmployer.test(l.label), head + 1);
  }
  // Det udbetalte står efter skatten (en overskrift øverst med samme tal tæller ikke med).
  const iNet = first((l) => IS.net.test(l.label), Math.max(iSkat, iAm, 0));
  const iHol = first((l) => IS.holiday.test(l.label));
  const iGross = first((l) => IS.gross.test(l.label));

  const signed = (last(iSkat) ?? 0) < 0 || (last(iAm) ?? 0) < 0;
  const used = new Set([iSkat, iAm, iAtp, iPen, iNet]);
  const end = iNet >= 0 ? iNet : L.length;
  const other: PayslipLine[] = [];
  for (let i = 0; i < end; i++) {
    const l = L[i];
    if (!l.amounts.length || used.has(i) || IS.benefit.test(l.label) || IS.info.test(l.label) || IS.pension.test(l.label) || IS.atp.test(l.label)) continue;
    const v = l.amounts[l.amounts.length - 1];
    // Med fortegn: alle negative linjer er træk. Uden fortegn: kun de kendte træk.
    if ((signed && v < 0) || (!signed && IS.otherKnown.test(l.label))) other.push({ label: niceLabel(l.raw), amount: Math.abs(v) });
  }

  const abs = (v?: number) => (v === undefined ? undefined : Math.abs(v));
  const net = abs(last(iNet));
  const aSkat = abs(last(iSkat));
  const amBidrag = abs(last(iAm));
  const atp = abs(last(iAtp));
  const pensionOwn = abs(last(iPen));
  const holidayLine = iHol >= 0 ? L[iHol] : undefined;
  const holiday = holidayLine ? Math.abs(/%/.test(holidayLine.raw) ? holidayLine.amounts[holidayLine.amounts.length - 1] : holidayLine.amounts[0]) : undefined;
  const gross = net !== undefined ? net + (aSkat ?? 0) + (amBidrag ?? 0) + (atp ?? 0) + (pensionOwn ?? 0) + other.reduce((s, o) => s + o.amount, 0) : undefined;

  // Perioden og udbetalingsdagen.
  const text = lines.join('\n');
  let periodFrom: string | undefined, periodTo: string | undefined, payDate: string | undefined;
  // "01.02.2024 - 29.02.2024" (Dataløn, Shine Salary …) – ellers "Fra …" og "Til …" på hver sin linje.
  const range = text.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})\s*[-–]\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (range) { periodFrom = iso(range[1], range[2], range[3]); periodTo = iso(range[4], range[5], range[6]); }
  const fra = lines.find((s) => /\bfra\b/i.test(s) && datesIn(s).length), til = lines.find((s) => /(^|\s)til\s+\d/i.test(s));
  if (!periodFrom && fra && til) { periodFrom = datesIn(fra)[0]; periodTo = datesIn(til)[0]; }
  for (let i = 0; i < lines.length && !payDate; i++) {
    if (/udbetalingsdato|dispositionsdato|disp\.|udbetales den|betalingsdato/i.test(lines[i])) {
      const ds = datesIn(lines[i]);
      payDate = ds.length ? ds[ds.length - 1] : datesIn(lines[i + 1] ?? '')[0];
    }
  }

  const missing: string[] = [];
  if (net === undefined) missing.push('beløbet til udbetaling');
  if (aSkat === undefined) missing.push('A-skat');
  if (amBidrag === undefined) missing.push('AM-bidrag');
  return {
    net, aSkat, amBidrag, atp, pensionOwn, pensionEmployer: abs(last(iPenEmp)), holiday, other, gross,
    statedGross: abs(last(iGross)), periodFrom, periodTo, payDate, provider: detectProvider(text), missing,
  };
}

// ------------------------------------------------------------------ lønseddel → opdeling af lønnen


export interface PayslipPart { label: string; cls: Classification; amt: number }

/** Første kategori, hvis navn passer – i den rækkefølge, slagsene er nævnt (fx en udgift før en "begge veje"). */
function findCat(cats: Category[], re: RegExp, kinds: Category['kind'][]): Category | undefined {
  for (const k of kinds) {
    const hit = cats.find((c) => c.kind === k && re.test(c.name) && c.parentId) ?? cats.find((c) => c.kind === k && re.test(c.name));
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Forslag til opdeling af den indbetalte løn: resten er lønnen før skat (indtægt), og hvert træk er en del, der gik ud.
 * Kategorier vælges efter navnet, hvis du har dem (fx "Skat", "ATP", "Pension"); ellers vælger du selv i opdelingen.
 * Egen pension bliver en intern overførsel, hvis du har en pensionspost på balancen – ellers en udgift.
 */
export function payslipParts(p: Payslip, categories: Category[], accounts: Account[]): { rest: Classification; parts: PayslipPart[] } {
  const skat = findCat(categories, /skat/i, ['expense', 'both']);
  const am = findCat(categories, /am-?bidrag|arbejdsmarkedsbidrag/i, ['expense', 'both']) ?? skat;
  const atp = findCat(categories, /\batp\b/i, ['expense', 'both']) ?? findCat(categories, /pension/i, ['expense']);
  const pensionAcc = accounts.find((a) => !a.archived && a.kind !== 'bank' && /pension/i.test(a.name) && !/\batp\b/i.test(a.name));
  const pensionCat = findCat(categories, /pension/i, ['expense']);
  const lon = findCat(categories, /^(fast )?løn\b|^løn/i, ['income']);
  const exp = (categoryId?: string): Classification => ({ type: 'expense', categoryId });
  const parts: PayslipPart[] = [];
  if (p.aSkat) parts.push({ label: 'A-skat', cls: exp(skat?.id), amt: p.aSkat });
  if (p.amBidrag) parts.push({ label: 'AM-bidrag', cls: exp(am?.id), amt: p.amBidrag });
  if (p.atp) parts.push({ label: 'ATP', cls: exp(atp?.id), amt: p.atp });
  if (p.pensionOwn) parts.push({ label: 'Egen pension', cls: pensionAcc ? { type: 'internal', targetAccountId: pensionAcc.id } : exp(pensionCat?.id), amt: p.pensionOwn });
  for (const o of p.other) parts.push({ label: o.label, cls: exp(), amt: o.amount });
  return { rest: { type: 'income', categoryId: lon?.id }, parts };
}
