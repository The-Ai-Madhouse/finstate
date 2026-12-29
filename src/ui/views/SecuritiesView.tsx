/**
 * Værdipapirer: beholdning, kurser, grafer og gevinst – samlet ét sted. Alt her er vejledende: kurserne hentes udefra
 * (via Finstate på din computer), og de værdier, du selv taster på depotet under Aktiver & passiver, tæller altid i regnskabet.
 */
import { dateShort, dateTimeDa, kr } from '../../domain/format';
import { anchorOffset, depotIds, depotValueAt } from '../../domain/prices';
import { useStore } from '../../store/store';
import { PricesCard } from '../components/PricesCard';
import { SecuritiesTaxCard } from '../components/DepotTax';

const today = () => new Date().toISOString().slice(0, 10);

export function SecuritiesView() {
  const data = useStore((s) => s.data);
  const goTo = useStore((s) => s.goTo);
  const ids = depotIds(data);
  const t = today();
  const parts = ids.map((id) => {
    const v = depotValueAt(data, id, t);
    return { id, name: data.accounts.find((a) => a.id === id)?.name ?? id, value: v.value + anchorOffset(data, id)(t), priceDate: v.priceDate };
  });
  const total = parts.reduce((s, p) => s + p.value, 0);
  const priceDate = parts.map((p) => p.priceDate).filter(Boolean).sort().pop();
  return (
    <div className="stack">
      <h1>Værdipapirer</h1>
      {ids.length > 0 && (
        <section className="hero" aria-label="Værdipapirer i dag">
          <div>
            <div className="hero-kicker">Dine depoter i dag · vejledende</div>
            <div className="hero-big">{kr(total)}</div>
            <div className="hero-sub">
              Beholdning × kurs{priceDate ? <> pr. <b>{dateShort(priceDate)}</b></> : ''}, justeret til de værdier, du selv har tastet.
              {data.settings.pricesFetch && <> Kurser sidst hentet {dateTimeDa(data.settings.pricesFetch.at)}{data.settings.pricesFetch.ok ? '' : ' (fejlede)'}.</>}
              {parts.length > 1 && <> {parts.map((p) => `${p.name} ${kr(p.value)}`).join(' · ')}.</>}
            </div>
          </div>
          <span className="hero-pill">≈ estimat ud fra kurser</span>
        </section>
      )}
      <div className="banner info sec-explain">
        <div className="small">
          <b>Vejledende – dine egne værdier tæller.</b> Kurserne bruges til at <i>estimere</i> depotets værdi måned for måned, så nettoformue og grafer følger markedet.
          Taster du selv depotets værdi (fx fra årsopgørelsen eller Nordnet pr. 31.12.) under{' '}
          <button className="link-btn" onClick={() => goTo({ view: 'balance' })}>Aktiver &amp; passiver</button>, er det <b>din</b> værdi, der står i regnskabet –
          estimatet overskrives på den dato og rettes ind efter den. Estimater er markeret med <b>≈</b> i regnskabet og på balancen.
        </div>
      </div>
      <PricesCard />
      <SecuritiesTaxCard />
    </div>
  );
}
