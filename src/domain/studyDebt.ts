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
export interface DebtLoan {
  name: string;
  entries: DebtEntry[];
}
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
    // Linjer uden dato (fx sumlinjen under tabellen) bruges ikke – restgælden på sidste linje er gælden pr. datoen.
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

export interface StudyDebtApply { data: AppData; anchors: number; split: number; unmatched: { date: string; amount: number }[]; record: StatementRecord }

/**
 * Brug kontoudtoget: restgælden på ankerdatoerne bliver dine egne værdier på lånet (facit), og hver bank-betaling med
 * lån deles op med det præcise lånebeløb (resten er SU). Tidligere værdier fra kontoudtog på samme datoer erstattes.
 */
export function applyStudyDebt(d: AppData, accountId: string, s: StudyDebtStatement, suCategoryId: string | undefined, fileName: string, interestCategoryId?: string, opts: { writeAnchors?: boolean } = {}): StudyDebtApply {
  const sum = summarizeStudyDebt(s);
  const dates = new Set(sum.anchors.map((a) => a.date));
  const note = `Kontoudtog studiegæld (${fileName})`;
  // Renter bogføres ikke her: de tilføjes som transaktioner, når du har godkendt dem (se interestTxs). Indtil da står en
  // ændring, der ikke er forklaret af flytninger, uden kategori – så du selv tager stilling.
  void interestCategoryId;
  // Med renterne på en egen post skrives kontoudtogets samlede restgæld ikke på hovedstolen (så talte renterne dobbelt) –
  // den bruges i stedet til at tjekke, at hovedstol + renter stemmer.
  const added = opts.writeAnchors === false ? [] : sum.anchors.map((a) => ({ id: uid('val'), accountId, date: a.date, value: a.value, adjustments: [], note }));
  const valuations = [...d.valuations.filter((v) => !(v.accountId === accountId && (dates.has(v.date) || v.auto))), ...added];
  const matched = matchPayouts(d, sum.payouts);
  const splitBy = new Map(matched.filter((m) => m.tx).map((m) => [m.tx!.id, m.amount]));
  const txs = d.txs.map((t) => {
    const loan = splitBy.get(t.id);
    if (loan === undefined) return t;
    if (Math.abs(t.amount - loan) <= 100) return { ...t, splits: undefined, manual: { type: 'internal' as const, targetAccountId: accountId } };
    return { ...t, manual: undefined, splits: [{ type: 'income' as const, categoryId: suCategoryId, amount: t.amount - loan, note: 'SU' }, { type: 'internal' as const, targetAccountId: accountId, amount: loan, note: 'SU-lån (kontoudtog)' }] };
  });
  const unmatched = matched.filter((m) => !m.tx).map(({ date, amount }) => ({ date, amount }));
  const all = s.loans.flatMap((l) => l.entries).map((e) => e.date).sort();
  const record: StatementRecord = {
    id: uid('stmt'), year: s.year ?? Number(all[0]?.slice(0, 4)), at: new Date().toISOString(), file: fileName, from: all[0], to: all[all.length - 1],
    loans: s.loans.map((l) => l.name), interest: sum.interest, interestDeductible: s.totals?.interestDeductible, payouts: sum.payouts.reduce((a, p) => a + p.amount, 0), lastPayout: sum.payouts[sum.payouts.length - 1]?.amount,
    split: splitBy.size, unmatched: unmatched.length, lastBalance: sum.last ? -sum.last.value : undefined, checks: checkStudyDebt(s), totals: s.totals,
    valuationIds: added.map((v) => v.id),
    anchors: sum.anchors,
    interestLines: interestLines(s, accountId),
    txBefore: d.txs.filter((t) => splitBy.has(t.id)).map((t) => ({ txId: t.id, manual: t.manual, splits: t.splits })),
  };
  return { data: { ...d, valuations, txs }, anchors: sum.anchors.length, split: splitBy.size, unmatched, record };
}

export interface DebtCheck { loan: string; ok: boolean; issues: string[] }

const fmt = (v: number) => (v / 100).toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Går udregningerne op? Linje for linje pr. lån (forrige restgæld + opskrivning − nedskrivning = restgæld) og mod
 * opsummeringen nederst, der gælder for perioden: rentetilskrivningerne skal give "Tilskrevne renter i alt",
 * udbetalingerne "Nyt lån / krav" og indbetalingerne "Betalte afdrag".
 */
export function checkStudyDebt(s: StudyDebtStatement): DebtCheck[] {
  const out: DebtCheck[] = s.loans.map((l) => {
    const issues: string[] = [];
    let bal: number | undefined;
    for (const e of l.entries) {
      if (e.kind === 'opening') { bal = e.balance ?? e.amount; continue; }
      const next = bal === undefined ? undefined : bal + (e.kind === 'payment' ? -e.amount : e.amount);
      if (next !== undefined && e.balance !== undefined && Math.abs(next - e.balance) > 1) issues.push(`${e.date.split('-').reverse().join('.')} ${e.text}: ${fmt(bal!)} ${e.kind === 'payment' ? '−' : '+'} ${fmt(e.amount)} giver ${fmt(next)}, men restgælden er ${fmt(e.balance)}`);
      bal = e.balance ?? next;
    }
    return { loan: l.name, ok: !issues.length, issues };
  });
  const t = s.totals;
  if (t) {
    const all = s.loans.flatMap((l) => l.entries);
    const sumOf = (k: DebtEntryKind) => all.filter((e) => e.kind === k).reduce((a, e) => a + e.amount, 0);
    const issues: string[] = [];
    const cmp = (label: string, mine: number, theirs?: number) => {
      if (theirs !== undefined && Math.abs(mine - theirs) > 1) issues.push(`${label}: posteringerne giver ${fmt(mine)}, opsummeringen siger ${fmt(theirs)} – mangler der en side?`);
    };
    cmp('Tilskrevne renter i alt', sumOf('interest'), t.interest);
    cmp('Nyt lån / krav', sumOf('payout'), t.newLoan);
    // Indbetalinger kan dække både afdrag og renter – det går op, hvis det ene eller begge tilsammen passer.
    const paid = sumOf('payment');
    if (t.paidAfdrag !== undefined && Math.abs(paid - t.paidAfdrag) > 1 && Math.abs(paid - t.paidAfdrag - (t.paidInterest ?? 0)) > 1) cmp('Betalte afdrag', paid, t.paidAfdrag);
    out.push({ loan: 'Opsummering', ok: !issues.length, issues });
  }
  return out;
}

