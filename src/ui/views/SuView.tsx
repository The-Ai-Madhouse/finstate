/**
 * SU og fribeløb: hvor meget har du tjent i forhold til, hvad du må tjene ved siden af SU – og hvor ender du?
 * Følger det financial statement, du har åbent (fribeløbet gælder for et kalenderår). Vejledende – SU's indkomstkontrol
 * bygger på Skats tal.
 */
import { useMemo, useState } from 'react';
import { kr } from '../../domain/format';
import { defaultMonths, guessKind, incomeCategories, ratesFor, suIncome, suPaymentMonths, suStatus, type SuIncomeKind, type SuMonth, type SuSettings } from '../../domain/su';
import { useEngine, usePeriod } from '../../store/actions';
import { useStore } from '../../store/store';
import { InfoBox } from '../components/common';
import { SuRatesCard } from '../components/Rates';
import { SuLoanCard } from '../components/SuLoanCard';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const MONTH_LABEL: Record<SuMonth, string> = { su: 'SU', fravalgt: 'Fravalgt', ingen: 'Ingen SU' };
const NEXT: Record<SuMonth, SuMonth> = { su: 'fravalgt', fravalgt: 'ingen', ingen: 'su' };
const KIND_LABEL: Record<SuIncomeKind, string> = { am: 'Tæller (efter AM-bidrag)', plain: 'Tæller fuldt', off: 'Tæller ikke' };
const today = () => new Date().toISOString().slice(0, 10);

