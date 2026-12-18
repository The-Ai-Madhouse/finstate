/**
 * Aflæs en dansk lønseddel (tekst fra en PDF) – helt lokalt. Virker med de almindelige lønsystemer (fx Dataløn,
 * Danløn og Shine Salary), fordi felterne hedder stort set det samme på alle danske lønsedler:
 * A-skat, AM-bidrag, ATP, pension, til udbetaling …
 *
 * Kerneidéen: "løn før skat" = det udbetalte + alt, der er trukket (A-skat, AM-bidrag, ATP, egen pension og andre træk).
 * Skattepligtige personalegoder (fri telefon, sundhedsforsikring …) er ikke penge og tæller ikke med.
 */

import type { Account, Category, Classification, Tx } from './types';

/** Et tekstelement fra pdf.js (str + position). */
export interface TextItem { str: string; transform: number[]; width?: number }

/** Tekstelementer → linjer (samme højde = samme linje), læst fra venstre mod højre, oppefra og ned. */
export function linesFromItems(items: TextItem[], tol = 2.5): string[] {
  const rows: { y: number; parts: { x: number; c: number; s: string }[] }[] = [];
  for (const it of items) {
    const s = it.str.replace(/\s+/g, ' ').trim();
    if (!s) continue;
    const x = it.transform[4], y = it.transform[5];
    const part = { x, c: x + (it.width ?? 0) / 2, s };
    const row = rows.find((r) => Math.abs(r.y - y) <= tol);
    if (row) row.parts.push(part);
    else rows.push({ y, parts: [part] });
  }
  rows.sort((a, b) => b.y - a.y);
  for (const r of rows) r.parts.sort((a, b) => a.x - b.x);
  dropTotalColumns(rows);
  return rows.map((r) => r.parts.map((p) => p.s).join('  ')).filter(Boolean);
}

const PERIOD_HEAD = /^(periode|perioden|i perioden|denne periode|period)$/i;
const TOTAL_HEAD = /^(samlet|samlede|år til dato|ferieår til dato|i år|akkumuleret|year to date|total i år)$/i;
const IS_AMOUNT = /^-?\d{1,3}(?:\.\d{3})*,\d{2}$/;

/**
 * Saldi nederst på lønsedlen (fx Shine Salarys "Lønsaldi" med kolonnerne "Periode" og "Samlet", Danløns "Perioden / År til
 * dato"): beløbene under "Samlet"/"År til dato" er årets totaler – ikke denne løn. De fjernes, så de aldrig kan forveksles
 * med periodens beløb (fx det udbetalte). Gælder rækkerne under overskriften, indtil der kommer en ny overskrift.
 */
function dropTotalColumns(rows: { parts: { c: number; s: string }[] }[]) {
  let periodC: number[] = [], totalC: number[] = [];
  for (const r of rows) {
    const heads = r.parts.filter((p) => PERIOD_HEAD.test(p.s) || TOTAL_HEAD.test(p.s));
    if (heads.length && !r.parts.some((p) => IS_AMOUNT.test(p.s))) {
      const t = heads.filter((p) => TOTAL_HEAD.test(p.s)).map((p) => p.c);
      // En overskriftsrække med en periode- og en totalkolonne: herfra gælder kolonnerne.
      if (t.length && heads.some((p) => PERIOD_HEAD.test(p.s))) { periodC = heads.filter((p) => PERIOD_HEAD.test(p.s)).map((p) => p.c); totalC = t; }
      continue;
    }
    // En ny tabel (fx "Beskrivelse  Sats  Beløb") afslutter saldi-kolonnerne.
    if (/^(beskrivelse|tekst|description)$/i.test(r.parts[0]?.s ?? '')) { periodC = []; totalC = []; continue; }
    if (!totalC.length) continue;
    r.parts = r.parts.filter((p) => {
      if (!IS_AMOUNT.test(p.s)) return true;
      const dT = Math.min(...totalC.map((c) => Math.abs(c - p.c))), dP = Math.min(...periodC.map((c) => Math.abs(c - p.c)));
      return dP <= dT;
    });
  }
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
  /** Skattefri beløb, der er lagt oven i lønnen (fx kilometerpenge, diæter, udlæg) – ikke en del af lønnen før skat. */
  additions: PayslipLine[];
  /** Løn før skat: udbetalt + alle træk − skattefri beløb. */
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
    // Linjenumre og lønartskoder – også når pdf.js har sat koden direkte foran teksten ("0008Personale").
    .replace(/^\s*(\d{1,3}[A-Z]?|\d{4}|\d{3}[A-Z])\s+/, '')
    .replace(/^(\d{4}|\d{3}[A-Z])(?=[A-ZÆØÅ][a-zæøå])/, '')
    .split(/\s{2,}/)[0]
    // Står beløbet i samme tekststykke, så skær det fra (men ikke "20.000 km" eller "(Fradrag: 6.125,00)").
    .split(/\s(?=-?\d{1,3}(?:\.\d{3})*,\d{2}(?:\s|$))/)[0]
    .trim();
}
const labelOf = (line: string) => niceLabel(line).toLowerCase();