/** Det, en import gjorde – så den kan vises og fjernes igen. */
export interface StatementRecord {
  id: string;
  year: number;
  at: string;
  file: string;
  from?: string;
  to?: string;
  loans: string[];
  interest: number;
  interestDeductible?: number;
  payouts: number;
  /** Seneste lånebeløb i udtoget (forslag til nye betalinger – bruges kun, hvis du vælger det). */
  lastPayout?: number;
  split: number;
  unmatched: number;
  lastBalance?: number;
  checks: DebtCheck[];
  totals?: DebtTotals;
  valuationIds: string[];
  /** Selve PDF'en (gemt krypteret i datamappen) – så den kan ses igen. */
  attachment?: import('./types').Attachment;
  /** Udtogets samlede restgæld på datoerne (til at tjekke, at dine poster stemmer). */
  anchors?: { date: string; value: number }[];
  /** Udtogets rentetilskrivninger (til at vise og godkende). */
  interestLines?: InterestLine[];
  /** Rentetilskrivninger, du har godkendt og fået tilføjet som transaktioner. */
  interestTxIds?: string[];
  /** Betalingernes kategorisering før importen. */
  txBefore: { txId: string; manual?: import('./types').Classification; splits?: import('./types').Split[] }[];
}

/** Fjern en import: dens facit-værdier fjernes, og betalinger, den delte op (og som ikke er rettet siden), sættes tilbage. */
export function removeStatement(d: AppData, accountId: string, rec: Pick<StatementRecord, 'valuationIds' | 'txBefore' | 'interestTxIds'>): AppData {
  const vids = new Set(rec.valuationIds);
  const iids = new Set(rec.interestTxIds ?? []);
  if (iids.size) d = { ...d, txs: d.txs.filter((t) => !iids.has(t.id)) };
  const before = new Map(rec.txBefore.map((x) => [x.txId, x]));
  return {
    ...d,
    valuations: d.valuations.filter((v) => !vids.has(v.id)),
    txs: d.txs.map((t) => {
      const b = before.get(t.id);
      if (!b) return t;
      const ours = (t.splits ?? []).some((x) => x.type === 'internal' && x.targetAccountId === accountId && /kontoudtog/.test(x.note ?? '')) || (t.manual?.type === 'internal' && t.manual.targetAccountId === accountId && !t.splits);
      return ours ? { ...t, manual: b.manual, splits: b.splits } : t;
    }),
  };
}

export interface InterestLine { date: string; loan: string; amount: number; id: string }

/** Kontoudtogets rentetilskrivninger – til at vise og godkende. id er fast, så samme rente ikke kommer med to gange. */
export function interestLines(s: StudyDebtStatement, accountId: string): InterestLine[] {
  return s.loans.flatMap((l) => l.entries.filter((e) => e.kind === 'interest').map((e, i) => ({
    date: e.date, loan: l.name, amount: e.amount,
    id: `rente-${accountId}-${e.date}-${l.name.toLowerCase().replace(/[^a-z0-9]+/g, '')}-${i}`,
  }))).sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Tilføj de godkendte rentetilskrivninger som transaktioner på lånet (udgift i rentekategorien). Så kan du se hver
 * rentetilskrivning, og de giver renteudgiften i regnskabet og under Skat.
 */
export function withInterestTxs(d: AppData, accountId: string, lines: InterestLine[], categoryId: string | undefined, now = new Date().toISOString()): { data: AppData; ids: string[] } {
  const have = new Set(d.txs.map((t) => t.id));
  const fresh = lines.filter((l) => !have.has(l.id));
  const seq = d.txs.reduce((m, t) => Math.max(m, t.seq ?? 0), 0);
  const txs = fresh.map((l, i) => ({
    id: l.id, accountId, date: l.date, text: `Rentetilskrivning ${l.loan}`, amount: -l.amount, seq: seq + i + 1, importedAt: now,
    origin: 'kontoudtog' as const, manual: { type: 'expense' as const, categoryId },
  }));
  return { data: { ...d, txs: [...d.txs, ...txs] }, ids: lines.map((l) => l.id) };
}

/** Fjern de rentetilskrivninger, der er tilføjet fra et kontoudtog (kontoudtoget selv bliver). */
export function withoutInterestTxs(d: AppData, ids: string[]): AppData {
  const set = new Set(ids);
  return { ...d, txs: d.txs.filter((t) => !(set.has(t.id) && t.origin === 'kontoudtog')) };
}
