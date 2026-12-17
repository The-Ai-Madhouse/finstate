/**
 * Skat: vejledende årsopgørelse (restskat eller penge tilbage), tjek af forskudsopgørelsen, skattetrin og glemte fradrag.
 * Følger det financial statement, du har åbent (skat gælder for et kalenderår). Alt regnes på din computer ud fra
 * lønsedler, bankdata og det, du skriver ind – Finstate har ingen forbindelse til Skat og indberetter intet.
 */
import { useMemo, useState } from 'react';
import { dateDa, kr } from '../../domain/format';
import { befordring, deductionTotal, findDeductions, kmPerDay, type DedInfo, type DedKey } from '../../domain/fradrag';
import { suPaymentMonths } from '../../domain/su';
import { DEPOT_LABEL, paperIncome, paperTaxYear, type DepotYear } from '../../domain/paperTax';
import { defaultTaxSettings, reopenDeadline, TAX_KIND_HINT, TAX_KIND_LABEL, taxCategories, taxKindOf, taxKindSource, taxSteps, missingRecommended, localRates, withRecommendedCategories, taxStatus, type TaxExtra, type TaxKind, type TaxSettings, type TaxStatus, type TaxYear } from '../../domain/tax';
import { uid } from '../../domain/util';
import { useEngine, usePeriod } from '../../store/actions';
import { useStore } from '../../store/store';
import { InfoBox, SearchCombo } from '../components/common';
import { KOMMUNE_NAVNE, kommuneRates } from '../../domain/kommuner';
import { usePayslipRefresh } from '../payslipRefresh';