const DATE = /(\d{1,2})[./-](\d{1,2})[./-](\d{4})/g;
const iso = (d: string, m: string, y: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
const datesIn = (s: string) => [...s.matchAll(DATE)].map((m) => iso(m[1], m[2], m[3]));

const IS = {
  // Dansk – og engelsk (fx Dataløns engelske lønseddel: "Net pay", "A-tax", "Labour market contribution").
  net: /^(til udbetaling|udbetalt|udbetales|nettoløn|netto løn|overført til konto|til udbetaling i alt|net pay|to be paid)/,
  aSkat: /^(indeholdt\s+)?a-(skat|tax)(?!te|\s*,?\s*(samlet|total)|\s*i\s*år)(\b|$)/,
  am: /^am[- ]?bidrag(?!s)(?!,?\s*samlet)(\b|$)|^arbejdsmarkedsbidrag\b|^labour market contribution(?!\s*,?\s*(base|total|\())/,
  atp: /^atp/,
  atpEmployer: /(arbejdsgiver|virksomhed|firma|i alt|samlet|company|total)/,
  pension: /pension/,
  pensionOwn: /(medarbejder|egen|eget|lønmodtager|employee)/,
  pensionEmployer: /(arbejdsgiver|virksomhed|firmabidrag|firma\s*bidrag|company)/,
  pensionSkip: /(overføres|transferred|i alt|samlet|total|for \d|grundlag)/,
  holiday: /(feriepenge overføres|vacation allowance transferred|ferietillæg.*(opsparet|optjent)|optjent ferietillæg|feriepengeopsparing|feriepenge,? optjent)/,
  gross: /^(bruttoløn|bruttoindkomst|ferieberettiget løn|grundløn|månedsløn)\b/,
  /** Personalegoder og deres udligning – ikke penge. */
  benefit: /(udligning|værdi af|beskatning af|fri telefon|fri bil|fri internet|sundhedsforsikring|personalegode|health in\w*surance|adjustment)/,
  /** Kendte træk i nettolønnen, når lønsedlen skriver trækkene uden minus. */
  otherKnown: /(frokost|madordning|kantine|personaleforening|gavekasse|fagforening|kontingent|kaffeordning|fitness)/,
  /** Skattefri beløb oven i lønnen. */
  addition: /(kilometerpenge|kørselsgodtgørelse|befordring|diæter|time- og kostpenge|skattefri|udlæg|refusion|rejsegodtgørelse)/,
  /** Linjer, der kun er grundlag eller saldi – aldrig træk. */
  // ("Fradrag efter skat" er et træk – kun skattefradraget er et grundlag.)
  info: /(grundlag|pligtig|indkomst|skatte?fradrag|personligt fradrag|skattemæssige fradrag|timer|saldo|i alt|samlet|år til dato|optjent|opsparet|afholdt|rest|arbejdsdage|basis|income|tax deduction|working hours|balance|year to date)/,
};

/**
 * Lønsystemet. Logoet er ofte et billede (fx Dataløns), så navnet står ikke altid som tekst – derfor genkendes også
 * opstillingen: Dataløn har kolonnerne "Beskrivelse · Grundlag · Sats · Total" og "Pension overføres til (nr.)",
 * Danløn "Tekst · Grundlag · Sats · Udbetalt · Trukket".
 */
function detectProvider(text: string): Payslip['provider'] {
  if (/dataløn|dataloen/i.test(text)) return 'Dataløn';
  if (/danløn|danlon/i.test(text)) return 'Danløn';
  if (/(pension overføres til|pension transferred to)\s*\(\d+\)/i.test(text) || /beskrivelse\s+grundlag\s+sats\s+total|description\s+basis\s+rate\s+total/i.test(text)) return 'Dataløn';
  if (/tekst\s+grundlag\s+sats\s+udbetalt\s+trukket/i.test(text)) return 'Danløn';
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
  // Egen pension: en linje, der siger det ("medarbejder", "eget bidrag" …) – eller (Danløn: "Pension, 3 (Danica)")
  // en pensionslinje blandt trækkene før AM-bidraget, som ikke er arbejdsgiverens.
  const ownPen = (l: (typeof L)[number]) => IS.pension.test(l.label) && !IS.pensionEmployer.test(l.label) && !IS.pensionSkip.test(l.label);
  let iPen = first((l) => ownPen(l) && IS.pensionOwn.test(l.label));
  const iPenTable = first((l, i) => ownPen(l) && /^[a-zæøå-]*pension/.test(l.label) && iAm >= 0 && i < iAm);
  if (iPenTable >= 0 && (iPen < 0 || iPenTable < iPen)) iPen = iPenTable;
  let iPenEmp = first((l) => IS.pension.test(l.label) && IS.pensionEmployer.test(l.label) && !/i alt|samlet/.test(l.label));
  // Dataløn: "Pension overføres til …" med arbejdsgiverens del (fx "Virksomhedsprocent") på linjerne under.
  if (iPenEmp < 0) {
    const head = L.findIndex((l) => /pension.*(overføres|transferred)/.test(l.label));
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
  const additions: PayslipLine[] = [];
  for (let i = 0; i < end; i++) {
    const l = L[i];
    if (!l.amounts.length || used.has(i) || IS.benefit.test(l.label) || IS.pension.test(l.label) || IS.atp.test(l.label)) continue;
    const v = l.amounts[l.amounts.length - 1];
    if (IS.addition.test(l.label) && v > 0) { additions.push({ label: niceLabel(l.raw), amount: v }); continue; }
    if (IS.info.test(l.label)) continue;
    // Med fortegn: alle negative linjer er træk. Uden fortegn: kun de kendte træk.
    if ((signed && v < 0) || (!signed && IS.otherKnown.test(l.label))) other.push({ label: niceLabel(l.raw), amount: Math.abs(v) });
  }

  const abs = (v?: number) => (v === undefined ? undefined : Math.abs(v));
  const net = abs(last(iNet));
  const aSkat = abs(last(iSkat));
  const amBidrag = abs(last(iAm));
  const atp = abs(last(iAtp));
  const pensionOwn = abs(last(iPen));
  // Linjer med sats (%) har beløbet til sidst; saldolinjer ("perioden  år til dato") har periodens beløb først.
  const periodAmount = (i: number) => (i < 0 ? undefined : Math.abs(/%/.test(L[i].raw) ? L[i].amounts[L[i].amounts.length - 1] : L[i].amounts[0]));
  const holiday = periodAmount(iHol);
  const gross = net !== undefined
    ? net + (aSkat ?? 0) + (amBidrag ?? 0) + (atp ?? 0) + (pensionOwn ?? 0) + other.reduce((s, o) => s + o.amount, 0) - additions.reduce((s, o) => s + o.amount, 0)
    : undefined;

  // Perioden og udbetalingsdagen.
  const text = lines.join('\n');
  let periodFrom: string | undefined, periodTo: string | undefined, payDate: string | undefined;
  // "01.02.2024 - 29.02.2024" (Dataløn, Shine Salary …) – ellers "Fra …" og "Til …" på hver sin linje.
  const range = text.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})\s*[-–]\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (range) { periodFrom = iso(range[1], range[2], range[3]); periodTo = iso(range[4], range[5], range[6]); }
  const fra = lines.find((s) => /\bfra\b/i.test(s) && datesIn(s).length), til = lines.find((s) => /(^|\s)til\s+\d/i.test(s));
  if (!periodFrom && fra && til) { periodFrom = datesIn(fra)[0]; periodTo = datesIn(til)[0]; }
  for (let i = 0; i < lines.length && !payDate; i++) {
    if (/udbetalingsdato|dispositionsdato|dispositionsdag|disp\.|udbetales den|betalingsdato|payout date|payment date/i.test(lines[i])) {
      const ds = datesIn(lines[i]);
      payDate = ds.length ? ds[ds.length - 1] : datesIn(lines[i + 1] ?? '')[0];
    }
  }

  const missing: string[] = [];
  if (net === undefined) missing.push('beløbet til udbetaling');
  // A-skat er ikke et krav (fx frikort) – men der skal være noget, der ligner en lønseddel.
  if (aSkat === undefined && amBidrag === undefined && atp === undefined && last(iGross) === undefined) missing.push('løn, A-skat eller AM-bidrag');
  return {
    net, aSkat, amBidrag, atp, pensionOwn, pensionEmployer: periodAmount(iPenEmp), holiday, other, additions, gross,
    statedGross: abs(last(iGross)), periodFrom, periodTo, payDate, provider: detectProvider(text), missing,
  };
}

// ------------------------------------------------------------------ lønseddel → opdeling af lønnen


/** dir: −1 = trukket (penge ud), +1 = lagt oven i (penge ind, fx kilometerpenge). */
export interface PayslipPart { label: string; cls: Classification; amt: number; dir: 1 | -1 }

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
  if (p.aSkat) parts.push({ label: 'A-skat', cls: exp(skat?.id), amt: p.aSkat, dir: -1 });
  if (p.amBidrag) parts.push({ label: 'AM-bidrag', cls: exp(am?.id), amt: p.amBidrag, dir: -1 });
  if (p.atp) parts.push({ label: 'ATP', cls: exp(atp?.id), amt: p.atp, dir: -1 });
  if (p.pensionOwn) parts.push({ label: 'Egen pension', cls: pensionAcc ? { type: 'internal', targetAccountId: pensionAcc.id } : exp(pensionCat?.id), amt: p.pensionOwn, dir: -1 });
  for (const o of p.other) parts.push({ label: o.label, cls: exp(), amt: o.amount, dir: -1 });
  // Skattefri beløb (fx kilometerpenge) er penge ind ved siden af lønnen.
  const extra = findCat(categories, /kørsel|kilometer|refusion|godtgørelse|diverse indtægt/i, ['income', 'both']);
  for (const a of p.additions) parts.push({ label: a.label, cls: { type: 'income', categoryId: extra?.id }, amt: a.amount, dir: 1 });
  return { rest: { type: 'income', categoryId: lon?.id }, parts };
}

