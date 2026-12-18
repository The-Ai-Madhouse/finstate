/**
 * Værdipapirer og skat: vælg kontotype (frit depot, aktiesparekonto, pension, børneopsparing) og papirtype (aktie, ETF,
 * investeringsforening …) – og se, hvordan årets gevinst beskattes. Tallene bruges også under Skat.
 */
import { kr } from '../../domain/format';
import { askLimit, DEPOT_HINT, DEPOT_LABEL, depotTypeOf, PAPER_HINT, PAPER_LABEL, paperTaxYear, paperTypeOf, type DepotType, type PaperType } from '../../domain/paperTax';
import type { Account, AppData, Holding } from '../../domain/types';
import { usePeriod } from '../../store/actions';
import { useStore } from '../../store/store';
import { SearchCombo } from './common';

const today = () => new Date().toISOString().slice(0, 10);
const DEPOTS: DepotType[] = ['frit', 'ask', 'pension', 'boern'];
const PAPERS: PaperType[] = ['aktie', 'etf', 'etfKapital', 'forening', 'foreningAkk', 'obligation'];

export function DepotTypePicker({ depot }: { depot: Account }) {
  const update = useStore((s) => s.update);
  const t = depotTypeOf(depot);
  const set = (x: DepotType) => update((d) => ({ ...d, accounts: d.accounts.map((a) => (a.id === depot.id ? { ...a, depotType: x } : a)) }));
  return (
    <div className="depot-type">
      <span className="small ink2"><b>Kontotype</b> – afgør, hvordan gevinsten beskattes</span>
      <div className="seg sm" role="radiogroup" aria-label="Kontotype">
        {DEPOTS.map((x) => <button key={x} role="radio" aria-checked={t === x} className={t === x ? 'on plain' : ''} title={DEPOT_HINT[x]} onClick={() => set(x)}>{DEPOT_LABEL[x]}</button>)}
      </div>
      <span className="small muted">{DEPOT_HINT[t]}{depot.depotType ? '' : ' · gættet ud fra navnet'}</span>
    </div>
  );
}

export function PaperTypePicker({ h, data }: { h: Holding; data: AppData }) {
  const update = useStore((s) => s.update);
  const t = paperTypeOf(data, h);
  return (
    <div className="paper-type" title={PAPER_HINT[t]}>
      <SearchCombo className="sm" ariaLabel="Papirtype" value={t}
        options={PAPERS.map((x) => ({ id: x, label: PAPER_LABEL[x], hint: x === t && !h.paperType ? '· gættet' : undefined }))}
        onChange={(x) => x && update((d) => ({ ...d, holdings: (d.holdings ?? []).map((y) => (y.id === h.id ? { ...y, paperType: x as PaperType } : y)) }))} />
    </div>
  );
}

/** Årets skat af værdipapirerne – pr. depot og papir. */
export function SecuritiesTaxCard() {
  const data = useStore((s) => s.data);
  const setView = useStore((s) => s.setView);
  const period = usePeriod();
  const year = period ? Number(period.start.slice(0, 4)) : new Date().getFullYear();
  const depots = paperTaxYear(data, year, today());
  if (!depots.length) return null;
  return (
    <div className="card">
      <div className="card-head"><h2>Skat af værdipapirer i {year}</h2><button className="btn sm ghost" onClick={() => setView('skat')}>Se hele skatten →</button></div>
      <p className="small ink2" style={{ marginTop: 0 }}>Hvordan gevinsten beskattes, afhænger af kontoen og papiret. <b>Lager</b>: årets stigning beskattes, også uden salg. <b>Ved salg</b>: kun det, du har solgt med gevinst eller tab (gennemsnitsmetoden). Vejledende – din banks skatterapport er facit.</p>
      {depots.map((dp) => {
        const limit = askLimit(year) * 100;
        return (
          <div key={dp.account.id} className="dt-depot">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
              <h3 style={{ margin: 0 }}>{dp.account.name}</h3>
              <span className="chip">{DEPOT_LABEL[dp.type]}</span>
              <span className="spacer" />
              <b>{dp.type === 'frit' ? <>Aktieindkomst {kr(dp.aktie)}{dp.kapital ? <> · kapitalindkomst {kr(dp.kapital)}</> : ''}</> : dp.type === 'boern' ? 'Skattefri' : <>Skat ≈ {kr(dp.bankTax)}</>}</b>
            </div>
            <table className="small dt-table">
              <thead><tr><th>Papir</th><th>Type</th><th>Beskattes</th><th className="num">I {year}</th></tr></thead>
              <tbody>
                {dp.papers.map((p) => (
                  <tr key={p.holding.id}>
                    <td>{p.name}</td>
                    <td>{PAPER_LABEL[p.type]}{p.guessed ? <span className="muted"> · gættet</span> : ''}</td>
                    <td>{p.method === 'lager' ? 'Lager (årets stigning)' : 'Ved salg'}</td>
                    <td className="num">
                      {p.missing ? <span className="muted">mangler kurs</span> : <span className={p.gain < 0 ? 'neg' : ''}>{kr(p.gain)}</span>}
                      {p.method === 'realisation' && p.unrealized !== undefined && <div className="muted">urealiseret {kr(p.unrealized)}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {dp.type === 'ask' && (
              <div className={`small ${dp.deposits !== undefined && dp.deposits > limit ? 'neg' : 'muted'}`}>
                17 % af årets stigning ({kr(dp.lagerGain)}) trækkes af banken på kontoen – ikke på din årsopgørelse. Et tab kan bruges de kommende år.
                {dp.deposits !== undefined && <> Indskud i alt ca. {kr(dp.deposits)} af {kr(limit)} (værdigrænsen for {year}){dp.deposits > limit ? ' – du har sat for meget ind; kontakt banken' : ''}.</>}
              </div>
            )}
            {dp.type === 'pension' && <div className="small muted">Pensionsafkastskat (15,3 %) af årets stigning trækkes af pensionsselskabet – ikke på din årsopgørelse.</div>}
            {dp.type === 'frit' && <div className="small muted">Tæller med under Skat som aktie-/kapitalindkomst. Udbytte tæller via kategorien for udbytte.</div>}
          </div>
        );
      })}
    </div>
  );
}
