/**
 * Bringer depoterne up to date: finder papirer fra en eksport hos kursleverandøren (via ISIN), henter nye kurser
 * og lægger estimerede depotværdier ind. Bruges af kurskortet og af importen.
 */
import { isUnresolved, withSymbol } from '../domain/brokerTrades';
import { depotIds, fetchFrom, withDepotValues, withPrices } from '../domain/prices';
import { useStore } from '../store/store';
import { PHONE } from '../phone';
import { fetchPrices, searchPapers } from './priceApi';

const today = () => new Date().toISOString().slice(0, 10);

export interface SyncResult {
  /** Papirer, der ikke kunne findes hos kursleverandøren (navn/ISIN). */
  unresolved: string[];
  failed: string[];
  /** Depot-id → antal estimerede værdier. */
  written: Record<string, number>;
}

export async function syncDepots(accountIds?: string[]): Promise<SyncResult> {
  const { update } = useStore.getState();
  const get = () => useStore.getState().data;
  const inScope = (id: string) => !accountIds || accountIds.includes(id);
  const unresolved: string[] = [], failed: string[] = [];
  // 1. Papirer fra en eksport: slå ISIN op.
  // På telefonen kan der ikke slås op eller hentes kurser – kun estimaterne regnes om.
  for (const h of PHONE ? [] : (get().holdings ?? []).filter((x) => isUnresolved(x) && inScope(x.accountId))) {
    try {
      const hit = (await searchPapers(h.isin ?? h.symbol.slice(5)))[0];
      if (hit) update((d) => withSymbol(d, h.id, hit.symbol));
      else unresolved.push(h.name ?? h.isin ?? h.symbol);
    } catch (e) { failed.push(`${h.name ?? h.isin}: ${(e as Error).message}`); }
  }
  // 2. Kurser.
  let newDays = 0;
  const symbols = PHONE ? [] : [...new Set((get().holdings ?? []).filter((h) => !isUnresolved(h) && inScope(h.accountId) && h.changes.length).map((h) => h.symbol))];
  for (const sym of symbols) {
    try {
      const res = await fetchPrices(sym, fetchFrom(get(), sym));
      const known = new Set((get().prices?.[sym]?.days ?? []).map(([x]) => x));
      newDays += res.days.filter(([x]) => !known.has(x)).length;
      update((d) => withPrices(d, res));
    } catch (e) { failed.push(`${sym}: ${(e as Error).message}`); }
  }
  // Husk hvornår der sidst blev hentet (eller forsøgt) – vises på Værdipapirer.
  if (symbols.length || failed.length) {
    update((d) => ({ ...d, settings: { ...d.settings, pricesFetch: { at: new Date().toISOString(), ok: !failed.length, added: newDays, ...(failed.length ? { error: failed.join(' · ') } : {}) } } }));
  }
  // 3. Estimater (dine egne værdier tæller altid – se withDepotValues).
  const written: Record<string, number> = {};
  for (const id of depotIds(get()).filter(inScope)) {
    const r = withDepotValues(get(), id, today());
    update(() => r.data);
    written[id] = r.written;
  }
  return { unresolved, failed, written };
}