export function SuView() {
  const e = useEngine();
  const data = e.data;
  const update = useStore((s) => s.update);
  const period = usePeriod();
  const year = period ? Number(period.start.slice(0, 4)) : new Date().getFullYear();
  const su = data.su;
  const setSu = (f: (s: SuSettings) => SuSettings) => update((d) => ({ ...d, su: f(d.su ?? { level: 'videregaaende', children: 0, years: {} }) }));
  const [extra, setExtra] = useState('');
  const extraOre = Math.round((Number(extra.replace(/\./g, '').replace(',', '.')) || 0) * 92);   // kr. før AM-bidrag → øre efter

  const bank = useMemo(() => suPaymentMonths(data, year), [data, year]);
  if (!su) return <SuSetup year={year} bank={bank} onStart={(months) => setSu(() => ({ level: 'videregaaende', children: 0, years: { [year]: months } }))} />;

  const months = su.years[String(year)] ?? defaultMonths();
  const st = suStatus(data, e.ledger, su, year, today(), extraOre);
  const inc = suIncome(data, e.ledger, su, year);
  const ri = ratesFor(year, su);
  const { rates, exact } = ri;
  const low = su.level === 'ungdom' ? rates.lavesteUngdom : rates.laveste;
  const rateOf = (m: SuMonth) => (m === 'su' ? low : m === 'fravalgt' ? rates.mellemste : rates.hoejeste) * 100;
  const pct = st.fribeloeb ? Math.min(100, (st.earned / st.fribeloeb) * 100) : 0;
  const pctProj = st.fribeloeb ? Math.min(100, (st.projected / st.fribeloeb) * 100) : 0;
  const over = st.margin > 0;
  const near = !over && st.projected >= st.fribeloeb * 0.9;
  const running = st.running;
  const setMonth = (i: number, m: SuMonth) => setSu((s) => {
    const ms = [...(s.years[String(year)] ?? defaultMonths())];
    ms[i] = m;
    return { ...s, years: { ...s.years, [year]: ms } };
  });
  // Forslag: de sidste SU-måneder i året, der ikke er gået endnu.
  const fravalgMonths = st.fravalgNeeded ? months.map((m, i) => ({ m, i })).filter((x) => x.m === 'su' && x.i >= st.monthsDone - 1).slice(-st.fravalgNeeded).map((x) => MONTHS[x.i]) : [];
  const maxBar = Math.max(1, ...inc.map((m) => m.total), ...months.map(rateOf));

  return (
    <div className="stack">
      <h1>SU og fribeløb</h1>
      {!exact && <div className="banner warn">Finstate kender ikke SU-satserne for {year} – {ri.year}-satserne bruges som skøn. Se de nye på su.dk, og skriv dem under "Satser for {year}" nederst.</div>}

      <section className={`hero su-hero ${over ? 'over' : ''}`} aria-label={`Fribeløb ${year}`}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="hero-kicker">Tjent i {year} i forhold til dit fribeløb{running ? ' – indtil nu' : ''}</div>
          <div className="hero-big">{kr(st.earned)}</div>
          <div className="hero-sub">af <b>{kr(st.fribeloeb)}</b> · {st.earned <= st.fribeloeb ? <><b>{kr(st.fribeloeb - st.earned)}</b> tilbage</> : <><b>{kr(st.earned - st.fribeloeb)}</b> over</>}</div>
          <div className="su-meter" role="meter" aria-valuemin={0} aria-valuemax={st.fribeloeb} aria-valuenow={st.earned} aria-label="Tjent af fribeløbet">
            {running && <i className="proj" style={{ width: `${pctProj}%` }} title={`Prognose: ${kr(st.projected)}`} />}
            <i className="now" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <span className={`hero-pill ${over ? 'down' : ''}`}>{running ? `Prognose ${kr(st.projected)}` : over ? 'Over fribeløbet' : 'Under fribeløbet'}</span>
      </section>

      {(over || near) && (
        <div className={`banner ${over ? 'warn' : 'info'} su-advice`}>
          <div>
            {over ? (
              <>
                <b>{running ? `Med dit tempo ender du ca. ${kr(st.margin)} over fribeløbet` : `Du er ${kr(st.margin)} over fribeløbet for ${year}`}.</b>{' '}
                Så skal du betale ca. <b>{kr(st.repay)}</b> SU tilbage{st.repay > 0 ? ' (+ evt. 7 % tillæg)' : ''}{st.suReceived ? '' : ' – dog højst det, du har fået i SU (Finstate har ikke fundet dine SU-udbetalinger)'}.
                {running && st.fravalgNeeded !== undefined && st.fravalgNeeded > 0 && (
                  <div style={{ marginTop: 6 }}>
                    <b>Råd:</b> fravælg SU i {st.fravalgNeeded} {st.fravalgNeeded === 1 ? 'måned' : 'måneder'} (fx {fravalgMonths.join(', ')}). Så stiger fribeløbet med {kr(st.fravalgNeeded * st.perFravalg)}, og du holder dig under.
                    {bank.perMonth > 0 && <> Det koster SU for de måneder – ca. {kr(st.fravalgNeeded * bank.perMonth)} – mod en tilbagebetaling på ca. {kr(st.repay)}. Vælg det, der er billigst.</>}
                  </div>
                )}
                {running && st.fravalgNeeded === undefined && <div style={{ marginTop: 6 }}>Der er ikke SU-måneder nok tilbage til at fravælge sig under grænsen i år.</div>}
              </>
            ) : (
              <><b>Du nærmer dig fribeløbet</b> – prognosen er {kr(st.projected)} af {kr(st.fribeloeb)} ({Math.round(pctProj)} %). Hold øje, før du siger ja til ekstra arbejde.</>
            )}
          </div>
          <a className="btn sm" href="https://www.su.dk/su/naar-du-faar-su/saa-meget-maa-du-tjene/om-aarsfribeloeb" target="_blank" rel="noreferrer noopener">Fravælg SU på su.dk ↗</a>
        </div>
      )}

      <div className="viz-tiles su-tiles">
        <div className="viz-tile"><div className="small ink2">Fribeløb {year}</div><div className="viz-tile-v">{kr(st.fribeloeb)}</div><div className="small muted">{months.filter((m) => m === 'su').length} SU-måneder{su.children ? ` · ${su.children} barn` : ''}</div></div>
        <div className="viz-tile"><div className="small ink2">Prognose for året</div><div className={`viz-tile-v ${over ? 'neg' : ''}`}>{kr(st.projected)}</div><div className="small muted">{running ? 'tjent + tempo de seneste måneder' : 'året er slut'}</div></div>
        <div className="viz-tile"><div className="small ink2">{over ? 'Over grænsen' : 'Luft til grænsen'}</div><div className={`viz-tile-v ${over ? 'neg' : 'pos'}`}>{kr(Math.abs(st.margin))}</div><div className="small muted">{over ? `skøn tilbagebetaling ${kr(st.repay)}` : 'kan tjenes uden tilbagebetaling'}</div></div>
      </div>

      {running && (
        <div className="card">
          <h2>Hvad hvis?</h2>
          <div className="row" style={{ gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <label className="field">Ekstra indtægt resten af året (kr. før AM-bidrag)
              <input inputMode="decimal" value={extra} placeholder="fx 15.000" onChange={(ev) => setExtra(ev.target.value)} aria-label="Ekstra indtægt" />
            </label>
            <InfoBox label="Læs mere">Skriv fx et honorar eller ekstra vagter, du overvejer. Beløbet regnes efter AM-bidrag (× 0,92) og lægges oven i prognosen for året.</InfoBox>
            {extraOre > 0 && <span className="small">Så ender du på <b>{kr(st.projected)}</b> – {st.margin > 0 ? <b className="neg">{kr(st.margin)} over</b> : <b className="pos">{kr(-st.margin)} under</b>} fribeløbet{st.margin > 0 ? `, og du skal betale ca. ${kr(st.repay)} tilbage` : ''}.</span>}
          </div>
        </div>
      )}

      <div className="card">
        <h2>Måned for måned</h2>
        <p className="small ink2" style={{ marginTop: 0 }}>Søjlen er det, du har tjent (efter AM-bidrag); stregen er månedens fribeløb. Klik på en måned under søjlen for at skifte mellem SU, fravalgt og ingen SU. Det er årets sum, der tæller – du må gerne tjene mere i én måned.</p>
        <InfoBox label="Læs mere om månederne">
          Hver måned har sit eget fribeløb, og årets fribeløb er summen: lavest i måneder med SU, højere i måneder, hvor du har fravalgt SU, og højest i måneder uden ret til SU (fx efter endt uddannelse).
          Du må gerne tjene mere i én måned end månedens fribeløb – det er hele årets sum, der tæller. Fravælger du SU i en måned, hæver det fribeløbet med forskellen mellem satserne. Det gør du på su.dk – senest før måneden er slut.
        </InfoBox>
        <div className="su-months">
          {months.map((m, i) => {
            const v = inc[i].total;
            const done = i < st.monthsDone;
            return (
              <div key={i} className="su-month">
                <div className="su-bar" title={`${MONTHS[i]}: tjent ${kr(v)} · fribeløb ${kr(rateOf(m))}`}>
                  <i className={`${v > rateOf(m) ? 'over' : ''} ${done ? '' : 'future'}`} style={{ height: `${(v / maxBar) * 100}%` }} />
                  <em style={{ bottom: `${(rateOf(m) / maxBar) * 100}%` }} />
                </div>
                <div className="small su-v">{v ? kr(v).replace(' kr', '') : '–'}</div>
                <div className="small muted">{MONTHS[i]}</div>
                <button className={`su-status ${m}`} onClick={() => setMonth(i, NEXT[m])} title={`${MONTHS[i]}: ${MONTH_LABEL[m]} – klik for at skifte`}>
                  {MONTH_LABEL[m]}{bank.months[i] && m !== 'su' ? ' ⚠' : ''}
                </button>
              </div>
            );
          })}
        </div>
        {bank.months.some(Boolean) && bank.months.some((x, i) => x !== (months[i] === 'su')) && (
          <div className="row small" style={{ marginTop: 8, gap: 8 }}>
            <span className="ink2">Dine bankdata viser SU-udbetalinger i {bank.months.map((x, i) => (x ? MONTHS[i] : '')).filter(Boolean).join(', ')}.</span>
            <button className="btn sm ghost" onClick={() => setSu((s) => ({ ...s, years: { ...s.years, [year]: bank.months.map((x, i) => (x ? 'su' : months[i] === 'su' ? 'ingen' : months[i])) } }))}>Brug det</button>
          </div>
        )}
      </div>

      <SuLoanCard year={year} />
      <SuSettingsCard su={su} year={year} setSu={setSu} />
      <SuRatesCard su={su} year={year} setSu={setSu} />

      <InfoBox label="Sådan regner Finstate">
        Fribeløbet er summen af 12 månedsfribeløb (før skat, efter AM-bidrag): {kr(low * 100)} i måneder med SU, {kr(rates.mellemste * 100)} i fravalgte måneder og {kr(rates.hoejeste * 100)} i måneder uden ret til SU
        {su.children ? `, plus ${kr(rates.barn * 100)} pr. barn` : ''}{exact ? '' : ` (satserne for ${year} kendes ikke endnu – nærmeste kendte år er brugt)`}. Kilde: su.dk.
        Indkomsten er dine indtægter i Finstate i {year}: løn og freelance med 92 % (efter AM-bidrag), renter fuldt; SU, gaver og overførsler tæller ikke.
        Lønnen tæller som brutto, hvis du har opdelt lønnen med lønsedlen – ellers som udbetalt (netto), og så er tallet for lavt.
        Det er vejledende: SU's indkomstkontrol bygger på Skats tal efter året.
      </InfoBox>
    </div>
  );
}

/** Første gang: forklar og foreslå SU-månederne ud fra bankdata. */
function SuSetup({ year, bank, onStart }: { year: number; bank: { months: boolean[] }; onStart: (m: SuMonth[]) => void }) {
  const found = bank.months.some(Boolean);
  return (
    <div className="stack">
      <h1>SU og fribeløb</h1>
      <div className="card start-card" style={{ maxWidth: 680 }}>
        <h2>Hold øje med dit fribeløb</h2>
        <p className="ink2">Får du SU, må du tjene et vist beløb ved siden af – fribeløbet. Tjener du mere i løbet af året, skal du betale SU tilbage bagefter.
          Finstate lægger din løn og freelance sammen og viser, hvor du står, hvor du ender, og om det kan betale sig at fravælge SU i en måned.</p>
        <p className="small">{found
          ? <>I dine bankdata er der SU-udbetalinger i <b>{bank.months.map((x, i) => (x ? MONTHS[i] : '')).filter(Boolean).join(', ')}</b> {year}. De bruges som dine SU-måneder – du kan rette dem bagefter.</>
          : <>Der er ikke fundet SU-udbetalinger i {year} i dine bankdata, så alle måneder sættes til SU. Du kan rette dem bagefter.</>}</p>
        <button className="btn primary" onClick={() => onStart(found ? bank.months.map((x) => (x ? 'su' : 'ingen')) : defaultMonths())}>Kom i gang med {year}</button>
      </div>
    </div>
  );
}

function SuSettingsCard({ su, year, setSu }: { su: SuSettings; year: number; setSu: (f: (s: SuSettings) => SuSettings) => void }) {
  const e = useEngine();
  const cats = incomeCategories(e.data, e.ledger, year);
  return (
    <div className="card">
      <h2>Indstillinger</h2>
      <div className="row" style={{ gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div className="field">Uddannelse
          <div className="seg" role="radiogroup" aria-label="Uddannelse">
            <button role="radio" aria-checked={su.level === 'videregaaende'} className={su.level === 'videregaaende' ? 'on plain' : ''} onClick={() => setSu((s) => ({ ...s, level: 'videregaaende' }))}>Videregående</button>
            <button role="radio" aria-checked={su.level === 'ungdom'} className={su.level === 'ungdom' ? 'on plain' : ''} onClick={() => setSu((s) => ({ ...s, level: 'ungdom' }))}>Ungdomsuddannelse</button>
          </div>
        </div>
        <label className="field">Børn under 18
          <input type="number" min={0} max={9} className="sm" style={{ width: 80 }} value={su.children} onChange={(ev) => setSu((s) => ({ ...s, children: Math.max(0, Number(ev.target.value) || 0) }))} />
        </label>
      </div>
      <h3 className="md-h" style={{ marginTop: 16 }}>Hvilke indtægter tæller med?</h3>
      <p className="small muted" style={{ marginTop: 2 }}>Al skattepligtig indkomst tæller: løn, feriepenge, freelance og renter. SU, gaver og lignende tæller ikke. Ret, hvis Finstate har gættet forkert.</p>
      {!cats.length ? <p className="small muted">Ingen indtægter i {year} endnu.</p> : (
        <table className="small su-cats">
          <tbody>
            {cats.map((c) => {
              const cat = e.data.categories.find((x) => x.id === c.id);
              const k = su.cats?.[c.id] ?? (cat ? guessKind(cat) : 'off');
              return (
                <tr key={c.id}>
                  <td><b>{c.name}</b><div className="muted">{kr(c.amount)} i {year}</div></td>
                  <td className="num">
                    <div className="seg sm" role="radiogroup" aria-label={`${c.name} tæller`}>
                      {(['am', 'plain', 'off'] as const).map((x) => <button key={x} role="radio" aria-checked={k === x} className={k === x ? 'on plain' : ''} onClick={() => setSu((s) => ({ ...s, cats: { ...s.cats, [c.id]: x } }))}>{KIND_LABEL[x]}</button>)}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <span className="spacer" />
        <button className="btn sm ghost" onClick={() => { if (confirm('Slå SU-sektionen fra? Dine indstillinger slettes.')) useStore.getState().update((d) => ({ ...d, su: undefined })); }}>Slå SU fra</button>
      </div>
    </div>
  );
}
