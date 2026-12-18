/**
 * Automatisk bankimport (Enable Banking): transaktioner fra banken → Finstate-transaktioner.
 * Id'et bygger på bankens reference, så samme transaktion aldrig importeres to gange – uanset hvor ofte der hentes.
 */
import type { AppData, ImportRecord, Tx } from './types';
import { addDays, hash, uid } from './util';

/** Sådan kommer en transaktion fra serveren (se server/bank.ts). */
export interface BankTx { ref: string; date: string; text: string; amount: number; balance?: number }

export const bankTxId = (accountId: string, ref: string) => `tx-eb-${hash(`${accountId}|${ref}`)}`;

export function bankTxsToTxs(accountId: string, list: BankTx[], importedAt: string): Tx[] {
  return list.map((b, i) => ({
    id: bankTxId(accountId, b.ref),
    accountId,
    date: b.date,
    text: b.text,
    amount: b.amount,
    ...(b.balance !== undefined ? { balance: b.balance } : {}),
    seq: i,
    importedAt,
  }));
}

/** Hvorfra skal der hentes? Dagen efter kontoens seneste transaktion – ellers fra fallback (fx periodens start). */
export function nextFetchFrom(d: AppData, accountId: string, fallback: string): string {
  const last = d.txs.filter((t) => t.accountId === accountId).reduce<string | undefined>((m, t) => (!m || t.date > m ? t.date : m), undefined);
  return last ? addDays(last, 1) : fallback;
}

/** Læg de nye transaktioner ind (dem, der allerede findes, springes over) og notér hentningen som en import. */
export function addBankTxs(d: AppData, accountId: string, list: BankTx[], label: string, now = new Date().toISOString(), range?: { from: string; to: string }): { data: AppData; added: number; skipped: number } {
  const txs = bankTxsToTxs(accountId, list, now);
  const have = new Set(d.txs.map((t) => t.id));
  const fresh = txs.filter((t) => !have.has(t.id));
  // Uden transaktioner og uden kendt periode er der intet at notere. Med en periode noteres den: banken har bekræftet,
  // at der intet var (så tæller perioden som dækket).
  if (!txs.length && !range) return { data: d, added: 0, skipped: 0 };
  const rec: ImportRecord = { id: uid('imp'), fileName: label, accountId, importedAt: now, txIds: txs.map((t) => t.id), from: range?.from ?? txs[0].date, to: range?.to ?? txs[txs.length - 1].date };
  return { data: { ...d, txs: [...d.txs, ...fresh], imports: [...(d.imports ?? []), rec] }, added: fresh.length, skipped: txs.length - fresh.length };
}