type Tab = 'aar' | 'forskud' | 'fradrag';
const TAB_KEY = 'finstate:ui:skatTab';
const OWN = '__egne';
const fmtPct = (v: number) => `${v.toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
const KINDS: TaxKind[] = ['loen', 'b', 'overforsel', 'kapital', 'aktie', 'off'];
const today = () => new Date().toISOString().slice(0, 10);
const readTab = (): Tab => { try { const v = localStorage.getItem(TAB_KEY); return v === 'forskud' || v === 'fradrag' ? v : 'aar'; } catch { return 'aar'; } };
/** "12.345,67" / "12345" → øre. */
const parseKr = (s: string) => Math.round((Number(s.replace(/\s|kr\.?/g, '').replace(/\./g, '').replace(',', '.')) || 0) * 100);
const krIn = (v?: number) => (v ? (v / 100).toLocaleString('da-DK', { maximumFractionDigits: 2 }) : '');

export function SkatView() {
  const e = useEngine();
  const data = e.data;
  const update = useStore((s) => s.update);
  const period = usePeriod();
  const year = period ? Number(period.start.slice(0, 4)) : new Date().getFullYear();
  const tax = data.tax ?? defaultTaxSettings();
  const yr: TaxYear = tax.years[String(year)] ?? {};
  const [tab, setTabState] = useState<Tab>(readTab);
  const setTab = (t: Tab) => { setTabState(t); try { localStorage.setItem(TAB_KEY, t); } catch { /* ok */ } };
  usePayslipRefresh(data.txs);

  const setTax = (f: (s: TaxSettings) => TaxSettings) => update((d) => ({ ...d, tax: f(d.tax ?? defaultTaxSettings()) }));
  const setYear = (f: (y: TaxYear) => TaxYear) => setTax((s) => ({ ...s, years: { ...s.years, [year]: f(s.years[String(year)] ?? {}) } }));

  const deds = useMemo(() => findDeductions(data, e.ledger, tax, year), [data, e.ledger, tax, year]);
  const depots = useMemo(() => paperTaxYear(data, year, today()), [data, year]);
  const st = useMemo(() => taxStatus(data, e.ledger, tax, year, today(), deductionTotal(deds), paperIncome(depots)), [data, e.ledger, tax, year, deds, depots]);
  const openCount = deds.filter((x) => !x.state && !x.info && (x.found > 0 || (x.key === 'befordring' && !yr.km))).length;

  return (
    <div className="stack">
      <h1>Skat</h1>
      <div className="seg tabs-seg" role="tablist" aria-label="Skat">
        <button role="tab" aria-selected={tab === 'aar'} className={tab === 'aar' ? 'on plain' : ''} onClick={() => setTab('aar')}>Årsopgørelse {year}</button>
        <button role="tab" aria-selected={tab === 'forskud'} className={tab === 'forskud' ? 'on plain' : ''} onClick={() => setTab('forskud')}>Forskud</button>
        <button role="tab" aria-selected={tab === 'fradrag'} className={tab === 'fradrag' ? 'on plain' : ''} onClick={() => setTab('fradrag')}>Glemte fradrag{openCount ? <span className="tab-count">{openCount}</span> : null}</button>
      </div>
      {tab === 'aar' && <YearTab st={st} tax={tax} yr={yr} depots={depots} setYear={setYear} setTax={setTax} goFradrag={() => setTab('fradrag')} />}
      {tab === 'forskud' && <ForskudTab st={st} yr={yr} deds={deds} setYear={setYear} />}
      {tab === 'fradrag' && <FradragTab st={st} yr={yr} deds={deds} setYear={setYear} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------

function ResultHero({ st, label }: { st: TaxStatus; label?: string }) {
  const rest = st.result > 0;
  return (
    <section className={`hero tax-hero ${rest ? 'over' : ''}`} aria-label="Resultat">
      <div style={{ flex: '1 1 260px', minWidth: 0 }}>
        <div className="hero-kicker">{label ?? (rest ? `Forventet restskat for ${st.year}` : `Forventet tilbage for ${st.year}`)}</div>
        <div className="hero-big">{kr(Math.abs(st.result))}</div>
        <div className="hero-sub">Skat af året <b>{kr(st.calc.total)}</b> · trukket {st.running && st.projected.monthsAdded ? '(med resten af året) ' : ''}<b>{kr(st.paid.total)}</b></div>
      </div>
      <span className={`hero-pill ${rest ? 'down' : ''}`}>{st.running ? 'Prognose · ≈ vejledende' : '≈ vejledende'}</span>
    </section>
  );
}

function DataNotes({ st, goFradrag }: { st: TaxStatus; goFradrag?: () => void }) {
  const setView = useStore((s) => s.setView);
  const data = useStore((s) => s.data);
  const su = suPaymentMonths(data, st.year);
  const hasSuLine = st.extras.some((x) => /\bsu\b/i.test(x.label));
  const s = st.salary;
  const notes: React.ReactNode[] = [];
  if (s.netOnly.count) notes.push(<><b>{s.netOnly.count} lønudbetalinger ({kr(s.netOnly.amount)}) har ingen lønseddel.</b> Finstate har regnet lønnen før skat ud fra det udbetalte og går ud fra, at skatten er trukket korrekt – så de giver hverken restskat eller penge tilbage. Tilføj lønsedlerne for et præcist tal. <button className="linkish" onClick={() => setView('payslips')}>Gå til Lønsedler →</button></>);
  if (s.splitOnly) notes.push(<>{s.splitOnly} lønninger er opdelt uden lønseddel – AM-bidraget er sat til 8 % af lønnen, og resten af skatten regnes som A-skat.</>);
  if (su.total > 0 && !hasSuLine && !st.overforsel.count) notes.push(<>Der er SU i dine bankdata ({kr(su.total)} udbetalt), men den står ikke i en kategori med skattetypen <b>Overførsel</b>. SU er skattepligtig – sæt SU-kategoriens skattetype under Indstillinger nederst, så regner Finstate skatten af den.</>);
  if (!s.slips && !s.splitOnly && !s.netOnly.count) notes.push(<>Der er ingen løn i {st.year}. Har du løn, så tjek under Indstillinger nederst, at lønkategorien tæller som løn.</>);
  const lr = localRates(data.tax ?? defaultTaxSettings(), st.year);
  if (lr.source === 'avg') notes.push(<>Ingen kommune valgt – landsgennemsnittet for kommune- og kirkeskat er brugt. Vælg din kommune under Indstillinger nederst.</>);
  if (!st.exactRates) notes.push(<>Skattesatserne for {st.year} kendes ikke i Finstate – nærmeste kendte år er brugt.</>);
  if (goFradrag && st.deductions === 0) notes.push(<>Ingen fradrag er regnet med endnu. <button className="linkish" onClick={goFradrag}>Gennemgå glemte fradrag →</button></>);
  if (!notes.length) return null;
  return <div className="banner info tax-notes"><ul>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul></div>;
}

function YearTab({ st, tax, yr, depots, setYear, setTax, goFradrag }: { st: TaxStatus; tax: TaxSettings; yr: TaxYear; depots: DepotYear[]; setYear: (f: (y: TaxYear) => TaxYear) => void; setTax: (f: (s: TaxSettings) => TaxSettings) => void; goFradrag: () => void }) {
  const rest = st.result > 0;
  return (
    <>
      <ResultHero st={st} />
      {st.running && rest && st.result > 3000_00 && (
        <div className="banner warn tax-advice">
          <div><b>Ser det ud til restskat, kan du nå at gøre noget ved det.</b> Ret din forskudsopgørelse på skat.dk, så der trækkes mere resten af året – eller indbetal beløbet frivilligt inden nytår, så slipper du for renter og tillæg. Se fanen Forskud for, hvad der afviger.</div>
          <a className="btn sm" href="https://skat.dk/borger/forskudsopgoerelse" target="_blank" rel="noreferrer noopener">Forskudsopgørelsen på skat.dk ↗</a>
        </div>
      )}
      {!rest && st.result < -1000_00 && (
        <div className="banner info">Ser det rigtigt ud, får du ca. <b>{kr(-st.result)}</b> tilbage, når årsopgørelsen kommer i marts{st.running ? ' – vil du hellere have pengene løbende, kan du rette forskudsopgørelsen' : ''}.</div>
      )}
      <DataNotes st={st} goFradrag={goFradrag} />

      <div className="viz-tiles">
        <div className="viz-tile"><div className="small ink2">Personlig indkomst</div><div className="viz-tile-v">{kr(st.calc.personlig)}</div><div className="small muted">løn efter AM-bidrag og pension{st.extras.length ? ' + anden indkomst' : ''}</div></div>
        <div className="viz-tile"><div className="small ink2">Fradrag</div><div className="viz-tile-v">{kr(st.calc.besk + st.calc.job + st.deductions)}</div><div className="small muted">beskæftigelse {kr(st.calc.besk)}{st.deductions ? ` · dine fradrag ${kr(st.deductions)}` : ''}</div></div>
        <div className="viz-tile"><div className="small ink2">Kapitalindkomst</div><div className={`viz-tile-v ${st.kapital.net < 0 ? 'neg' : ''}`}>{kr(st.kapital.net)}</div><div className="small muted">renter ind {kr(st.kapital.income)} · ud {kr(st.kapital.expense)}</div></div>
      </div>

      {st.b.income > 0 && <HonorarCard st={st} />}
      <StepsCard st={st} />

      <div className="card">
        <h2>Sådan er skatten regnet</h2>
        <table className="tax-table">
          <tbody>
            <tr className="sub-h"><td colSpan={2}>Skat af året</td></tr>
            {st.calc.lines.map((l) => <tr key={l.key}><td>{l.label}{l.note && <span className="muted small"> · {l.note}</span>}</td><td className="num">{kr(l.amount)}</td></tr>)}
            <tr className="sum"><td>Skat i alt</td><td className="num">{kr(st.calc.total)}</td></tr>
            <tr className="sub-h"><td colSpan={2}>Allerede trukket{st.running && st.projected.monthsAdded ? ` (inkl. ${st.projected.monthsAdded} mdr. mere som de seneste)` : ''}</td></tr>
            <tr><td>AM-bidrag</td><td className="num">{kr(st.paid.am)}</td></tr>
            <tr><td>A-skat af løn</td><td className="num">{kr(st.paid.aSkat)}</td></tr>
            {st.paid.overforsel > 0 && <tr><td>Skat af overførsler (SU, dagpenge …)<span className="muted small"> · {kr(st.overforsel.net)} udbetalt ≈ {kr(st.overforsel.gross)} før skat</span></td><td className="num">{kr(st.paid.overforsel)}</td></tr>}
            {st.paid.extras > 0 && <tr><td>Skat af anden indkomst</td><td className="num">{kr(st.paid.extras)}</td></tr>}
            {st.b.income > 0 && <tr><td>Honorarer (B-indkomst)<span className="muted small"> · {kr(st.b.income)} – intet trukket</span></td><td className="num">{kr(0)}</td></tr>}
            {st.paid.udbytte > 0 && <tr><td>Udbytteskat (27 %)</td><td className="num">{kr(st.paid.udbytte)}</td></tr>}
            <tr className="sum"><td>Trukket i alt</td><td className="num">{kr(st.paid.total)}</td></tr>
            <tr className="sum"><td>{rest ? 'Restskat' : 'Tilbage'}</td><td className={`num ${rest ? 'neg' : 'pos'}`}>{kr(Math.abs(st.result))}</td></tr>
          </tbody>
        </table>
      </div>

      {depots.length > 0 && <DepotTaxCard depots={depots} year={st.year} />}
      <ExtrasCard yr={yr} setYear={setYear} udbytte={st.udbytte} />
      <TaxSettingsCard tax={tax} year={st.year} setTax={setTax} />

      <InfoBox label="Sådan regner Finstate">
        Lønnen kommer fra dine lønsedler (løn før skat, A-skat, AM-bidrag, ATP og pension). Løn uden lønseddel regnes om fra det udbetalte. Renter kommer fra dine bankkonti og lån, udbytte fra kategorier, der tæller som udbytte (efter 27 % udbytteskat).
        {st.running ? ' Resten af året regnes som et gennemsnit af de seneste lønmåneder.' : ''} Beskæftigelsesfradrag, jobfradrag, personfradrag, skatteloft og nedslag for renteudgifter er med; satserne er Skatteministeriets for {st.year}.
        Forenklet: én person, fuldt skattepligtig hele året, ingen ægtefælle og ingen virksomhed. Skats årsopgørelse er facit.
      </InfoBox>
    </>
  );
}

function StepsCard({ st }: { st: TaxStatus }) {
  const steps = taxSteps(st);
  const base = st.calc.stepBase;
  const max = Math.max(base * 1.15, steps[Math.min(2, steps.length - 1)].limit * 1.1);
  const pos = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  const next = steps.find((s) => !s.reached);
  const top = [...steps].reverse().find((s) => s.reached);
  return (
    <div className="card">
      <h2>Skattetrin</h2>
      <p className="small ink2" style={{ marginTop: 0 }}>
        {top ? <>Du betaler <b>{top.name.toLowerCase()}</b> af den øverste del af din indkomst</> : <>Du er under personfradraget og betaler ikke bundskat</>}
        {next ? <> – der er <b>{kr(next.left)}</b> til {next.name.toLowerCase()}{st.running ? ' (med prognosen for året)' : ''}.</> : '.'}
      </p>
      <div className="tax-steps" role="img" aria-label={`Grundlag ${kr(base)}`}>
        <div className="tax-track"><i style={{ width: pos(base) }} /></div>
        {steps.map((s) => (
          s.limit <= max && <div key={s.name} className={`tax-mark ${s.reached ? 'on' : ''}`} style={{ left: pos(s.limit) }}><em /><span>{s.name}<br /><b>{kr(s.limit).replace(' kr.', '').replace(' kr', '')}</b></span></div>
        ))}
        <div className="tax-you" style={{ left: pos(base) }}><span>Dig · {kr(base)}</span></div>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>Grundlaget for mellem- og topskat er din personlige indkomst plus pensionsindbetalinger via arbejdsgiveren{st.kapital.net > 0 ? ' og kapitalindkomst over bundfradraget' : ''}. Bundskat betales af det, der er over personfradraget ({kr(st.rates.personfradrag * 100)}).</p>
    </div>
  );
}

function ExtrasCard({ yr, setYear, udbytte }: { yr: TaxYear; setYear: (f: (y: TaxYear) => TaxYear) => void; udbytte: number }) {
  const extras = yr.extras ?? [];
  const set = (id: string, patch: Partial<TaxExtra>) => setYear((y) => ({ ...y, extras: (y.extras ?? []).map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  const add = (label: string, am = false) => setYear((y) => ({ ...y, extras: [...(y.extras ?? []), { id: `x${Date.now().toString(36)}`, label, gross: 0, tax: 0, am }] }));
  return (
    <div className="card">
      <h2>Anden indkomst og aktier</h2>
      <p className="small ink2" style={{ marginTop: 0 }}>Indkomst, hvor du kun ser det udbetalte i banken – fx SU, dagpenge eller et honorar. Skriv beløbet før skat og den skat, der er trukket (står på opgørelsen fra SU, a-kassen eller den, der har betalt).</p>
      {extras.length > 0 && (
        <table className="tax-extras small">
          <thead><tr><th>Hvad</th><th className="num">Før skat</th><th className="num">Trukket skat</th><th>AM-bidrag</th><th /></tr></thead>
          <tbody>
            {extras.map((x) => (
              <tr key={x.id}>
                <td><input className="sm" value={x.label} onChange={(ev) => set(x.id, { label: ev.target.value })} aria-label="Hvad" /></td>
                <td className="num"><KrInput value={x.gross} onChange={(v) => set(x.id, { gross: v })} label={`${x.label} før skat`} /></td>
                <td className="num"><KrInput value={x.tax} onChange={(v) => set(x.id, { tax: v })} label={`${x.label} trukket skat`} /></td>
                <td><label className="row small" style={{ gap: 4 }}><input type="checkbox" checked={!!x.am} onChange={(ev) => set(x.id, { am: ev.target.checked })} /> betales</label></td>
                <td><button className="btn sm ghost" aria-label={`Fjern ${x.label}`} onClick={() => setYear((y) => ({ ...y, extras: (y.extras ?? []).filter((z) => z.id !== x.id) }))}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <button className="btn sm" onClick={() => add('SU')}>+ SU</button>
        <button className="btn sm" onClick={() => add('Dagpenge')}>+ Dagpenge</button>
        <button className="btn sm" onClick={() => add('Honorar (B-indkomst)', true)}>+ Honorar</button>
        <button className="btn sm ghost" onClick={() => add('Anden indkomst')}>+ Andet</button>
      </div>
      <div className="row" style={{ gap: 14, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 16 }}>
        <label className="field">Gevinst/tab ved salg af aktier (kr.)
          <KrInput value={yr.aktieGain} onChange={(v) => setYear((y) => ({ ...y, aktieGain: v || undefined }))} label="Aktiegevinst" allowNegative />
        </label>
        <span className="small muted" style={{ maxWidth: 420 }}>Står i din banks eller Nordnets skatterapport. Tab skrives med minus.{udbytte ? ` Udbytte i året: ${kr(udbytte)} (efter udbytteskat) er allerede med.` : ''}</span>
      </div>
    </div>
  );
}

function KrInput({ value, onChange, label, allowNegative }: { value?: number; onChange: (v: number) => void; label: string; allowNegative?: boolean }) {
  const [txt, setTxt] = useState(krIn(value));
  const [focus, setFocus] = useState(false);
  return (
    <input className="sm num-in" inputMode="decimal" aria-label={label} placeholder="0"
      value={focus ? txt : krIn(value)}
      onFocus={() => { setTxt(krIn(value)); setFocus(true); }}
      onBlur={() => setFocus(false)}
      onChange={(ev) => { setTxt(ev.target.value); const v = parseKr(ev.target.value); onChange(allowNegative ? v : Math.abs(v)); }} />
  );
}

function TaxSettingsCard({ tax, year, setTax }: { tax: TaxSettings; year: number; setTax: (f: (s: TaxSettings) => TaxSettings) => void }) {
  const e = useEngine();
  const update = useStore((s) => s.update);
  const cats = taxCategories(e.data, e.ledger, year);
  const missing = missingRecommended(e.data.categories);
  const pct = (s: string) => Number(s.replace(',', '.')) || 0;
  const lr = localRates(tax, year);
  const setKind = (id: string, k: TaxKind | undefined) => setTax((s) => {
    const c = { ...s.cats };
    if (k) c[id] = k; else delete c[id];
    return { ...s, cats: c };
  });
  const row = (id: string, name: string, amount: number, sub: boolean) => {
    const k = taxKindOf(e.data, tax, id);
    const src = taxKindSource(e.data, tax, id);
    return (
      <tr key={id} className={sub ? 'tax-sub' : ''}>
        <td>
          <b>{name}</b>
          <div className="muted">{kr(amount)} i {year} · {src === 'own' ? <>valgt af dig · <button className="linkish" onClick={() => setKind(id, undefined)}>{sub ? 'arv fra hovedkategorien' : 'gæt igen'}</button></> : src === 'parent' ? 'arvet fra hovedkategorien' : 'gættet ud fra navnet'}</div>
        </td>
        <td className="num">
          <div className="seg sm tax-kind-seg" role="radiogroup" aria-label={`${name} – skattetype`}>
            {KINDS.map((x) => <button key={x} role="radio" aria-checked={k === x} title={TAX_KIND_HINT[x]} className={k === x ? 'on plain' : ''} onClick={() => setKind(id, x)}>{TAX_KIND_LABEL[x]}</button>)}
          </div>
        </td>
      </tr>
    );
  };
  return (
    <div className="card">
      <h2>Indstillinger</h2>
      <div className="row" style={{ gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="field">Din kommune
          <SearchCombo className="sm kommune-combo" ariaLabel="Kommune" placeholder="Vælg kommune" searchPlaceholder="Søg kommune…" emptyText="Ingen kommune matcher"
            value={tax.kommuneName ?? (tax.kommune !== undefined ? OWN : undefined)}
            options={[...KOMMUNE_NAVNE.map((n) => { const r = kommuneRates(n, year)!; return { id: n, label: n, hint: `· ${fmtPct(r.kommune)} + ${fmtPct(r.kirke)}` }; }), { id: OWN, label: 'Andre satser – skriv selv' }]}
            onChange={(v) => setTax((s) => (v === OWN ? { ...s, kommuneName: undefined, kommune: s.kommune ?? lr.kommune, kirke: s.kirke ?? lr.kirke } : { ...s, kommuneName: v || undefined }))} />
        </label>
        {tax.kommuneName === undefined && tax.kommune !== undefined && (
          <>
            <label className="field">Kommuneskat (%)
              <input className="sm" style={{ width: 90 }} inputMode="decimal" defaultValue={String(tax.kommune).replace('.', ',')} onChange={(ev) => setTax((s) => ({ ...s, kommune: pct(ev.target.value) }))} />
            </label>
            <label className="field">Kirkeskat (%)
              <input className="sm" style={{ width: 90 }} inputMode="decimal" disabled={!tax.church} defaultValue={String(tax.kirke ?? '').replace('.', ',')} onChange={(ev) => setTax((s) => ({ ...s, kirke: pct(ev.target.value) }))} />
            </label>
          </>
        )}
        <label className="row small" style={{ gap: 6, paddingBottom: 8 }}><input type="checkbox" checked={tax.church} onChange={(ev) => setTax((s) => ({ ...s, church: ev.target.checked }))} /> Medlem af folkekirken</label>
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>
        {lr.source === 'kommune' ? <>{tax.kommuneName} {year}: kommuneskat <b>{fmtPct(lr.kommune)}</b>{tax.church ? <>, kirkeskat <b>{fmtPct(lr.kirke)}</b></> : ' (ikke medlem af folkekirken – ingen kirkeskat)'}{lr.exact ? '' : ` – satserne for ${year} kendes ikke endnu, nærmeste år er brugt`}. Kilde: Danmarks Statistik.</>
          : lr.source === 'own' ? <>Dine egne satser bruges. De står på din forskudsopgørelse og årsopgørelse.</>
          : <>Ingen kommune valgt – landsgennemsnittet bruges ({fmtPct(lr.kommune)}{tax.church ? ` + ${fmtPct(lr.kirke)} kirkeskat` : ''}). Vælg din kommune for et præcist tal.</>}
      </p>

      <h3 className="md-h" style={{ marginTop: 16 }}>Skattetype for dine indtægter</h3>
      <p className="small muted" style={{ marginTop: 2 }}>
        Skattetypen afgør, hvordan Finstate regner: <b>Løn</b> – skatten er trukket · <b>Honorar (B)</b> – intet er trukket, AM-bidrag og skat betales bagefter ·
        {' '}<b>Overførsel</b> – SU, dagpenge, pension (skat trukket, intet AM-bidrag) · <b>Renter</b> · <b>Udbytte</b> · <b>Skattefri</b> – gaver, refusioner, salg af egne brugte ting.
        En underkategori arver hovedkategoriens type, medmindre du vælger en anden.
      </p>
      {missing.length > 0 && (
        <div className="banner info small tax-rec">
          <div>Forslag: opret {missing.map((m) => (m.parent ? `${m.parent} › ${m.name}` : m.name)).join(', ')} – så kan løn, honorarer og SU holdes adskilt, og skatten regnes rigtigt.</div>
          <button className="btn sm" onClick={() => update((d) => withRecommendedCategories(d))}>Opret dem</button>
        </div>
      )}
      {!cats.length ? <p className="small muted">Ingen indtægter eller renter i {year} endnu.</p> : (
        <table className="small su-cats tax-cats">
          <tbody>
            {cats.flatMap((c) => [row(c.id, c.name, c.amount, false), ...c.children.map((ch) => row(ch.id, ch.name, ch.amount, true))])}
          </tbody>
        </table>
      )}
      <p className="small muted">Renter på lån tæller med, når lånet er en gældspost på din balance, og dets kategori har typen Renter.</p>
    </div>
  );
}

function HonorarCard({ st }: { st: TaxStatus }) {
  const goals = useStore((s) => s.data.goals ?? []);
  const update = useStore((s) => s.update);
  const setView = useStore((s) => s.setView);
  const name = `Skat af honorarer ${st.year}`;
  const goal = goals.find((g) => g.name === name);
  const pct = Math.round(st.b.rate * 100);
  return (
    <div className="card honorar-card">
      <div className="card-head"><h2>Honorarer og freelance (B-indkomst)</h2><span className="chip ded-status todo">Skat ikke trukket</span></div>
      <div className="viz-tiles">
        <div className="viz-tile"><div className="small ink2">Honorarer i {st.year}</div><div className="viz-tile-v">{kr(st.b.income)}</div><div className="small muted">{st.b.count} {st.b.count === 1 ? 'indbetaling' : 'indbetalinger'} · før skat</div></div>
        <div className="viz-tile"><div className="small ink2">Skat af dem</div><div className="viz-tile-v neg">{kr(st.b.tax)}</div><div className="small muted">AM-bidrag + skat – med i restskatten</div></div>
        <div className="viz-tile"><div className="small ink2">Læg til side</div><div className="viz-tile-v">{pct} %</div><div className="small muted">af hvert honorar – ud fra din skat</div></div>
      </div>
      <p className="small ink2" style={{ marginBottom: 8 }}>
        Der er ikke trukket skat af honorarer, så pengene skal betales bagefter. Skriv dem på forskudsopgørelsen (felt for honorarer/B-indkomst), så betaler du løbende i stedet for at få restskat – eller sæt {pct} % til side, hver gang der kommer et honorar ind.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {goal ? (
          <button className="btn sm ghost" onClick={() => setView('goals')}>Se målet "{name}" →</button>
        ) : (
          <button className="btn sm" onClick={() => update((d) => ({ ...d, goals: [...(d.goals ?? []), { id: uid('goal'), name, kind: 'other', target: st.b.tax, saved: 0, deadline: `${st.year + 1}-06-30`, priority: 1, note: `${pct} % af hvert honorar – til restskatten for ${st.year}. Oprettet fra Skat.`, createdAt: new Date().toISOString() }] }))}>
            + Opret et mål: spar {kr(st.b.tax)} op til skatten
          </button>
        )}
        <a className="btn sm ghost" href="https://skat.dk/borger/forskudsopgoerelse" target="_blank" rel="noreferrer noopener">Ret forskudsopgørelsen ↗</a>
      </div>
    </div>
  );
}

function DepotTaxCard({ depots, year }: { depots: DepotYear[]; year: number }) {
  const setView = useStore((s) => s.setView);
  return (
    <div className="card">
      <div className="card-head"><h2>Værdipapirer i {year}</h2><button className="btn sm ghost" onClick={() => setView('securities')}>Ret typer under Værdipapirer →</button></div>
      <table className="small tax-table">
        <tbody>
          {depots.map((dp) => (
            <tr key={dp.account.id}>
              <td><b>{dp.account.name}</b> <span className="chip">{DEPOT_LABEL[dp.type]}{dp.guessed ? ' · gættet' : ''}</span>
                <div className="muted">{dp.type === 'frit'
                  ? `Aktieindkomst ${kr(dp.aktie)}${dp.kapital ? ` · kapitalindkomst ${kr(dp.kapital)}` : ''} – med i beregningen ovenfor`
                  : dp.type === 'ask' ? `Årets stigning ${kr(dp.lagerGain)} · 17 % skat ≈ ${kr(dp.bankTax)} – trækkes af banken på kontoen`
                  : dp.type === 'pension' ? `Årets stigning ${kr(dp.lagerGain)} · pensionsafkastskat ≈ ${kr(dp.bankTax)} – trækkes af pensionsselskabet`
                  : 'Skattefri'}{dp.papers.some((p) => p.missing) ? ' · mangler kurser for nogle papirer' : ''}</div>
              </td>
              <td className="num">{dp.type === 'frit' ? kr(dp.aktie + dp.kapital) : kr(dp.bankTax)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------

function ForskudTab({ st, yr, deds, setYear }: { st: TaxStatus; yr: TaxYear; deds: DedInfo[]; setYear: (f: (y: TaxYear) => TaxYear) => void }) {
  const f = yr.forskud ?? {};
  const setF = (patch: Partial<NonNullable<TaxYear['forskud']>>) => setYear((y) => ({ ...y, forskud: { ...y.forskud, ...patch } }));
  // Finstates tal i samme form som forskudsopgørelsen.
  const mine = { loen: st.projected.gross - st.salary.pensionOwn - st.salary.atp, b: st.b.income, fradrag: st.deductions, kapital: st.kapital.net };
  const rows: { key: keyof typeof mine; label: string; hint: string; neg?: boolean }[] = [
    { key: 'loen', label: 'Lønindkomst (før AM-bidrag)', hint: 'Personlig indkomst · lønindkomst – A-indkomst, hvoraf der betales AM-bidrag' },
    { key: 'b', label: 'Honorarer (B-indkomst)', hint: 'Personlig indkomst · honorarer, freelance m.v., hvor der ikke er trukket skat' },
    { key: 'fradrag', label: 'Fradrag (kørsel, fagforening, a-kasse, gaver, service)', hint: 'Ligningsmæssige fradrag – uden beskæftigelsesfradrag' },
    { key: 'kapital', label: 'Kapitalindkomst (renter ind − renter ud)', hint: 'Renteudgifter skrives med minus', neg: true },
  ];
  const typed = rows.some((r) => f[r.key] !== undefined);
  const off = rows.filter((r) => f[r.key] !== undefined && Math.abs((f[r.key] ?? 0) - mine[r.key]) > Math.max(5000_00, Math.abs(mine[r.key]) * 0.05));
  const openDed = deds.filter((d) => !d.info && !d.auto && d.amount > 0 && !d.state);
  return (
    <>
      <ResultHero st={st} label={st.result > 0 ? `Trækkes der for lidt? Forventet restskat ${st.year}` : `Trækkes der for meget? Forventet tilbage ${st.year}`} />
      <div className="card">
        <h2>Tjek din forskudsopgørelse</h2>
        <p className="small ink2" style={{ marginTop: 0 }}>Forskudsopgørelsen er Skats gæt på dit år – den bestemmer din trækprocent og dit fradrag. Skriv tallene fra din forskudsopgørelse (skat.dk → Forskudsopgørelse), så sammenligner Finstate med det, dine data viser{st.running ? ' for hele året' : ''}.</p>
        <table className="tax-table forskud-table">
          <thead><tr><th /><th className="num">Forskudsopgørelsen</th><th className="num">Finstate</th><th className="num">Forskel</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const v = f[r.key];
              const diff = v === undefined ? undefined : mine[r.key] - v;
              return (
                <tr key={r.key} className={off.includes(r) ? 'off' : ''}>
                  <td><b>{r.label}</b><div className="muted small">{r.hint}</div></td>
                  <td className="num"><KrInput value={v} onChange={(x) => setF({ [r.key]: x })} label={r.label} allowNegative={r.neg} /></td>
                  <td className="num">{kr(mine[r.key])}</td>
                  <td className={`num ${diff && Math.abs(diff) >= 100_00 ? (diff > 0 ? 'neg' : 'pos') : 'muted'}`}>{diff === undefined ? '–' : `${diff > 0 ? '+' : ''}${kr(diff)}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {typed && (off.length ? (
          <div className="banner warn tax-advice" style={{ marginTop: 12 }}>
            <div>
              <b>Din forskudsopgørelse afviger fra dine data:</b>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {off.map((r) => <li key={r.key}>{r.label.split(' (')[0]}: skriv ca. <b>{kr(mine[r.key])}</b> i stedet for {kr(f[r.key] ?? 0)}.</li>)}
              </ul>
            </div>
            <a className="btn sm" href="https://skat.dk/borger/forskudsopgoerelse" target="_blank" rel="noreferrer noopener">Ret på skat.dk ↗</a>
          </div>
        ) : <div className="banner ok" style={{ marginTop: 12 }}>Din forskudsopgørelse passer med dine data (inden for 5 %). 👍</div>)}
        {openDed.length > 0 && <p className="small" style={{ marginBottom: 0 }}>Husk også fradrag, du selv skal skrive ind: {openDed.map((d) => `${d.label.toLowerCase()} (${kr(d.amount)})`).join(', ')}.</p>}
      </div>
      <InfoBox label="Hvorfor betyder det noget?">
        Er forskudsopgørelsen for lav, trækkes der for lidt skat hver måned, og du får restskat – med renter og tillæg, hvis du ikke betaler i tide.
        Er den for høj, låner du Skat penge rentefrit til foråret. Retter du den i løbet af året, fordeles forskellen på de resterende måneder.
        {st.running ? ' Skat retter selv løbende ud fra det, din arbejdsgiver indberetter – men ikke fradrag, renter og anden indkomst.' : ''}
      </InfoBox>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------