// ------------------------------------------------------------------ passer opdelingen med lønsedlen?

const krf = (ore: number) => (ore / 100).toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Sammenlign en opdeling med lønsedlen: mangler et træk, er et beløb ændret, er der en ekstra del, eller passer
 * lønnen før skat ikke? Tom liste = det går op. parts: delene i opdelingen (label = hvilken linje på lønsedlen).
 */
export function payslipIssues(
  p: Payslip,
  parts: { label?: string; amt: number; dir: 1 | -1 }[],
  rest: { signed: number; type: string },
  txAmount: number,
): string[] {
  const expected = payslipParts(p, [], []).parts;
  const issues: string[] = [];
  const used = new Set<number>();
  for (const e of expected) {
    const i = parts.findIndex((x, j) => !used.has(j) && x.label === e.label);
    if (i < 0) { issues.push(`${e.label} (${krf(e.amt)} kr.) mangler`); continue; }
    used.add(i);
    if (parts[i].amt !== e.amt) issues.push(`${e.label} er ${krf(parts[i].amt)} kr. – lønsedlen siger ${krf(e.amt)} kr.`);
    else if (parts[i].dir !== e.dir) issues.push(`${e.label} går den forkerte vej (${e.dir < 0 ? 'det er et træk' : 'det er penge ind'})`);
  }
  parts.forEach((x, j) => { if (!used.has(j) && x.amt) issues.push(`${x.label ?? 'En del'} på ${krf(x.amt)} kr. står ikke på lønsedlen`); });
  if (p.net !== undefined && p.net !== txAmount) issues.push(`Lønsedlen siger ${krf(p.net)} kr. til udbetaling, men der kom ${krf(txAmount)} kr. ind`);
  else if (p.gross !== undefined && rest.signed !== p.gross) issues.push(`Løn før skat er ${krf(rest.signed)} kr. – lønsedlen siger ${krf(p.gross)} kr.`);
  if (rest.signed && rest.type !== 'income') issues.push('Resten (lønnen før skat) bør være en indtægt');
  return issues;
}

