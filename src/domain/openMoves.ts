/**
 * "Det, der er tilbage" på en balancepost: de bevægelser, der ikke går op.
 *
 *  · Poster, der afstemmes (fx "Jonas skylder mig", udlæg): bevægelser, der ikke er parret, og grupper, hvor summen ikke er 0
 *    (også dem, der tages med til næste periode – de er jo stadig ikke afklaret).
 *  · Bankkonti: interne overførsler, hvor den anden side ikke er fundet ("mangler modpost").
 *
 * Andre poster (fx et depot, du selv taster værdien på) har intet at gå op – så er der intet filter.
 */
import type { Resolved } from './classify';
import type { Ledger } from './ledger';
import { settleState } from './settle';
import { transferInfo } from './transfers';
import type { AppData, Period, Tx } from './types';

export interface OpenMoves {
  /** settle: parring på posten · transfers: overførsler uden modpost. */
  mode: 'settle' | 'transfers';
  /** Nøgler for bevægelser, der ikke går op: "tx:<id>" eller "oi:<id>". */
  keys: Set<string>;
  /** Saldoen fra før perioden står (delvis) uafklaret. */
  primo?: number;
  /** Bevægelser, der tages med til næste periode. */
  carried: Set<string>;
  /** Det, der er tilbage i alt (effekt på postens saldo, + = posten stiger). */
  remaining: number;
}

export const moveKey = (p: { txId?: string; openItemId?: string }) => (p.txId ? `tx:${p.txId}` : p.openItemId ? `oi:${p.openItemId}` : undefined);

export function openMoves(data: AppData, ledger: Ledger, resolved: Map<string, Resolved>, txById: Map<string, Tx>, refKey: string, period: Period): OpenMoves | undefined {
  if (!refKey.startsWith('acc:')) return undefined;
  const acc = data.accounts.find((a) => a.id === refKey.slice(4));
  if (!acc) return undefined;

  if (acc.kind === 'tracked') {
    const st = settleState(data, ledger, acc.id, period);
    const badGroups = st.groups.filter((g) => g.sum !== 0);
    const items = [...st.open, ...badGroups.flatMap((g) => g.items)];
    const keys = new Set(items.filter((i) => !i.primo).map((i) => i.key));
    const primoItem = items.find((i) => i.primo);
    const carried = new Set([...st.open.filter((i) => i.carried), ...badGroups.filter((g) => g.carried).flatMap((g) => g.items)].map((i) => i.key));
    return { mode: 'settle', keys, primo: primoItem?.amount, carried, remaining: items.reduce((s, i) => s + i.amount, 0) };
  }

  if (acc.kind === 'bank') {
    const keys = new Set<string>();
    let remaining = 0;
    for (const p of ledger.postings) {
      if (p.ref !== refKey || !p.txId || p.date < period.start || p.date > period.end) continue;
      const t = txById.get(p.txId);
      if (!t || transferInfo(data, resolved, txById, t, period)?.kind !== 'missing') continue;
      keys.add(`tx:${p.txId}`);
      remaining += p.amount;
    }
    return { mode: 'transfers', keys, carried: new Set(), remaining };
  }
  return undefined;
}