function FradragTab({ st, yr, deds, setYear }: { st: TaxStatus; yr: TaxYear; deds: DedInfo[]; setYear: (f: (y: TaxYear) => TaxYear) => void }) {
  const setDed = (k: DedKey, patch: { amount?: number; state?: 'no' | 'done' }) =>
    setYear((y) => ({ ...y, ded: { ...y.ded, [k]: { ...y.ded?.[k], ...patch } } }));
  const ty = Number(today().slice(0, 4));
  const deadline = reopenDeadline(st.year);
  const value = Math.round(deductionTotal(deds) * st.calc.deductionValue);
  const where = st.year === ty ? 'din forskudsopgørelse' : st.year > ty ? 'forskudsopgørelsen for næste år' : 'din årsopgørelse';
  return (
    <>
      <section className="hero" aria-label="Fradrag">
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <div className="hero-kicker">Fradrag i {st.year}, som Finstate har fundet</div>
          <div className="hero-big">{kr(deductionTotal(deds))}</div>
          <div className="hero-sub">giver ca. <b>{kr(value)}</b> mindre i skat · ud over beskæftigelsesfradraget</div>
        </div>
        <span className="hero-pill">{st.year < ty ? (today() < deadline ? `Kan rettes til ${dateDa(deadline)}` : 'Fristen er overskredet') : '≈ vejledende'}</span>
      </section>
      <p className="small ink2">Finstate har gennemgået dine banktransaktioner i {st.year}. <b>Automatisk</b> betyder, at fradraget indberettes af andre – tjek bare, at det står i {where}. Resten skal du selv skrive ind på skat.dk. Markér, når du har klaret det.
        {st.year < ty && today() < deadline && <> Har du glemt noget i {st.year}, kan du stadig rette årsopgørelsen (til {dateDa(deadline)}). Skift år øverst for at se andre år.</>}
      </p>
      <div className="stack ded-list">
        {deds.map((d) => <DedCard key={d.key} d={d} yr={yr} st={st} setDed={setDed} setYear={setYear} />)}
      </div>
      <InfoBox label="Andre fradrag, du skal kende">
        Dobbelt husførelse, flytning for at få arbejde, underholdsbidrag (børnebidrag), private pensionsindbetalinger og fradrag for lønmodtagerudgifter over bundgrænsen findes også – de kan ikke ses sikkert i bankdata. Se skat.dk → Fradrag.
      </InfoBox>
    </>
  );
}