// ------------------------------------------------------------------ hvilken transaktion hører lønsedlen til?

export interface PayslipMatch {
  tx: Tx;
  /** Dage fra lønsedlens udbetalingsdag. */
  days: number;
  /** Hvorfor den passer: det udbetalte beløb, lønnen før skat (allerede opdelt) – eller kun omtrent. */
  why: 'net' | 'gross' | 'near';
}

const dayNo = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;

/**
 * Forslag til den indbetaling, lønsedlen hører til: omkring udbetalingsdagen (± 10 dage), helst med præcis det udbetalte
 * beløb – eller, hvis lønnen allerede er opdelt, med samme løn før skat. Bedste bud først.
 */
export function matchPayslip(p: Payslip, txs: Tx[]): PayslipMatch[] {
  const day = p.payDate ?? p.periodTo;
  if (!day) return [];
  const out: PayslipMatch[] = [];
  for (const t of txs) {
    if (t.amount <= 0) continue;
    const days = Math.round(dayNo(t.date) - dayNo(day));
    if (Math.abs(days) > 10) continue;
    const grossLine = t.splits?.filter((l) => l.type === 'income').reduce((s, l) => s + l.amount, 0);
    const why: PayslipMatch['why'] = t.amount === p.net ? 'net' : grossLine && grossLine === p.gross ? 'gross' : 'near';
    // Kun "omtrent": samme størrelsesorden som det udbetalte (± 20 %).
    if (why === 'near' && (!p.net || Math.abs(t.amount - p.net) > p.net * 0.2)) continue;
    out.push({ tx: t, days, why });
  }
  const rank = { net: 0, gross: 1, near: 2 };
  return out.sort((a, b) => rank[a.why] - rank[b.why] || Math.abs(a.days) - Math.abs(b.days) || Math.abs(a.tx.amount - (p.net ?? 0)) - Math.abs(b.tx.amount - (p.net ?? 0))).slice(0, 5);
}

