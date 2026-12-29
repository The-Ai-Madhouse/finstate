/**
 * Kommune- og kirkeskatter hentes af Finstate-serveren på din computer fra Danmarks Statistik (server/statbank.ts).
 * I demoen findes ingen server – der svarer vi med de indbyggede satser.
 */
import { DEMO } from '../demo';
import { PHONE } from '../phone';
import { KOMMUNER, LANDSGENNEMSNIT, type KommuneFetch } from '../domain/kommuner';

export async function fetchKommuner(years: number[]): Promise<KommuneFetch> {
  if (DEMO) {
    const out: KommuneFetch = { at: new Date().toISOString(), years: {}, avg: {} };
    for (const y of years) {
      if (!LANDSGENNEMSNIT[y]) continue;
      out.avg[y] = LANDSGENNEMSNIT[y];
      out.years[y] = Object.fromEntries(Object.entries(KOMMUNER).map(([n, v]) => [n, v[y]]));
    }
    if (!Object.keys(out.years).length) throw new Error(`Danmarks Statistik har ikke satserne for ${years.join(', ')} endnu.`);
    return out;
  }
  if (PHONE) throw new Error('Satserne kan kun hentes på computeren. Hent dem dér, så kommer de med hertil.');
  const r = await fetch(`/api/rates/kommuner?years=${years.join(',')}`, { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
  return { at: new Date().toISOString(), ...(j as Omit<KommuneFetch, 'at'>) };
}

/** Flet nyt ind i det, der allerede er hentet. */
export const mergeKommuneFetch = (old: KommuneFetch | undefined, add: KommuneFetch): KommuneFetch =>
  ({ at: add.at, years: { ...old?.years, ...add.years }, avg: { ...old?.avg, ...add.avg } });
