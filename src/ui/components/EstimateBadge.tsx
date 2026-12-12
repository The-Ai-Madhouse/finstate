/**
 * Mærkat på poster, der følger kurser: er værdien et vejledende estimat (≈) eller din egen (✓)?
 * Dine egne værdier tæller altid; estimatet bruges kun, hvor du ikke har tastet noget.
 */
import { dateShort } from '../../domain/format';
import { tracksPrices, valueSource } from '../../domain/prices';
import type { AppData } from '../../domain/types';
import { useStore } from '../../store/store';

export function EstimateBadge({ data, accountId, date }: { data: AppData; accountId: string; date: string }) {
  if (!tracksPrices(data, accountId)) return null;
  const src = valueSource(data, accountId, date);
  if (!src) return null;
  return src.kind === 'estimate'
    ? <span className="est-chip" title={`Vejledende: beregnet ud fra din beholdning × kurser pr. ${dateShort(src.date)} (se Værdipapirer). Tast selv værdien under Aktiver & passiver – så er det din værdi, der tæller.`}>≈ vejledende · kurser {dateShort(src.date)}</span>
    : <span className="own-chip" title={`Din egen værdi pr. ${dateShort(src.date)} – den tæller. Kurserne bruges kun til estimater imellem dine værdier.`}>✓ din værdi</span>;
}

/** Forklaring under en balance/graf, når mindst én post følger kurser. */
export function EstimateNote({ data, accountIds, date }: { data: AppData; accountIds: string[]; date: string }) {
  const tracked = accountIds.filter((id) => tracksPrices(data, id));
  if (!tracked.length) return null;
  const est = tracked.filter((id) => valueSource(data, id, date)?.kind === 'estimate');
  return (
    <div className="small muted est-note">
      <span className="est-chip">≈</span> = vejledende værdi ud fra kurser{est.length ? ` (${est.map((id) => data.accounts.find((a) => a.id === id)?.name).join(', ')})` : ''}.
      Taster du selv værdien under <button className="link-btn" onClick={() => useStore.getState().goTo({ view: 'balance' })}>Aktiver &amp; passiver</button>, overskriver den estimatet.{' '}
      <button className="link-btn" onClick={() => useStore.getState().goTo({ view: 'securities' })}>Se Værdipapirer</button>
    </div>
  );
}