// ------------------------------------------------------------------ lønseddel oven på en eksisterende opdeling

export interface MergePart { cls: Classification; amt: number; dir: 1 | -1; label?: string }

/**
 * Tilføj lønsedlens træk til en opdeling, du allerede har lavet – uden at røre dine valg: en del, der allerede svarer til en
 * linje på lønsedlen (samme navn, samme beløb og retning – eller samme kategori), beholder sin kategori og sit beløb og får
 * lønsedlens navn; kun de træk,
 * der mangler, tilføjes. Tomme dele (beløb 0) fjernes. Om det så går op, viser payslipIssues.
 */
export function mergePayslipParts(existing: MergePart[], expected: PayslipPart[]): MergePart[] {
  const out = existing.filter((p) => p.amt > 0).map((p) => ({ ...p }));
  const used = new Set<number>();
  for (const e of expected) {
    let i = out.findIndex((p, j) => !used.has(j) && p.label === e.label);
    if (i < 0) i = out.findIndex((p, j) => !used.has(j) && !p.label && p.amt === e.amt && p.dir === e.dir);
    // Samme kategori (fx din egen "Skat › A-skat" med et andet beløb): det er samme linje – beløbet tjekkes af kontrollen.
    if (i < 0 && e.cls.categoryId) i = out.findIndex((p, j) => !used.has(j) && !p.label && p.dir === e.dir && p.cls.type === e.cls.type && p.cls.categoryId === e.cls.categoryId);
    if (i >= 0) { used.add(i); out[i] = { ...out[i], label: e.label }; continue; }
    out.push({ cls: e.cls, amt: e.amt, dir: e.dir, label: e.label });
    used.add(out.length - 1);
  }
  return out;
}

/** Det, der gemmes om en lønseddel på vedhæftningen (til oversigten og skatteberegningen). */
export function payslipMeta(p: Payslip): NonNullable<import('./types').Attachment['payslip']> {
  const { periodFrom, periodTo, payDate, gross, net, provider, aSkat, amBidrag, atp, pensionOwn, pensionEmployer } = p;
  return { periodFrom, periodTo, payDate, gross, net, provider, aSkat, amBidrag, atp, pensionOwn, pensionEmployer, v: 2 };
}
