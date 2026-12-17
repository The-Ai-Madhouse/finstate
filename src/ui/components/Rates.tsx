/**
 * Satserne bag Skat og SU – pr. år. Viser hvilke satser der bruges, om de er kendt for året (eller et skøn ud fra et
 * andet år), og lader dig hente nye kommuneskatter fra Danmarks Statistik eller selv skrive satserne for et nyt år.
 */
import { useState } from 'react';
import { dateTimeDa, kr } from '../../domain/format';
import { kommuneYears } from '../../domain/kommuner';
import { ratesFor, type SuRates, type SuSettings } from '../../domain/su';
import { localRates, taxRatesFor, type TaxRates, type TaxSettings } from '../../domain/tax';
import { useStore } from '../../store/store';
import { fetchKommuner, mergeKommuneFetch } from '../rateApi';
import { InfoBox } from './common';

const pct = (v: number) => `${(Math.round(v * 10000) / 100).toLocaleString('da-DK')} %`;
const num = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));
const today = () => new Date().toISOString().slice(0, 10);

/** Hent kommuneskatter for året (og året efter, hvis det findes). Returnerer en besked. */
export function useKommuneFetch(year: number) {
  const update = useStore((s) => s.update);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const run = async () => {
    setBusy(true); setMsg(undefined);
    try {
      const ty = Number(today().slice(0, 4));
      const ys = [...new Set([year, ty, ty + 1])].sort();
      let got: Awaited<ReturnType<typeof fetchKommuner>> | undefined;
      // Prøv alle år; Danmarks Statistik afviser hele forespørgslen, hvis ét år ikke findes endnu.
      try { got = await fetchKommuner(ys); } catch { got = await fetchKommuner(ys.filter((y) => y <= Math.max(year, ty))); }
      update((d) => ({ ...d, tax: { ...(d.tax ?? { church: true, years: {} }), kommuneFetch: mergeKommuneFetch(d.tax?.kommuneFetch, got!) } }));
      const fetched = Object.keys(got.years);
      setMsg({ ok: fetched.includes(String(year)), text: fetched.includes(String(year)) ? `Kommuneskatterne for ${fetched.join(', ')} er hentet.` : `Hentet ${fetched.join(', ')} – satserne for ${year} er ikke offentliggjort endnu.` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally { setBusy(false); }
  };
  return { busy, msg, run };
}

/** Kort med årets skattesatser: status, kilde, hent nye kommuneskatter, ret selv. */
export function TaxRatesCard({ tax, year, setTax }: { tax: TaxSettings; year: number; setTax: (f: (s: TaxSettings) => TaxSettings) => void }) {
  const ri = taxRatesFor(year, tax);
  const lr = localRates(tax, year);
  const r = ri.rates;
  const kf = useKommuneFetch(year);
  const [edit, setEdit] = useState(false);
  const kYears = kommuneYears(tax.kommuneFetch);
  const ty = Number(today().slice(0, 4));
  const nextMissing = !kYears.includes(ty + 1) && today().slice(5, 7) >= '10';
  const rows: [string, string][] = [
    ['Personfradrag', kr(r.personfradrag * 100)],
    ['Bundskat', pct(r.bund)],
    ...r.steps.map((s) => [s.name, `${pct(s.rate)} over ${kr(s.limit * 100)}`] as [string, string]),
    ['Skatteloft', pct(r.loft)],
    ['Beskæftigelsesfradrag', `${pct(r.beskRate)}, højst ${kr(r.beskMax * 100)}`],
    ['Jobfradrag', `${pct(r.jobRate)} over ${kr(r.jobLimit * 100)}, højst ${kr(r.jobMax * 100)}`],
    ['Kørselsfradrag', `${r.km[0].toLocaleString('da-DK')} kr./km (25–120 km), ${r.km[1].toLocaleString('da-DK')} kr./km derover`],
    ['Fagforening (loft)', kr(r.fagforening * 100)],
    ['Gaver til velgørenhed (loft)', kr(r.gaver * 100)],
    ['Servicefradrag (loft)', kr(r.service * 100)],
    ['Aktieindkomst: 27 % op til', kr(r.aktieLimit * 100)],
  ];
  return (
    <div className="card">
      <div className="card-head">
        <h2>Satser for {year}</h2>
        <span className={`chip ${ri.exact ? 'ded-status done' : 'ded-status todo'}`}>{ri.own ? 'Dine egne satser' : ri.exact ? `Kendt for ${year}` : `Skøn – ${ri.year}-satser bruges`}</span>
      </div>
      {!ri.exact && <div className="banner warn small" style={{ marginBottom: 10 }}>Finstate kender ikke skattesatserne for {year} endnu – satserne for {ri.year} bruges som skøn. Skriv selv årets satser (de står på skat.dk), eller opdatér Finstate, når de nye satser er med.</div>}
      <table className="small rates-table"><tbody>
        {rows.map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{v}</td></tr>)}
        <tr className="sum"><td>Kommune- og kirkeskat{tax.kommuneName ? ` (${tax.kommuneName})` : lr.source === 'avg' ? ' (landsgennemsnit)' : ' (dine egne)'}</td><td className="num">{pct(lr.kommune / 100)}{lr.kirke ? ` + ${pct(lr.kirke / 100)}` : ''}{lr.exact ? '' : <span className="neg"> · {lr.year}-satser</span>}</td></tr>
      </tbody></table>
      <div className="row small" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
        <button className="btn sm" disabled={kf.busy} onClick={() => void kf.run()}>{kf.busy ? 'Henter …' : '↻ Hent kommuneskatter fra Danmarks Statistik'}</button>
        <span className="muted">{tax.kommuneFetch ? `Sidst hentet ${dateTimeDa(tax.kommuneFetch.at)}` : 'Indbyggede satser'} · kendte år: {kYears.join(', ')}</span>
        <span className="spacer" />
        {ri.own
          ? <button className="btn sm ghost" onClick={() => setTax((s) => { const o = { ...s.rateOverrides }; delete o[String(year)]; return { ...s, rateOverrides: o }; })}>Brug Finstates satser igen</button>
          : <button className="btn sm ghost" onClick={() => setEdit(!edit)}>{edit ? 'Luk' : `Ret satserne for ${year}`}</button>}
      </div>
      {kf.msg && <div className={`banner small ${kf.msg.ok ? 'ok' : 'warn'}`} style={{ marginTop: 8 }}>{kf.msg.text}</div>}
      {nextMissing && !kf.msg && <p className="small muted" style={{ marginBottom: 0 }}>Kommunerne vedtager skatten for {ty + 1} i efteråret – tryk "Hent", når den er offentliggjort.</p>}
      {(edit || ri.own) && <TaxRateEditor year={year} base={r} onSave={(x) => { setTax((s) => ({ ...s, rateOverrides: { ...s.rateOverrides, [year]: x } })); setEdit(false); }} />}
      <InfoBox label="Læs mere om satserne">
        Skattesatserne er Skatteministeriets beløbsgrænser for året (personfradrag, trin, fradrag) og skat.dk. Kommune- og kirkeskat er din kommunes satser fra Danmarks Statistik (tabel PSKAT) –
        de kan hentes igen her, når kommunerne har vedtaget næste års skat. Satserne følger det år, du har åbent: åbner du 2025, bruges 2025-satserne.
        Kender Finstate ikke året endnu, bruges det nærmeste år som skøn, og det står tydeligt – du kan så selv skrive årets satser.
      </InfoBox>
    </div>
  );
}

function TaxRateEditor({ year, base, onSave }: { year: number; base: TaxRates; onSave: (r: TaxRates) => void }) {
  const [v, setV] = useState<TaxRates>(base);
  const f = (label: string, get: (r: TaxRates) => number, set: (r: TaxRates, x: number) => TaxRates, unit: 'kr' | '%') => (
    <label className="field" key={label}>{label} ({unit})
      <input className="sm" inputMode="decimal" defaultValue={(unit === '%' ? Math.round(get(v) * 10000) / 100 : get(v)).toLocaleString('da-DK')}
        onChange={(e) => { const x = num(e.target.value); if (Number.isFinite(x)) setV((r) => set(r, unit === '%' ? x / 100 : x)); }} />
    </label>
  );
  return (
    <div className="rate-editor">
      <p className="small ink2" style={{ marginTop: 0 }}>Dine satser for {year} (udfyldt med dem, der bruges nu). De står på skat.dk under "Skattesatser og beløbsgrænser".</p>
      <div className="rate-grid">
        {f('Personfradrag', (r) => r.personfradrag, (r, x) => ({ ...r, personfradrag: x }), 'kr')}
        {f('Bundskat', (r) => r.bund, (r, x) => ({ ...r, bund: x }), '%')}
        {v.steps.map((s, i) => f(`${s.name} – grænse`, (r) => r.steps[i].limit, (r, x) => ({ ...r, steps: r.steps.map((y, j) => (j === i ? { ...y, limit: x } : y)) }), 'kr'))}
        {f('Beskæftigelsesfradrag', (r) => r.beskRate, (r, x) => ({ ...r, beskRate: x }), '%')}
        {f('Beskæftigelsesfradrag – højst', (r) => r.beskMax, (r, x) => ({ ...r, beskMax: x }), 'kr')}
        {f('Jobfradrag – højst', (r) => r.jobMax, (r, x) => ({ ...r, jobMax: x }), 'kr')}
        {f('Kørsel 25–120 km (kr./km)', (r) => r.km[0], (r, x) => ({ ...r, km: [x, r.km[1]] }), 'kr')}
        {f('Kørsel over 120 km (kr./km)', (r) => r.km[1], (r, x) => ({ ...r, km: [r.km[0], x] }), 'kr')}
        {f('Aktieindkomst – grænse', (r) => r.aktieLimit, (r, x) => ({ ...r, aktieLimit: x }), 'kr')}
      </div>
      <button className="btn sm primary" onClick={() => onSave(v)}>Gem satserne for {year}</button>
    </div>
  );
}

/** SU-satserne for året – status og ret selv. */
export function SuRatesCard({ su, year, setSu }: { su: SuSettings; year: number; setSu: (f: (s: SuSettings) => SuSettings) => void }) {
  const ri = ratesFor(year, su);
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState<SuRates>(ri.rates);
  const fields: [keyof SuRates, string][] = [['laveste', 'Med SU (videregående)'], ['lavesteUngdom', 'Med SU (ungdomsuddannelse)'], ['mellemste', 'Fravalgt SU'], ['hoejeste', 'Uden ret til SU'], ['barn', 'Tillæg pr. barn (år)']];
  return (
    <div className="card">
      <div className="card-head">
        <h2>Satser for {year}</h2>
        <span className={`chip ${ri.exact ? 'ded-status done' : 'ded-status todo'}`}>{ri.own ? 'Dine egne satser' : ri.exact ? `Kendt for ${year}` : `Skøn – ${ri.year}-satser bruges`}</span>
      </div>
      {!ri.exact && <div className="banner warn small" style={{ marginBottom: 10 }}>Finstate kender ikke månedsfribeløbene for {year} – satserne for {ri.year} bruges. Se de nye på su.dk og skriv dem her.</div>}
      <table className="small rates-table"><tbody>
        {fields.map(([k, l]) => <tr key={k}><td>{l}</td><td className="num">{kr(ri.rates[k] * 100)}{k === 'barn' ? '' : ' / md.'}</td></tr>)}
      </tbody></table>
      <div className="row small" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        <a className="btn sm" href="https://www.su.dk/su/naar-du-faar-su/saa-meget-maa-du-tjene/satser-for-maanedsfribeloeb" target="_blank" rel="noreferrer noopener">Se satserne på su.dk ↗</a>
        <span className="spacer" />
        {ri.own
          ? <button className="btn sm ghost" onClick={() => setSu((s) => { const o = { ...s.rates }; delete o[String(year)]; return { ...s, rates: o }; })}>Brug Finstates satser igen</button>
          : <button className="btn sm ghost" onClick={() => { setV(ri.rates); setEdit(!edit); }}>{edit ? 'Luk' : `Ret satserne for ${year}`}</button>}
      </div>
      {edit && !ri.own && (
        <div className="rate-editor">
          <div className="rate-grid">
            {fields.map(([k, l]) => (
              <label className="field" key={k}>{l} (kr.)
                <input className="sm" inputMode="decimal" defaultValue={v[k].toLocaleString('da-DK')} onChange={(e) => { const x = num(e.target.value); if (Number.isFinite(x)) setV((r) => ({ ...r, [k]: x })); }} />
              </label>
            ))}
          </div>
          <button className="btn sm primary" onClick={() => { setSu((s) => ({ ...s, rates: { ...s.rates, [year]: v } })); setEdit(false); }}>Gem satserne for {year}</button>
        </div>
      )}
      <InfoBox label="Læs mere om satserne">
        Månedsfribeløbene er SU's satser for året (før skat, efter AM-bidrag) – lavest i måneder med SU, højere i fravalgte måneder og højest i måneder uden ret til SU.
        Satserne følger det år, du har åbent. Kilde: su.dk ("Satser for månedsfribeløb"). Kender Finstate ikke året, bruges nærmeste år, og det står her.
      </InfoBox>
    </div>
  );
}
