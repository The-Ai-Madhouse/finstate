/**
 * Værdipapirer: dine depoter – hvert med sine værdipapirer og sine likvide midler – og kurser, grafer og gevinst.
 * Kursværdierne er vejledende: kurserne hentes udefra (via Finstate på din computer), og de værdier, du selv taster på
 * depotet under Aktiver & passiver, tæller altid i regnskabet.
 */
import { useState } from 'react';
import { dateShort, dateTimeDa, kr } from '../../domain/format';
import { depotNow, depots, holdingsIn, papersAcross, type Depot, type DepotNow } from '../../domain/depots';
import { DEPOT_LABEL } from '../../domain/paperTax';
import { useEngine } from '../../store/actions';
import { useStore } from '../../store/store';
import { DepotCard } from '../components/DepotCard';
import { NewDepotForm } from '../components/DepotParts';
import { SecuritiesTaxCard } from '../components/DepotTax';
import { useFocusIntent } from '../components/NavFocus';

const today = () => new Date().toISOString().slice(0, 10);

export function SecuritiesView() {
  const e = useEngine();
  const data = e.data;
  const goTo = useStore((s) => s.goTo);
  const [picked, setPicked] = useState<string>();
  const [adding, setAdding] = useState(false);
  useFocusIntent('securities', (f) => { if (f.ctx?.open) { setPicked(f.ctx.open); setAdding(false); } });
  const t = today();
  const list = depots(data).map((d) => ({ d, now: depotNow(data, e.ledger, d, t) }));
  const cur = list.find((x) => x.d.account.id === picked) ?? list[0];
  const sum = (f: (n: DepotNow) => number) => list.reduce((s, x) => s + f(x.now), 0);
  const priceDate = list.map((x) => x.now.priceDate).filter(Boolean).sort().pop();
  const fetched = data.settings.pricesFetch;
  return (
    <div className="stack">
      <div className="row">
        <h1 className="grow" style={{ margin: 0 }}>Værdipapirer</h1>
        {!adding && <button className="btn" onClick={() => setAdding(true)}>+ Nyt depot</button>}
      </div>
      {list.length > 0 && (
        <section className="hero" aria-label="Dine depoter i dag">
          <div>
            <div className="hero-kicker">{list.length === 1 ? 'Dit depot i dag' : `Dine ${list.length} depoter i dag`}</div>
            <div className="hero-big">{kr(sum((n) => n.total))}</div>
            <div className="hero-sub">
              <b>{kr(sum((n) => n.papers))}</b> i værdipapirer og <b>{kr(sum((n) => n.cash))}</b> i likvide midler.
              {priceDate && <> Kurser pr. {dateShort(priceDate)}.</>}
              {fetched && !fetched.ok && <> Seneste hentning af kurser ({dateTimeDa(fetched.at)}) fejlede.</>}
            </div>
          </div>
          {priceDate && <span className="hero-pill">≈ estimat ud fra kurser</span>}
        </section>
      )}
      {list.length > 0 && <div className="depot-list">
        {list.map((x) => <DepotTile key={x.d.account.id} d={x.d} now={x.now} papers={holdingsIn(data, x.d).length + x.d.members.filter((a) => !(data.holdings ?? []).some((h) => h.accountId === a.id)).length} on={!adding && x === cur} onPick={() => { setPicked(x.d.account.id); setAdding(false); }} />)}
      </div>}
      {adding ? <NewDepotForm onCancel={() => setAdding(false)} onDone={(id) => { setPicked(id); setAdding(false); }} />
        : cur ? <DepotCard key={cur.d.account.id} info={cur.d} />
        : <div className="card"><div className="ink2">Du har ingen depoter endnu. <button className="link-btn" onClick={() => goTo({ view: 'import', key: 'import:drop' })}>Importér en eksport fra Nordnet</button>, eller opret et depot herover.</div></div>}
      <AcrossCard list={list.map((x) => x.d)} onPick={(id) => { setPicked(id); setAdding(false); }} />
      <SecuritiesTaxCard />
      {priceDate && (
        <div className="banner info sec-explain">
          <div className="small">
            <b>Vejledende – dine egne værdier tæller.</b> Kurserne bruges til at <i>estimere</i> papirernes værdi måned for måned, så nettoformue og grafer følger markedet.
            Taster du selv værdien (fx fra årsopgørelsen eller Nordnet pr. 31.12.) under{' '}
            <button className="link-btn" onClick={() => goTo({ view: 'balance' })}>Aktiver &amp; passiver</button>, er det <b>din</b> værdi, der står i regnskabet –
            estimatet overskrives på den dato og rettes ind efter den. Estimater er markeret med <b>≈</b> i regnskabet og på balancen.
          </div>
        </div>
      )}
    </div>
  );
}

/** Ét depot i oversigten: værdien, og hvor meget der er papirer og likvide midler. */
function DepotTile({ d, now, papers, on, onPick }: { d: Depot; now: DepotNow; papers: number; on: boolean; onPick: () => void }) {
  const base = Math.max(0, now.papers) + Math.max(0, now.cash);
  const pct = base ? (Math.max(0, now.papers) / base) * 100 : 0;
  return (
    <button className={`depot-tile ${on ? 'on' : ''}`} aria-pressed={on} onClick={onPick}>
      <span className="depot-name">{d.account.name}</span>
      <span className="small depot-sub">{DEPOT_LABEL[d.type]}{d.no ? ` · nr. ${d.no}` : ''}</span>
      <span className="depot-val num">{kr(now.total)}</span>
      <span className="depot-bar" aria-hidden>{base > 0 && <><i className="p" style={{ width: `${pct}%` }} /><i className="c" style={{ width: `${100 - pct}%` }} /></>}</span>
      <span className="depot-line"><span><i className="dot p" aria-hidden />Værdipapirer{papers ? ` (${papers})` : ''}</span><b className="num">{kr(now.papers)}</b></span>
      <span className="depot-line"><span><i className="dot c" aria-hidden />Likvide midler</span>{d.cash ? <b className="num">{kr(now.cash)}</b> : <span className="depot-sub">ingen konto</span>}</span>
    </button>
  );
}

/** Alle papirer på tværs af depoterne – så man kan se, når det samme papir ligger flere steder. */
function AcrossCard({ list, onPick }: { list: Depot[]; onPick: (id: string) => void }) {
  const data = useStore((s) => s.data);
  const rows = papersAcross(data, today());
  if (new Set(rows.flatMap((r) => r.parts.map((p) => p.depotId))).size < 2) return null;
  const q = (n: number) => n.toLocaleString('da-DK', { maximumFractionDigits: 4 });
  const name = (id: string) => list.find((d) => d.account.id === id)?.account.name ?? data.accounts.find((a) => a.id === id)?.name ?? '';
  return (
    <div className="card">
      <div className="card-head"><h2>Alle papirer på tværs af depoter</h2></div>
      <div className="table-wrap">
        <table className="small">
          <thead><tr><th>Papir</th><th>Ligger i</th><th className="num">Antal i alt</th><th className="num">Værdi</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td><b>{r.name}</b></td>
                <td><div className="row" style={{ gap: 6 }}>{r.parts.map((p, i) => <button key={i} className="chip chip-btn" onClick={() => onPick(p.depotId)}>{name(p.depotId)}{r.parts.length > 1 ? ` · ${q(p.qty)} stk.` : ''}</button>)}</div></td>
                <td className="num">{q(r.qty)}</td>
                <td className="num">{r.value !== undefined ? kr(r.value) : <span className="muted">mangler kurs</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
