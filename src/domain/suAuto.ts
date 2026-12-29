/**
 * Efter import (og når du retter SU-lånet): opdel nye SU-betalinger i SU og lån, og regn lånets renter igen.
 * Rører ikke betalinger, du selv har kategoriseret eller opdelt anderledes.
 */
import { newCategoryId } from './defaults';
import { taxKindOf } from './tax';
import { loanTxs, withLoanInterestSetup, withLoanTxsBooked, withSuSplits } from './suLoan';
import type { AppData } from './types';

/** Kategorien til SU (findes den ikke, oprettes "SU" som overførsel). */
export function ensureSuCategory(d: AppData): { data: AppData; id: string } {
  const chosen = d.su?.loan?.suCategoryId;
  if (chosen && d.categories.some((c) => c.id === chosen)) return { data: d, id: chosen };
  const hit = d.categories.find((c) => c.kind !== 'expense' && /\bsu\b/i.test(c.name) && !/&/.test(c.name))
    ?? d.categories.find((c) => c.kind !== 'expense' && /\bsu\b/i.test(c.name));
  if (hit) return { data: d, id: hit.id };
  const id = newCategoryId(d.categories, 'income', 'SU');
  const tax = d.tax ?? { church: true, years: {} };
  return { data: { ...d, categories: [...d.categories, { id, name: 'SU', kind: 'income' }], tax: { ...tax, cats: { ...tax.cats, [id]: 'overforsel' } } }, id };
}

/** Rentekategori til lånet (findes "Renter på SU-lån"/"Renteudgifter" ikke, oprettes den). */
export function ensureInterestCategory(d: AppData): { data: AppData; id: string } {
  const hit = d.categories.find((c) => c.kind !== 'income' && /su-?l[åa]n/i.test(c.name) && /rente/i.test(c.name))
    ?? d.categories.find((c) => c.kind !== 'income' && /renteudgift|renter på lån/i.test(c.name))
    ?? d.categories.find((c) => c.kind !== 'income' && /rente/i.test(c.name) && taxKindOf(d, d.tax ?? { cats: {} }, c.id) === 'kapital');
  if (hit) return { data: d, id: hit.id };
  const id = newCategoryId(d.categories, 'expense', 'Renter på SU-lån');
  return { data: { ...d, categories: [...d.categories, { id, name: 'Renter på SU-lån', kind: 'expense' }] }, id };
}

/** Tidligere beregnede (gættede) renteværdier på SU-lånet – fjernes; kun dine egne tal tæller. */
export const withoutSuLoanEstimates = (d: AppData): AppData =>
  d.valuations.some((v) => v.auto === 'suloan') ? { ...d, valuations: d.valuations.filter((v) => v.auto !== 'suloan') } : d;

export function withSuAuto(d: AppData, _today: string, only?: Set<string>): { data: AppData; split: number } {
  const loan = d.su?.loan;
  if (!loan || !d.accounts.some((a) => a.id === loan.accountId)) return { data: d, split: 0 };
  let out = withLoanInterestSetup(d), split = 0;
  if (loan.monthlyLoan || only) {
    const c = ensureSuCategory(out);
    const r = withSuSplits(c.data, loan, c.id, only);
    split = r.changed;
    out = split ? r.data : out;
  }
  // Afdrag til Udbetaling Danmark (ikke kategoriseret af dig) trækkes fra gælden.
  const repay = loanTxs(out, loan.accountId).filter((x) => x.kind === 'repay' && !x.booked && !x.tx.manual && !x.tx.splits?.length).map((x) => x.tx.id);
  if (repay.length) out = withLoanTxsBooked(out, loan.accountId, repay);
  // Finstate regner ingen renter: tidligere beregnede værdier på lånet fjernes.
  out = withoutSuLoanEstimates(out);
  return { data: out, split };
}