function DedCard({ d, yr, st, setDed, setYear }: { d: DedInfo; yr: TaxYear; st: TaxStatus; setDed: (k: DedKey, p: { amount?: number; state?: 'no' | 'done' }) => void; setYear: (f: (y: TaxYear) => TaxYear) => void }) {
  const [open, setOpen] = useState(false);
  const r = st.rates;
  const saving = Math.round(d.amount * (d.info ? st.calc.deductionValue + r.negKapNedslag : st.calc.deductionValue));
  const status = d.state === 'no' ? 'Ikke relevant' : d.state === 'done' ? (d.auto ? 'Tjekket' : 'Indberettet') : d.auto ? 'Automatisk' : d.amount > 0 || d.found > 0 ? 'Skal indberettes' : d.key === 'befordring' ? 'Udfyld km' : 'Ingen fundet';
  return (
    <div className={`card ded-card ${d.state ?? ''} ${!d.state && !d.auto && (d.amount > 0 || d.found > 0) ? 'todo' : ''}`}>
      <div className="ded-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3 style={{ margin: 0 }}>{d.label}</h3>
          <div className="small ink2">{d.rule}</div>
        </div>
        <div className="ded-amt">
          <div className="ded-v">{kr(d.amount)}</div>
          {d.amount > 0 && <div className="small muted">≈ {kr(saving)} i skat</div>}
          <span className={`chip ded-status ${d.state ?? (d.auto ? 'auto' : 'todo')}`}>{status}</span>
        </div>
      </div>

      {d.key === 'befordring' && (
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 10 }}>
          <label className="field">Km hver vej
            <input className="sm" style={{ width: 90 }} inputMode="decimal" value={yr.km ?? ''} placeholder="fx 30" onChange={(ev) => setYear((y) => ({ ...y, km: Number(ev.target.value.replace(',', '.')) || undefined }))} />
          </label>
          <label className="field">Arbejdsdage i året
            <input className="sm" style={{ width: 90 }} inputMode="numeric" value={yr.days ?? ''} placeholder="fx 216" onChange={(ev) => setYear((y) => ({ ...y, days: Number(ev.target.value) || undefined }))} />
          </label>
          <span className="small muted">{yr.km ? (kmPerDay(yr.km, r) > 0 ? `${kmPerDay(yr.km, r).toLocaleString('da-DK', { maximumFractionDigits: 2 })} kr. pr. dag${yr.days ? ` × ${yr.days} dage = ${kr(befordring(yr, r))}` : ''}` : 'Under 12 km hver vej giver ikke fradrag.') : 'En normal fuldtid er ca. 216 dage (uden ferie og helligdage).'}</span>
        </div>
      )}

      {d.txs.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <button className="linkish small" onClick={() => setOpen(!open)}>{open ? 'Skjul' : 'Vis'} {d.txs.length} {d.txs.length === 1 ? 'transaktion' : 'transaktioner'} ({kr(d.found)}){d.cap && d.found > d.cap ? ` – loftet er ${kr(d.cap)}` : ''}</button>
          {open && (
            <table className="small ded-txs"><tbody>
              {d.txs.map((t) => <tr key={t.id}><td>{dateDa(t.date)}</td><td>{t.text}</td><td className="num">{kr(-t.amount)}</td></tr>)}
            </tbody></table>
          )}
        </div>
      )}
      {d.key === 'service' && d.found > 0 && !d.own && <p className="small" style={{ margin: '8px 0 0' }}>Kun arbejdslønnen giver fradrag – skriv den fra fakturaen herunder.</p>}

      {!d.info && d.key !== 'befordring' && (
        <div className="row small" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
          <label className="row" style={{ gap: 6 }}>{d.key === 'service' ? 'Arbejdsløn' : 'Beløb'} (kr.)
            <KrInput value={d.own ? yr.ded?.[d.key]?.amount : undefined} onChange={(v) => setDed(d.key, { amount: v || undefined })} label={`${d.label} beløb`} />
          </label>
          {!d.own && d.found > 0 && d.key !== 'service' && <span className="muted">Tomt = det fundne beløb</span>}
          {d.own && <button className="linkish" onClick={() => setDed(d.key, { amount: undefined })}>Brug det fundne</button>}
        </div>
      )}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
        {d.state ? (
          <button className="btn sm ghost" onClick={() => setDed(d.key, { state: undefined })}>Fortryd markering</button>
        ) : (
          <>
            <button className="btn sm" onClick={() => setDed(d.key, { state: 'done' })}>{d.auto ? '✓ Står i opgørelsen' : '✓ Indberettet'}</button>
            <button className="btn sm ghost" onClick={() => setDed(d.key, { state: 'no' })}>Ikke relevant</button>
          </>
        )}
        <span className="spacer" />
        <a className="small" href={d.link} target="_blank" rel="noreferrer noopener">Læs om det på skat.dk ↗</a>
      </div>
    </div>
  );
}
