/**
 * Fortryd en hel sektion af ændringerne siden en version (fx alle nye transaktioner) – eller udvalgte linjer i den.
 * Resten af dine data røres ikke. Bruges af "Ændringer siden" under Versioner.
 */
import type { AppData } from './types';

export type RevertSection = 'txAdded' | 'txRemoved' | 'txChanged' | 'notes' | 'categories' | 'accounts' | 'periods' | 'pairing';

/** Kategorier, der bruges et sted (så de ikke fjernes, selvom de er nye siden versionen). */
function usedCategories(d: AppData): Set<string> {
  const s = new Set<string>();
  const add = (id?: string) => id && s.add(id);
  for (const t of d.txs) { add(t.manual?.categoryId); t.splits?.forEach((x) => add(x.categoryId)); }
  for (const r of d.rules) { add(r.then?.categoryId); r.splits?.forEach((x) => add(x.cls?.categoryId)); }
  for (const a of d.accounts) add(a.defaultCategoryId);
  for (const v of d.valuations) v.adjustments.forEach((x) => add(x.categoryId));
  for (const o of d.openItems) add(o.categoryId);
  // Overkategorier til de brugte skal også blive.
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of d.categories) if (s.has(c.id) && c.parentId && !s.has(c.parentId)) { s.add(c.parentId); grew = true; }
  }
  return s;
}

/**
 * Gør sektionen som i `before`. Med `only` kun de transaktioner (id'er), der er valgt.
 * Giver de nye data og hvor mange ting, der blev ført tilbage.
 */
export function revertSection(cur: AppData, before: AppData, section: RevertSection, only?: Iterable<string>): { data: AppData; count: number } {
  const pick = only ? new Set(only) : undefined;
  const sel = (id: string) => !pick || pick.has(id);
  const bTx = new Map(before.txs.map((t) => [t.id, t]));
  const cTx = new Set(cur.txs.map((t) => t.id));

  switch (section) {
    case 'txAdded': {
      const drop = new Set(cur.txs.filter((t) => !bTx.has(t.id) && sel(t.id)).map((t) => t.id));
      if (!drop.size) return { data: cur, count: 0 };
      const bImp = new Set((before.imports ?? []).map((r) => r.id));
      const imports = (cur.imports ?? [])
        .map((r) => ({ ...r, txIds: r.txIds.filter((id) => !drop.has(id)) }))
        .filter((r) => r.txIds.length || bImp.has(r.id));
      const txs = cur.txs.filter((t) => !drop.has(t.id)).map((t) => (t.pairWith && drop.has(t.pairWith) ? { ...t, pairWith: undefined } : t));
      return { data: { ...cur, txs, imports }, count: drop.size };
    }
    case 'txRemoved': {
      const back = before.txs.filter((t) => !cTx.has(t.id) && sel(t.id));
      return { data: back.length ? { ...cur, txs: [...cur.txs, ...back] } : cur, count: back.length };
    }
    case 'txChanged': {
      // Dit valg på transaktionen (kategori/type/post, opdeling, parring) som før.
      let n = 0;
      const txs = cur.txs.map((t) => {
        const o = bTx.get(t.id);
        if (!o || !sel(t.id)) return t;
        const same = JSON.stringify([t.manual, t.splits, t.pairWith, t.noAutoPair]) === JSON.stringify([o.manual, o.splits, o.pairWith, o.noAutoPair]);
        if (same) return t;
        n++;
        return { ...t, manual: o.manual, splits: o.splits, pairWith: o.pairWith, noAutoPair: o.noAutoPair };
      });
      return { data: n ? { ...cur, txs } : cur, count: n };
    }
    case 'notes': {
      let n = 0;
      const txs = cur.txs.map((t) => {
        const o = bTx.get(t.id);
        if (!o || !sel(t.id) || (o.memo ?? '') === (t.memo ?? '')) return t;
        n++;
        return { ...t, memo: o.memo };
      });
      return { data: n ? { ...cur, txs } : cur, count: n };
    }
    case 'categories': {
      // Kategorierne som før – men nye kategorier, der er i brug, bliver (ellers mister transaktioner deres kategori).
      const bIds = new Set(before.categories.map((c) => c.id));
      const used = usedCategories(cur);
      const keep = cur.categories.filter((c) => !bIds.has(c.id) && used.has(c.id));
      const categories = [...before.categories, ...keep];
      const n = cur.categories.filter((c) => !bIds.has(c.id) && !used.has(c.id)).length
        + before.categories.filter((c) => JSON.stringify(c) !== JSON.stringify(cur.categories.find((x) => x.id === c.id))).length;
      return { data: { ...cur, categories }, count: n };
    }
    case 'accounts': {
      // Posterne og deres værdier som før – nye poster med transaktioner bliver.
      const bIds = new Set(before.accounts.map((a) => a.id));
      const withTx = new Set(cur.txs.map((t) => t.accountId));
      const keep = cur.accounts.filter((a) => !bIds.has(a.id) && withTx.has(a.id));
      const accounts = [...before.accounts.map((a) => ({ ...a, bankLink: cur.accounts.find((x) => x.id === a.id)?.bankLink ?? a.bankLink, bankFetch: cur.accounts.find((x) => x.id === a.id)?.bankFetch })), ...keep];
      const ids = new Set(accounts.map((a) => a.id));
      const keepIds = new Set(keep.map((a) => a.id));
      const valuations = [...before.valuations.filter((v) => ids.has(v.accountId)), ...cur.valuations.filter((v) => keepIds.has(v.accountId))];
      const key = (v: { accountId: string; date: string; value: number }) => `${v.accountId}|${v.date}|${v.value}`;
      const bv = new Set(before.valuations.map(key)), cv = new Set(cur.valuations.map(key));
      const n = cur.accounts.filter((a) => !bIds.has(a.id) && !withTx.has(a.id)).length
        + before.accounts.filter((a) => !cur.accounts.some((x) => x.id === a.id)).length
        + [...cv].filter((k) => !bv.has(k)).length + [...bv].filter((k) => !cv.has(k)).length;
      return { data: { ...cur, accounts, valuations }, count: n };
    }
    case 'periods': {
      const n = cur.periods.filter((p) => !before.periods.some((x) => x.id === p.id)).length + before.periods.filter((p) => !cur.periods.some((x) => x.id === p.id)).length;
      return { data: { ...cur, periods: before.periods }, count: n };
    }
    case 'pairing': {
      // Afstemning, "hører sammen" og afskrivninger som før.
      const settle = new Map(before.periods.map((p) => [p.id, p.settle]));
      const txs = cur.txs.map((t) => { const o = bTx.get(t.id); return o && (o.link ?? null) !== (t.link ?? null) ? { ...t, link: o.link } : t; });
      return {
        data: { ...cur, txs, matches: before.matches, openItems: before.openItems, linkGroups: before.linkGroups, periods: cur.periods.map((p) => (settle.has(p.id) ? { ...p, settle: settle.get(p.id) } : p)) },
        count: 1,
      };
    }
  }
}
