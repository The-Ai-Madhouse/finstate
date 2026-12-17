/**
 * Kontoudtog for studiegæld (borger.dk → "Din studiegæld" → Kontoudtog, gemt som PDF) – læses lokalt.
 *
 * Tabellen har kolonnerne Dato · Postering · Opskrivning · Nedskrivning · Restgæld kr., fx
 *   01.01.26  Videreført            48.210,00   48.210,00
 *   15.01.26  Rentetilskrivning        160,70   48.370,70
 *   01.02.26  Udbetaling SU-lån      3.626,00   51.996,70
 * og én tabel pr. lån ("SU-lån 06", "Slutlån" …). Finstate bruger restgælden ved hver rentetilskrivning som facit
 * (så renten i regnskabet er den præcise) og lånebeløbene til at dele SU-betalingerne op præcist.
 */
import { addDays, uid } from './util';
import type { AppData, Tx } from './types';

export type DebtEntryKind = 'opening' | 'interest' | 'payout' | 'payment' | 'other';
export interface DebtEntry { date: string; text: string; kind: DebtEntryKind; amount: number; balance?: number }
export interface DebtLoan { name: string; entries: DebtEntry[] }
/** Opsummeringen nederst i kontoudtoget (øre). */
export interface DebtTotals {
  interest?: number; interestDeductible?: number;
  paidInterest?: number; paidInterestDeductible?: number;
  newLoan?: number; paidAfdrag?: number;
  fees?: number; paidFees?: number; feeBalance?: number;
}
export interface StudyDebtStatement { year?: number; loans: DebtLoan[]; totals?: DebtTotals }

const AMOUNT = /-?\d{1,3}(?:\.\d{3})*,\d{2}/g;
const toOre = (s: string) => Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100);
const ROW = /^(\d{2})\.(\d{2})\.(\d{2}|\d{4})\s+(.+)$/;
const LOAN_HEAD = /^((su-?l[åa]n|slutl[åa]n|studiel[åa]n|supplerende l[åa]n|l[åa]n)(\s*(nr\.?)?\s*\d+)?|forældretillæg.*)$/i;

export function entryKind(text: string): DebtEntryKind {
  const t = text.toLowerCase();
  if (/videreført|primo|overført fra/.test(t)) return 'opening';
  if (/rente/.test(t) && !/rentefri/.test(t)) return 'interest';
  if (/udbetaling|udbetalt/.test(t)) return 'payout';
  if (/indbetal|betaling|afdrag|nedskriv|tilbagebetal|modregn|eftergiv/.test(t)) return 'payment';
  return 'other';
}

/** Linjer fra PDF'en → lån med posteringer. Kun rækker, der begynder med en dato og har beløb, tæller. */
export function parseStudyDebt(lines: string[]): StudyDebtStatement {
  const out: StudyDebtStatement = { loans: [] };
  let cur: DebtLoan | undefined;
  const totals: DebtTotals = {};
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (readTotals(line, totals)) continue;
    const y = line.match(/kontoudtog\s*-\s*(\d{4})/i);
    if (y && !out.year) out.year = Number(y[1]);
    if (LOAN_HEAD.test(line)) { cur = out.loans.find((l) => l.name === line) ?? (out.loans.push({ name: line, entries: [] }), out.loans[out.loans.length - 1]); continue; }
    const m = line.match(ROW);
    if (!m) continue;
    const amounts = [...m[4].matchAll(AMOUNT)].map((a) => toOre(a[0]));
    if (!amounts.length) continue;
    const text = m[4].replace(AMOUNT, '').replace(/\s+/g, ' ').trim();
    const yy = m[3].length === 2 ? `20${m[3]}` : m[3];
    const date = `${yy}-${m[2]}-${m[1]}`;
    if (!cur) { cur = { name: 'SU-lån', entries: [] }; out.loans.push(cur); }
    const kind = entryKind(text);
    // To beløb: postering + restgæld. Ét beløb: kun posteringen (restgælden mangler) – eller kun restgæld ved "Videreført".
    const amount = Math.abs(amounts[0]);
    const balance = amounts.length > 1 ? Math.abs(amounts[amounts.length - 1]) : kind === 'opening' ? amount : undefined;
    cur.entries.push({ date, text, kind, amount, balance });
  }
  if (Object.keys(totals).length) out.totals = totals;
  out.loans = out.loans.filter((l) => l.entries.length);
  for (const l of out.loans) l.entries.sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!out.year && out.loans[0]?.entries[0]) out.year = Number(out.loans[0].entries[0].date.slice(0, 4));
  return out;
}

/**
 * Opsummeringen ("Tilskrevne renter i alt … Betalte renter i alt …", "Heraf fradragsberettigede …", "Nyt lån / krav …
 * Betalte afdrag …", gebyrer) – to kolonner på samme linje: venstre er tilskrevet, højre er betalt.
 */
function readTotals(line: string, t: DebtTotals): boolean {
  if (ROW.test(line)) return false;
  const pairs = [...line.matchAll(/([A-Za-zÆØÅæøå/ ]+?)\s+(-?\d{1,3}(?:\.\d{3})*,\d{2})/g)].map((m) => ({ label: m[1].trim().toLowerCase(), v: Math.abs(toOre(m[2])) }));
  if (!pairs.length) return false;
  let hit = false;
  pairs.forEach((p, i) => {
    const l = p.label;
    if (/tilskrevne renter i alt/.test(l)) { t.interest = p.v; hit = true; }
    else if (/betalte renter i alt/.test(l)) { t.paidInterest = p.v; hit = true; }
    else if (/heraf fradragsberettigede/.test(l)) { if (i === 0) t.interestDeductible = p.v; else t.paidInterestDeductible = p.v; hit = true; }
    else if (/nyt l[åa]n|krav/.test(l)) { t.newLoan = p.v; hit = true; }
    else if (/betalte afdrag/.test(l)) { t.paidAfdrag = p.v; hit = true; }
    else if (/gebyrer tilskrevet/.test(l)) { t.fees = p.v; hit = true; }
    else if (/betalte gebyrer/.test(l)) { t.paidFees = p.v; hit = true; }
    else if (/gebyrsaldo/.test(l)) { t.feeBalance = p.v; hit = true; }
  });
  return hit;
}

