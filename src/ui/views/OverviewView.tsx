import { DEMO } from '../../demo';
import { PHONE } from '../../phone';
import { kindIn } from '../../domain/accountTypes';
import { suStatus } from '../../domain/su';
import { tracksPrices, valueSource } from '../../domain/prices';
import { NoPeriod } from '../components/PeriodPrompt';
import { showcaseData } from '../../domain/showcase';
import { comparePeriod, periodChecks } from '../../domain/engine';
import { dateDa, kr, pctf, signedKr } from '../../domain/format';
import { keyFigures } from '../../domain/insights';
import { useEngine, usePeriod } from '../../store/actions';
import { useStore } from '../../store/store';
import { TrendLine } from '../components/charts';
import { CheckList, Tile } from '../components/common';
import { GuideCard, useGuide } from '../components/Guide';

export function OverviewView() {
  const e = useEngine();
  const period = usePeriod();
  const guide = useGuide();
  const replaceAll = useStore((s) => s.replaceAll);
  const setPeriod = useStore((s) => s.setPeriod);
  const { data } = e;

  if (!period) {
    const firstTime = !data.txs.length && !data.periods.length;
    return (
      <div className="stack" style={{ maxWidth: 860 }}>
        <h1>{firstTime ? 'Velkommen til Finstate' : 'Overblik'}</h1>
        {firstTime && (
          <p className="ink2">
            Dit årlige financial statement – bygget på dobbelt bogholderi og kørende 100 % i din browser. Ingen server, intet login, ingen data ud af maskinen.
            Du starter med at vælge perioden, og så tager guiden dig igennem resten.
          </p>
        )}
        {!data.categories.length && <GuideCard />}
        <NoPeriod />
        {firstTime && (
          <div className="row">
            <span className="muted small">Bruger du allerede Finstate på en anden computer – eller vil du bare se, hvordan det ser ud?</span>
            {!DEMO && <button className="btn" onClick={() => useStore.getState().setView('settings', 'data')}>Hent dine data fra Google Drev</button>}
            <button className="btn" onClick={() => { replaceAll(showcaseData()); setPeriod('p-2026', { replace: true }); }}>Prøv med fiktive demodata</button>
          </div>
        )}
      </div>
    );
  }

  const s = e.statement(period);
  const prevP = comparePeriod(data, period);
  const prev = prevP ? e.statement(prevP) : undefined;
  const k = keyFigures(s);
  const kp = prev ? keyFigures(prev) : undefined;
  const checks = periodChecks(e, period);
  const hasData = data.txs.some((t) => t.date >= period.start && t.date <= period.end);
  const allDone = guide.filter((g) => g.group !== 'result').every((g) => g.status === 'done');
  const errors = checks.filter((c) => c.level === 'error' || c.level === 'warn').length;
  const trend = [...data.periods]
    .filter((p) => p.end <= period.end && p.end > data.settings.bookStart)
    .sort((a, b) => (a.end < b.end ? -1 : 1))
    // Brug kun ikke-overlappende perioder.
    .filter((p, i, arr) => !arr.some((o, j) => j !== i && o.end === p.end && o.start > p.start))
    .map((p) => ({ label: p.name, value: e.statement(p).equityClose }));

  // Depoter, hvis værdi ved periodens slut er et vejledende estimat ud fra kurser.
  const estNames = e.data.accounts.filter((a) => kindIn(a, period) === 'valuation' && tracksPrices(e.data, a.id) && valueSource(e.data, a.id, period.end)?.kind === 'estimate').map((a) => a.name);
  return (
    <div className="stack">
      <section className="hero" aria-label={`Financial statement ${period.name}`}>
        <div>
          <div className="hero-kicker">Financial statement {period.name} · {dateDa(period.start)} – {dateDa(period.end)}</div>
          <div className="hero-big">{hasData ? kr(k.netWorth) : period.name}</div>
          <div className="hero-sub">
            {hasData
              ? <>i nettoformue (egenkapital){prevP ? <> · sammenlignes med <b>{prevP.name}</b></> : ''}{estNames.length > 0 && <> · <span title="Værdien er et vejledende estimat ud fra kurser, fordi du ikke har tastet den pr. periodens slut. Tast den under Aktiver & passiver for at overskrive.">heraf ≈ vejledende ud fra kurser: {estNames.join(', ')}</span></>}</>
              : `Nøgletal, status og udvikling vises her, når du har importeret bankdata for ${period.name}.`}
          </div>
        </div>
        {hasData && <span className={`hero-pill ${k.netWorthDelta < 0 ? 'down' : ''}`}>{k.netWorthDelta >= 0 ? '↑' : '↓'} {signedKr(k.netWorthDelta)} i perioden</span>}
      </section>
      <SuWarning />
      {!allDone && !PHONE && <GuideCard />}
      {hasData && (<>
      <div className="tiles">
        <Tile label="Indtægter" value={kr(k.income)} delta={kp ? `${signedKr(k.income - kp.income)} vs. ${prevP!.name}` : undefined} deltaGood={kp ? k.income >= kp.income : undefined} />
        <Tile label="Udgifter" value={kr(k.expense)} delta={kp ? `${signedKr(k.expense - kp.expense)} vs. ${prevP!.name}` : undefined} deltaGood={kp ? k.expense <= kp.expense : undefined} />
        <Tile label="Opsparingsrate" value={k.savingsRate === null ? '–' : pctf(k.savingsRate)} delta={kp?.savingsRate != null && k.savingsRate !== null ? `${kp.savingsRate <= k.savingsRate ? '+' : '−'}${pctf(Math.abs(k.savingsRate - kp.savingsRate))}-point` : undefined} deltaGood={kp?.savingsRate != null && k.savingsRate !== null ? k.savingsRate >= kp.savingsRate : undefined} />
      </div>
      <div className="grid2">
        <div className="card">
          <div className="card-head">
            <h2>Status for perioden</h2>
            <span className="spacer" />
            <span className={`chip ${errors ? 'review' : 'user'}`}>{errors ? `${errors} punkter at se på` : 'Klar til slideshow'}</span>
          </div>
          <CheckList checks={checks} />
        </div>
        <div className="card">
          <h2>Nettoformue over tid</h2>
          <TrendLine points={trend} />
        </div>
      </div>
      </>)}
    </div>
  );
}

/** På Overblik: advar, når prognosen for SU-fribeløbet nærmer sig eller overskrider grænsen (kun et år, der er i gang). */
function SuWarning() {
  const e = useEngine();
  const period = usePeriod();
  const su = e.data.su;
  if (!su || !period) return null;
  const t = new Date().toISOString().slice(0, 10);
  const year = Number(period.start.slice(0, 4));
  if (year !== Number(t.slice(0, 4))) return null;
  const st = suStatus(e.data, e.ledger, su, year, t);
  if (st.projected < st.fribeloeb * 0.9) return null;
  const over = st.margin > 0;
  return (
    <div className={`banner ${over ? 'warn' : 'info'}`}>
      <span>{over
        ? <><b>SU:</b> med dit tempo ender du ca. {kr(st.margin)} over fribeløbet – det kan koste ca. {kr(st.repay)} i tilbagebetaling.</>
        : <><b>SU:</b> du nærmer dig fribeløbet – prognosen er {kr(st.projected)} af {kr(st.fribeloeb)}.</>}</span>
      <span className="spacer" />
      <button className="btn sm pc-only" onClick={() => useStore.getState().setView('su')}>Se SU →</button>
    </div>
  );
}