export interface StudyDebtSummary {
  interest: number;
  payouts: { date: string; amount: number }[];
  payments: number;
  /** Samlet restgæld (alle lån) ved hver rentetilskrivning og ved "Videreført" – bliver facit på balancen. */
  anchors: { date: string; value: number }[];
  last?: { date: string; value: number };
}

/** Saml lånene: rente i alt, udbetalinger pr. dato og den samlede restgæld på ankerdatoerne. */
export function summarizeStudyDebt(s: StudyDebtStatement): StudyDebtSummary {
  const all = s.loans.flatMap((l) => l.entries.map((e) => ({ ...e, loan: l.name })));
  const interest = all.filter((e) => e.kind === 'interest').reduce((a, e) => a + e.amount, 0);
  const payments = all.filter((e) => e.kind === 'payment').reduce((a, e) => a + e.amount, 0);
  const byDate = new Map<string, number>();
  for (const e of all.filter((x) => x.kind === 'payout')) byDate.set(e.date, (byDate.get(e.date) ?? 0) + e.amount);
  const payouts = [...byDate].map(([date, amount]) => ({ date, amount })).sort((a, b) => (a.date < b.date ? -1 : 1));
  // Restgæld pr. lån på en dato = seneste kendte restgæld til og med datoen.
  const balanceAt = (date: string) => s.loans.reduce((sum, l) => {
    const known = l.entries.filter((e) => e.date <= date && e.balance !== undefined);
    return sum + (known.length ? known[known.length - 1].balance! : 0);
  }, 0);
  const dates = [...new Set(all.filter((e) => (e.kind === 'interest' || e.kind === 'opening') && e.balance !== undefined).map((e) => e.date))].sort();
  const anchors = dates.map((date) => ({ date, value: -balanceAt(date) }));
  const lastDate = all.filter((e) => e.balance !== undefined).map((e) => e.date).sort().pop();
  return { interest, payouts, payments, anchors, last: lastDate ? { date: lastDate, value: -balanceAt(lastDate) } : undefined };
}

const SU_TEXT = /\bSU\b|statens uddannelsesst|uddannelses- og forskningsstyrelsen|su-styrelsen|\bsu-?l[åa]n\b|slutl[åa]n/i;

/** Find bank-betalingen til hver udbetaling af lån (SU-tekst, inden for en uge, mindst lånebeløbet). */
export function matchPayouts(d: AppData, payouts: { date: string; amount: number }[]): { date: string; amount: number; tx?: Tx }[] {
  const used = new Set<string>();
  return payouts.map((p) => {
    const cands = d.txs.filter((t) => t.amount > 0 && !used.has(t.id) && SU_TEXT.test(t.text) && t.date >= addDays(p.date, -7) && t.date <= addDays(p.date, 7) && t.amount >= p.amount - 100)
      .sort((a, b) => Math.abs(Date.parse(a.date) - Date.parse(p.date)) - Math.abs(Date.parse(b.date) - Date.parse(p.date)));
    const tx = cands[0];
    if (tx) used.add(tx.id);
    return { ...p, tx };
  });
}

export interface StudyDebtApply { data: AppData; anchors: number; split: number; unmatched: { date: string; amount: number }[] }

/**
 * Brug kontoudtoget: restgælden på ankerdatoerne bliver dine egne værdier på lånet (facit), og hver bank-betaling med
 * lån deles op med det præcise lånebeløb (resten er SU). Tidligere værdier fra kontoudtog på samme datoer erstattes.
 */
export function applyStudyDebt(d: AppData, accountId: string, s: StudyDebtStatement, suCategoryId: string | undefined, fileName: string): StudyDebtApply {
  const sum = summarizeStudyDebt(s);
  const dates = new Set(sum.anchors.map((a) => a.date));
  const note = `Kontoudtog studiegæld (${fileName})`;
  const valuations = [
    ...d.valuations.filter((v) => !(v.accountId === accountId && (dates.has(v.date) || v.auto))),
    ...sum.anchors.map((a) => ({ id: uid('val'), accountId, date: a.date, value: a.value, adjustments: [], note })),
  ];
  const matched = matchPayouts(d, sum.payouts);
  const splitBy = new Map(matched.filter((m) => m.tx).map((m) => [m.tx!.id, m.amount]));
  const txs = d.txs.map((t) => {
    const loan = splitBy.get(t.id);
    if (loan === undefined) return t;
    if (Math.abs(t.amount - loan) <= 100) return { ...t, splits: undefined, manual: { type: 'internal' as const, targetAccountId: accountId } };
    return { ...t, manual: undefined, splits: [{ type: 'income' as const, categoryId: suCategoryId, amount: t.amount - loan, note: 'SU' }, { type: 'internal' as const, targetAccountId: accountId, amount: loan, note: 'SU-lån (kontoudtog)' }] };
  });
  return { data: { ...d, valuations, txs }, anchors: sum.anchors.length, split: splitBy.size, unmatched: matched.filter((m) => !m.tx).map(({ date, amount }) => ({ date, amount })) };
}
