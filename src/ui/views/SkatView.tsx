/**
 * Skat: vejledende årsopgørelse (restskat eller penge tilbage), tjek af forskudsopgørelsen, skattetrin og glemte fradrag.
 * Følger det financial statement, du har åbent (skat gælder for et kalenderår). Alt regnes på din computer ud fra
 * lønsedler, bankdata og det, du skriver ind – Finstate har ingen forbindelse til Skat og indberetter intet.
 */
import { useMemo, useState } from 'react';
import type { Attachment } from '../../domain/types';
import { viewAttachment } from '../components/AttachmentViewer';
import { deleteFile, previewAttachment, saveFile } from '../../store/attachments';
import { pdfLineVariants } from '../payslipPdf';
import { forskudFigures, forskudFound, parseForskudBest, type ForskudDoc } from '../../domain/forskud';
import { aarsFigures, aarsFound, parseAarsopgBest, type AarsDoc, type AarsFigures } from '../../domain/aarsopg';
import { dateDa, kr } from '../../domain/format';
import { befordring, broFradrag, deductionTotal, findDeductions, kmPerDay, privatePensionOf, type DedInfo, type DedKey } from '../../domain/fradrag';
import { suPaymentMonths } from '../../domain/su';
import { DEPOT_LABEL, paperIncome, paperTaxYear, type DepotYear } from '../../domain/paperTax';
import { defaultTaxSettings, reopenDeadline, TAX_KIND_HINT, TAX_KIND_LABEL, taxCategories, taxKindOf, taxKindSource, taxSteps, missingRecommended, localRates, uncountedInterest, withRecommendedCategories, taxStatus, type TaxExtra, type TaxKind, type TaxSettings, type TaxStatus, type TaxYear } from '../../domain/tax';
import { uid } from '../../domain/util';
import { useEngine, usePeriod } from '../../store/actions';
import { useStore } from '../../store/store';
import { InfoBox, SearchCombo } from '../components/common';
import { KOMMUNE_NAVNE, kommuneRates } from '../../domain/kommuner';
import { usePayslipRefresh } from '../payslipRefresh';
import { TaxRatesCard, useKommuneFetch } from '../components/Rates';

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
  const st = useMemo(() => taxStatus(data, e.ledger, tax, year, today(), deductionTotal(deds), { ...paperIncome(depots), privatePension: privatePensionOf(deds) }), [data, e.ledger, tax, year, deds, depots]);
  // Forskudsopgørelsen gælder et år, der ofte ikke er begyndt endnu – så sammenlignes med sidste års tal.
  const prevSt = useMemo(() => {
    if (tab !== 'forskud') return undefined;
    const pd = findDeductions(data, e.ledger, tax, year - 1);
    const pdep = paperTaxYear(data, year - 1, today());
    return taxStatus(data, e.ledger, tax, year - 1, today(), deductionTotal(pd), { ...paperIncome(pdep), privatePension: privatePensionOf(pd) });
  }, [tab, data, e.ledger, tax, year]);
  const openCount = deds.filter((x) => !x.state && !x.info && (x.found > 0 || (x.key === 'befordring' && !yr.km))).length;

  return (
    <div className="stack">
      <h1>Skat</h1>
      <div className="seg tabs-seg" role="tablist" aria-label="Skat">
        <button role="tab" aria-selected={tab === 'aar'} className={tab === 'aar' ? 'on plain' : ''} onClick={() => setTab('aar')}>Årsopgørelse {year}</button>
        <button role="tab" aria-selected={tab === 'forskud'} className={tab === 'forskud' ? 'on plain' : ''} onClick={() => setTab('forskud')}>Forskud</button>
        <button role="tab" aria-selected={tab === 'fradrag'} className={tab === 'fradrag' ? 'on plain' : ''} onClick={() => setTab('fradrag')}>Glemte fradrag{openCount ? <span className="tab-count">{openCount}</span> : null}</button>
      </div>
      <RatesBanner st={st} tax={tax} />
      {tab === 'aar' && <YearTab st={st} tax={tax} yr={yr} depots={depots} deds={deds} setYear={setYear} setTax={setTax} goFradrag={() => setTab('fradrag')} />}
      {tab === 'forskud' && <ForskudTab st={st} prev={prevSt} yr={yr} deds={deds} setYear={setYear} />}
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

function YearTab({ st, tax, yr, depots, deds, setYear, setTax, goFradrag }: { st: TaxStatus; tax: TaxSettings; yr: TaxYear; depots: DepotYear[]; deds: DedInfo[]; setYear: (f: (y: TaxYear) => TaxYear) => void; setTax: (f: (s: TaxSettings) => TaxSettings) => void; goFradrag: () => void }) {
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
      <InfoBox label="Læs mere om restskat og penge tilbage">
        Hvert år sammenligner Skat den skat, du skulle have betalt af året, med det, der er trukket i løn, SU og andet. Er der trukket for lidt, får du restskat; for meget, får du penge tilbage med årsopgørelsen i marts.
        Restskat under ca. 23.000 kr. lægges oven i næste års skat med et tillæg; du kan betale den før med et mindre tillæg – indbetaler du inden nytår, er det helt uden tillæg. Finstates tal er et skøn ud fra dine data.
      </InfoBox>

      <div className="viz-tiles">
        <div className="viz-tile"><div className="small ink2">Personlig indkomst</div><div className="viz-tile-v">{kr(st.calc.personlig)}</div><div className="small muted">løn efter AM-bidrag og pension{st.extras.length ? ' + anden indkomst' : ''}</div></div>
        <div className="viz-tile"><div className="small ink2">Fradrag</div><div className="viz-tile-v">{kr(st.calc.besk + st.calc.job + st.deductions)}</div><div className="small muted">beskæftigelse {kr(st.calc.besk)}{st.deductions ? ` · dine fradrag ${kr(st.deductions)}` : ''}</div></div>
        <div className="viz-tile"><div className="small ink2">Kapitalindkomst</div><div className={`viz-tile-v ${st.kapital.net < 0 ? 'neg' : ''}`}>{kr(st.kapital.net)}</div><div className="small muted">renter ind {kr(st.kapital.income)} · ud {kr(st.kapital.expense)}</div></div>
      </div>

      <AarsCard st={st} yr={yr} setYear={setYear} goFradrag={goFradrag} />
      {st.b.income > 0 && <HonorarCard st={st} />}
      <StepsCard st={st} />

      <div className="card">
        <h2>Sådan er skatten regnet</h2>
        <table className="tax-table">
          <tbody>
            <tr className="sub-h"><td colSpan={2}>Skat af året</td></tr>
            {st.calc.lines.map((l) => <ExplainRow key={l.key} label={<>{l.label}{l.note && <span className="muted small"> · {l.note}</span>}</>} amount={l.amount} explain={l.explain} />)}
            <tr className="sum"><td>Skat i alt</td><td className="num">{kr(st.calc.total)}</td></tr>
            <tr className="sub-h"><td colSpan={2}>Allerede trukket{st.running && st.projected.monthsAdded ? ` (inkl. ${st.projected.monthsAdded} mdr. mere som de seneste)` : ''}</td></tr>
            <ExplainRow label="AM-bidrag" amount={st.paid.am} explain={`Trukket af din arbejdsgiver. ${st.salary.slips} lønsedler giver de præcise tal${st.salary.netOnly.count ? `; ${st.salary.netOnly.count} lønninger uden lønseddel er regnet om fra det udbetalte` : ''}.`} />
            <ExplainRow label="A-skat af løn" amount={st.paid.aSkat} explain={`A-skatten, din arbejdsgiver har trukket efter dit skattekort (trækprocent og fradrag fra forskudsopgørelsen).${st.running && st.projected.monthsAdded ? ` Resten af året (${st.projected.monthsAdded} mdr.) er regnet som gennemsnittet af dine seneste lønmåneder.` : ''}`} />
            {st.paid.overforsel > 0 && <tr><td>Skat af overførsler (SU, dagpenge …)<span className="muted small"> · {kr(st.overforsel.net)} udbetalt ≈ {kr(st.overforsel.gross)} før skat</span></td><td className="num">{kr(st.paid.overforsel)}</td></tr>}
            {st.paid.extras > 0 && <tr><td>Skat af anden indkomst</td><td className="num">{kr(st.paid.extras)}</td></tr>}
            {st.b.income > 0 && <tr><td>Honorarer (B-indkomst)<span className="muted small"> · {kr(st.b.income)} – intet trukket</span></td><td className="num">{kr(0)}</td></tr>}
            {st.paid.udbytte > 0 && <tr><td>Udbytteskat (27 %)</td><td className="num">{kr(st.paid.udbytte)}</td></tr>}
            <tr className="sum"><td>Trukket i alt</td><td className="num">{kr(st.paid.total)}</td></tr>
            <tr className="sum"><td>{rest ? 'Restskat' : 'Tilbage'}</td><td className={`num ${rest ? 'neg' : 'pos'}`}>{kr(Math.abs(st.result))}</td></tr>
          </tbody>
        </table>
        <p className="small muted" style={{ marginBottom: 0 }}>Tryk på en linje for at se, hvordan den er regnet.</p>
      </div>

      <ExpensesCard st={st} deds={deds} goFradrag={goFradrag} />
      {depots.length > 0 && <DepotTaxCard depots={depots} year={st.year} />}
      <ExtrasCard yr={yr} setYear={setYear} udbytte={st.udbytte} />
      <TaxSettingsCard tax={tax} year={st.year} setTax={setTax} />
      <TaxRatesCard tax={tax} year={st.year} setTax={setTax} />

      <InfoBox label="Sådan regner Finstate">
        Lønnen kommer fra dine lønsedler (løn før skat, A-skat, AM-bidrag, ATP og pension). Løn uden lønseddel regnes om fra det udbetalte. Renter kommer fra dine bankkonti og lån, udbytte fra kategorier, der tæller som udbytte (efter 27 % udbytteskat).
        {st.running ? ' Resten af året regnes som et gennemsnit af de seneste lønmåneder.' : ''} Beskæftigelsesfradrag, jobfradrag, personfradrag, skatteloft og nedslag for renteudgifter er med; satserne er Skatteministeriets for {st.year}.
        Forenklet: én person, fuldt skattepligtig hele året, ingen ægtefælle og ingen virksomhed. Skats årsopgørelse er facit.
      </InfoBox>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Skats årsopgørelse: skriv tallene eller importér PDF'en, og se hvor Finstates skøn afviger – og hvorfor.

type AarsKey = keyof AarsFigures;

function AarsCard({ st, yr, setYear, goFradrag }: { st: TaxStatus; yr: TaxYear; setYear: (f: (y: TaxYear) => TaxYear) => void; goFradrag: () => void }) {
  const tax = useStore((s) => s.data.tax) ?? defaultTaxSettings();
  const update = useStore((s) => s.update);
  const a = yr.aars ?? {};
  const [open, setOpen] = useState(false);
  const setA = (patch: Partial<AarsFigures>) => setYear((y) => ({ ...y, aars: { ...y.aars, ...patch } }));
  const mine: Record<AarsKey, number> = {
    personlig: st.calc.personlig, kapital: st.kapital.net, fradrag: st.calc.besk + st.calc.job + st.deductions + st.ekstraPension.amount,
    skattepligtig: st.calc.skattepligtig, skat: st.calc.total, resultat: st.result,
  };
  const rows: { key: AarsKey; label: string; hint: string; neg?: boolean }[] = [
    { key: 'personlig', label: 'Personlig indkomst', hint: 'Løn efter AM-bidrag, SU, honorarer m.m.' },
    { key: 'kapital', label: 'Kapitalindkomst', hint: 'Renter ind − renter ud', neg: true },
    { key: 'fradrag', label: 'Ligningsmæssige fradrag', hint: 'Inkl. beskæftigelsesfradrag' },
    { key: 'skattepligtig', label: 'Skattepligtig indkomst', hint: 'Det, kommuneskatten regnes af' },
    { key: 'skat', label: 'Beregnet skat i alt', hint: 'Inkl. AM-bidrag' },
    { key: 'resultat', label: 'Restskat (+) / tilbage (−)', hint: 'Det endelige tal', neg: true },
  ];
  const typed = rows.filter((r) => a[r.key] !== undefined);
  const off = typed.filter((r) => Math.abs((a[r.key] ?? 0) - mine[r.key]) > Math.max(1000_00, Math.abs(a[r.key] ?? 0) * 0.03));
  const why = (k: AarsKey, diff: number): React.ReactNode => {
    const more = diff > 0; // Finstate har mere end Skat
    switch (k) {
      case 'personlig': return more
        ? <>Finstate har {kr(diff)} mere end Skat. Tæller en indkomst med to gange, eller har en kategori en forkert skattetype (fx en overførsel mellem egne konti sat som løn)? Se skattetyperne under Indstillinger nederst.</>
        : <>Skat har {kr(-diff)} mere. Mangler der lønsedler, SU eller en indtægt, hvis kategori ikke har en skattetype? {st.salary.netOnly.count ? `${st.salary.netOnly.count} lønninger har ingen lønseddel. ` : ''}Se skattetyperne under Indstillinger nederst.</>;
      case 'kapital': return <>Skat har renter, som Finstate {more ? 'ikke har' : 'ikke kender'} – fx fra en bank, et lån eller SU-lånet, som ikke er importeret{more ? ', eller renter der er talt med to gange' : ''}. Renter på årsopgørelsen er indberettet af banken og normalt rigtige.</>;
      case 'fradrag': return more
        ? <>Finstate regner med {kr(diff)} mere i fradrag, end der står på årsopgørelsen. Har du skrevet dem ind på skat.dk? Du kan stadig ændre årsopgørelsen for {st.year} til {dateDa(reopenDeadline(st.year))}. <a href="https://skat.dk/borger/aarsopgoerelse" target="_blank" rel="noreferrer noopener">Årsopgørelsen på skat.dk ↗</a></>
        : <>Skat har {kr(-diff)} mere i fradrag – fx kørsel, fagforening eller a-kasse indberettet af andre. Skriv dem under <button className="linkish" onClick={goFradrag}>Glemte fradrag</button>, så Finstate regner med dem næste gang.</>;
      case 'skattepligtig': return <>Følger af linjerne ovenfor (personlig indkomst + kapitalindkomst − fradrag).</>;
      case 'skat': return <>Følger mest af indkomsten ovenfor. Er kommuneskatten forkert i Finstate, giver det også en forskel – tjek din kommune under Indstillinger.</>;
      case 'resultat': return <>Forskellen er summen af det ovenstående og den skat, der er trukket. Finstates trukne skat er {kr(st.paid.total)}{yr.aarsDoc?.doc.betalt !== undefined ? `, årsopgørelsens ${kr(yr.aarsDoc.doc.betalt)}` : ''}{st.salary.netOnly.count ? ' – lønninger uden lønseddel regnes som korrekt trukket' : ''}.</>;
    }
  };
  const doc = yr.aarsDoc?.doc;
  const lr = localRates(tax, st.year);
  const kommuneName = doc?.kommune && KOMMUNE_NAVNE.find((n) => n.toLowerCase() === doc.kommune!.toLowerCase());
  const showTable = open || typed.length > 0;
  return (
    <div className="card aars-card">
      <h2>Skats årsopgørelse {st.year}</h2>
      <p className="small ink2" style={{ marginTop: 0 }}>
        {st.running ? `Årsopgørelsen for ${st.year} kommer i marts ${st.year + 1}. ` : ''}Årsopgørelsen er facit. Importér PDF'en fra skat.dk – eller skriv tallene – så ser du, hvor Finstates skøn afviger, og hvorfor.
      </p>
      <AarsImport year={st.year} yr={yr} setYear={setYear} onDone={() => setOpen(true)} />
      {a.resultat !== undefined && (
        <div className="viz-tiles" style={{ marginTop: 12, marginBottom: 0 }}>
          <div className={`viz-tile aars-facit ${a.resultat > 0 ? 'rest' : ''}`}><div className="small ink2">Skat siger</div><div className="viz-tile-v">{a.resultat > 0 ? 'Restskat ' : 'Tilbage '}{kr(Math.abs(a.resultat))}</div><div className="small muted">fra årsopgørelsen</div></div>
          <div className="viz-tile"><div className="small ink2">Finstate regner med</div><div className="viz-tile-v">{st.result > 0 ? 'Restskat ' : 'Tilbage '}{kr(Math.abs(st.result))}</div><div className="small muted">{Math.abs(st.result - a.resultat) < 500_00 ? 'passer næsten' : `forskel ${kr(Math.abs(st.result - a.resultat))}`}</div></div>
        </div>
      )}
      {showTable ? (
        <table className="tax-table forskud-table" style={{ marginTop: 10 }}>
          <thead><tr><th /><th className="num">Årsopgørelsen</th><th className="num">Finstate</th><th className="num">Forskel</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const v = a[r.key];
              const diff = v === undefined ? undefined : mine[r.key] - v;
              return (
                <tr key={r.key} className={off.includes(r) ? 'off' : ''}>
                  <td><b>{r.label}</b><div className="muted small">{r.hint}</div></td>
                  <td className="num"><KrInput value={v} onChange={(x) => setA({ [r.key]: x })} label={r.label} allowNegative={r.neg} /></td>
                  <td className="num">{kr(mine[r.key])}</td>
                  <td className={`num ${diff && Math.abs(diff) >= 100_00 ? 'neg' : 'muted'}`}>{diff === undefined ? '–' : `${diff > 0 ? '+' : ''}${kr(diff)}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <button className="btn sm ghost" style={{ marginTop: 8 }} onClick={() => setOpen(true)}>Skriv tallene selv</button>}
      {typed.length > 0 && (off.length ? (
        <div className="banner warn tax-advice" style={{ marginTop: 12 }}>
          <div>
            <b>Her afviger Finstate fra årsopgørelsen – og hvorfor det kan være:</b>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, display: 'grid', gap: 4 }}>
              {off.map((r) => <li key={r.key}><b>{r.label}</b>: {why(r.key, mine[r.key] - (a[r.key] ?? 0))}</li>)}
            </ul>
          </div>
        </div>
      ) : <div className="banner ok" style={{ marginTop: 12 }}>Finstates skøn passer med årsopgørelsen (inden for 3 %). 👍</div>)}
      {doc?.kommunePct !== undefined && Math.abs(doc.kommunePct - lr.kommune) >= 0.01 && (
        <div className="banner info small" style={{ marginTop: 10 }}>
          Årsopgørelsen bruger kommuneskat <b>{doc.kommunePct.toLocaleString('da-DK')} %</b>{doc.kommune ? ` (${doc.kommune})` : ''}, Finstate bruger {lr.kommune.toLocaleString('da-DK')} %.{' '}
          {kommuneName && <button className="linkish" onClick={() => update((x) => ({ ...x, tax: { ...(x.tax ?? defaultTaxSettings()), kommuneName } }))}>Brug {kommuneName} i Finstate</button>}
        </div>
      )}
      {doc && doc.lines.length > 0 && (
        <details className="small" style={{ marginTop: 10 }}>
          <summary>Rubrikker på årsopgørelsen ({doc.lines.length})</summary>
          <table className="small stmt-table" style={{ marginTop: 6 }}><tbody>
            {doc.lines.map((l, i) => <tr key={i}><td>{l.label}</td><td className="muted">rubrik {l.rubrik}</td><td className="num">{kr(l.amount)}</td></tr>)}
          </tbody></table>
        </details>
      )}
    </div>
  );
}

/** Importér årsopgørelsen (PDF): link, forhåndsvisning med PDF'en, og brug tallene først, når du siger til. */
function AarsImport({ year, yr, setYear, onDone }: { year: number; yr: TaxYear; setYear: (f: (y: TaxYear) => TaxYear) => void; onDone: () => void }) {
  const update = useStore((s) => s.update);
  const tax = useStore((s) => s.data.tax) ?? defaultTaxSettings();
  const [st, setSt] = useState<{ file: File; doc?: AarsDoc; error?: string; busy?: boolean; lines?: string[]; ocr?: string }>();
  const pick = async (file?: File) => {
    if (!file) return;
    setSt({ file, busy: true });
    try {
      const { variants, items } = await pdfLineVariants(file, 6);
      let best: ReturnType<typeof parseAarsopgBest> & { ocr?: boolean } = parseAarsopgBest(variants);
      if (!aarsFound(best.doc) && items < 200) {
        setSt({ file, busy: true, ocr: 'Teksten i PDF\'en er tegnet som billede – Finstate læser den (OCR) her på din computer …' });
        const { ocrPdf } = await import('../ocr');
        const o = await ocrPdf(file, 4, (i, n) => setSt({ file, busy: true, ocr: `Læser side ${i} af ${n} (OCR) her på din computer …` }));
        const b2 = parseAarsopgBest(o.variants);
        if (aarsFound(b2.doc) || !items) best = { ...b2, ocr: true };
      }
      setSt(aarsFound(best.doc) ? { file, doc: best.doc, lines: best.lines, ocr: best.ocr ? 'ocr' : undefined } : { file, lines: best.lines, error: 'Finstate kunne ikke genkende tallene i PDF\'en – er det årsopgørelsen fra skat.dk? Se nedenfor, hvad der blev læst.' });
    } catch (e) { setSt({ file, error: `PDF'en kunne ikke læses: ${(e as Error).message}` }); }
  };
  const use = async () => {
    if (!st?.doc) return;
    const doc = st.doc, file = st.file;
    const fig = aarsFigures(doc);
    const old = yr.aarsDoc?.attachment;
    let attachment: Attachment | undefined;
    try { attachment = await saveFile(file, `Årsopgørelse ${doc.year ?? year}`); } catch { /* vises uden fil */ }
    setYear((y) => ({ ...y, aars: { ...y.aars, ...Object.fromEntries(Object.entries(fig).filter(([, v]) => v !== undefined)) }, aarsDoc: { doc, at: new Date().toISOString(), file: file.name, attachment } }));
    if (old) void deleteFile(old);
    setSt(undefined);
    onDone();
  };
  const d = st?.doc;
  const fig = d ? aarsFigures(d) : undefined;
  const url = tax.aarsUrl ?? 'https://skat.dk/borger/aarsopgoerelse';
  return (
    <div className="forskud-import">
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 300px' }}>Link til din årsopgørelse
          <input className="sm" type="url" placeholder="fx https://skat.dk/…" defaultValue={tax.aarsUrl ?? ''} key={tax.aarsUrl ?? ''} aria-label="Link til årsopgørelsen"
            onBlur={(ev) => { const v = ev.target.value.trim(); if (v !== (tax.aarsUrl ?? '')) update((x) => ({ ...x, tax: { ...(x.tax ?? defaultTaxSettings()), aarsUrl: v ? (/^https?:\/\//i.test(v) ? v : `https://${v}`) : undefined } })); }} />
        </label>
        <a className="btn sm" href={url} target="_blank" rel="noreferrer noopener">{tax.aarsUrl ? 'Åbn siden ↗' : 'Årsopgørelsen på skat.dk ↗'}</a>
        <label className="btn sm">{st?.busy ? 'Læser …' : '📄 Importér årsopgørelse (PDF)'}<input type="file" accept="application/pdf,.pdf" hidden onChange={(ev) => { void pick(ev.target.files?.[0]); ev.target.value = ''; }} /></label>
        {yr.aarsDoc?.attachment && <button className="btn sm ghost" onClick={() => viewAttachment(yr.aarsDoc!.attachment!)}>📄 Vis importeret ({yr.aarsDoc.doc.year ?? year})</button>}
      </div>
      {yr.aarsDoc && !st && <p className="small muted" style={{ margin: '6px 0 0' }}>Importeret {dateDa(yr.aarsDoc.at.slice(0, 10))} fra {yr.aarsDoc.file}{yr.aarsDoc.doc.nr && yr.aarsDoc.doc.nr > 1 ? ` · årsopgørelse nr. ${yr.aarsDoc.doc.nr}` : ''}. <button className="linkish" onClick={() => { const at = yr.aarsDoc?.attachment; setYear((y) => ({ ...y, aarsDoc: undefined })); if (at) void deleteFile(at); }}>Fjern</button></p>}
      {st?.busy && st.ocr && <p className="small muted" role="status" style={{ margin: '6px 0 0' }}>{st.ocr}</p>}
      {st?.error && <div className="banner error small" style={{ marginTop: 8 }}>{st.error}</div>}
      {st?.lines && st.error && (
        <details className="small forskud-raw" style={{ marginTop: 8 }} open>
          <summary>Vis teksten, Finstate læste ({st.lines.length} linjer)</summary>
          <p className="muted" style={{ margin: '4px 0' }}>Teksten bliver kun vist her på din computer.</p>
          <pre className="forskud-raw-pre">{st.lines.slice(0, 80).join('\n')}</pre>
          <button className="btn sm ghost" onClick={() => viewAttachment(previewAttachment(st.file, st.file.name))}>📄 Vis PDF</button>
        </details>
      )}
      {d && fig && (
        <div className="stmt-preview">
          <div className="row small" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span><b>{st!.file.name}</b> · årsopgørelse {d.year ?? '?'}{d.nr ? ` nr. ${d.nr}` : ''}{d.kommune ? ` · ${d.kommune} kommune` : ''}</span>
            <button className="btn sm ghost" onClick={() => viewAttachment(previewAttachment(st!.file, st!.file.name))}>📄 Vis PDF</button>
          </div>
          {st?.ocr && <div className="banner info small" style={{ marginTop: 8 }}>Teksten blev læst som billede (OCR) – det kan give læsefejl. <b>Sammenlign tallene med PDF'en</b>, før du bruger dem.</div>}
          {d.year && d.year !== year && <div className="banner warn small" style={{ marginTop: 8 }}>Årsopgørelsen er for {d.year}, men du har {year} åben. Åbn financial statement for {d.year} for at sammenligne med det rigtige år – ellers bliver tallene gemt under {year}.</div>}
          <table className="small stmt-table" style={{ marginTop: 6 }}><tbody>
            {([
              ['Personlig indkomst', fig.personlig], ['Kapitalindkomst', fig.kapital], ['Ligningsmæssige fradrag', fig.fradrag], ['Skattepligtig indkomst', fig.skattepligtig],
              ['Beregnet skat i alt (inkl. AM-bidrag)', fig.skat], ['Betalt i løbet af året', d.betalt],
              [fig.resultat !== undefined && fig.resultat > 0 ? 'Restskat' : 'Overskydende skat (tilbage)', fig.resultat === undefined ? undefined : Math.abs(fig.resultat)],
            ] as [string, number | undefined][]).filter(([, v]) => v !== undefined).map(([l, v]) => <tr key={l}><td>{l}</td><td className="num">{kr(v!)}</td></tr>)}
            {d.kommunePct !== undefined && <tr><td>Kommuneskat / kirkeskat</td><td className="num">{d.kommunePct.toLocaleString('da-DK')} %{d.kirkePct !== undefined ? ` / ${d.kirkePct.toLocaleString('da-DK')} %` : ''}</td></tr>}
          </tbody></table>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="btn sm primary" onClick={() => void use()}>Brug tallene i sammenligningen</button>
            <button className="btn sm ghost" onClick={() => setSt(undefined)}>Annullér</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** En linje i beregningen – tryk for at læse mere. */
function ExplainRow({ label, amount, explain }: { label: React.ReactNode; amount: number; explain?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className={explain ? 'explain-row' : ''} onClick={() => explain && setOpen(!open)} aria-expanded={explain ? open : undefined}>
        <td>{explain && <span className="explain-ico" aria-hidden>{open ? '▾' : '▸'}</span>}{label}</td>
        <td className="num">{kr(amount)}</td>
      </tr>
      {open && explain && <tr className="explain-detail"><td colSpan={2}>{explain}</td></tr>}
    </>
  );
}

/** Satserne for året kendes ikke (eller kommuneskatten er fra et andet år): sig det, og tilbyd at hente/rette. */
function RatesBanner({ st, tax }: { st: TaxStatus; tax: TaxSettings }) {
  const lr = localRates(tax, st.year);
  const kf = useKommuneFetch(st.year);
  if (st.exactRates && lr.exact) return null;
  return (
    <div className="banner warn tax-advice">
      <div>
        {!st.exactRates && <><b>Skattesatserne for {st.year} kendes ikke i Finstate</b> – {st.ratesYear}-satserne bruges som skøn. Ret dem under "Satser for {st.year}" nederst på Årsopgørelse. </>}
        {!lr.exact && <><b>Kommuneskatten for {st.year} er ikke hentet</b> – {lr.year}-satsen bruges. </>}
        {kf.msg && <div className="small" style={{ marginTop: 4 }}>{kf.msg.text}</div>}
      </div>
      {!lr.exact && <button className="btn sm" disabled={kf.busy} onClick={() => void kf.run()}>{kf.busy ? 'Henter …' : '↻ Hent nye kommuneskatter'}</button>}
    </div>
  );
}

/** Udgifter, der giver fradrag: renter på lån og de fradrag, Finstate har fundet – og hvad de er værd. */
function ExpensesCard({ st, deds, goFradrag }: { st: TaxStatus; deds: DedInfo[]; goFradrag: () => void }) {
  const e = useEngine();
  const showTx = useStore((s) => s.showTx);
  const tax = e.data.tax ?? defaultTaxSettings();
  const missed = uncountedInterest(e.data, e.ledger, tax, st.year);
  const loans = st.kapital.items.filter((x) => x.amount < 0);
  const suLoanId = e.data.su?.loan?.accountId;
  const suLoanItem = suLoanId ? st.kapital.items.find((x) => x.accountId === suLoanId) : undefined;
  const stmt = e.data.su?.loan?.statements?.find((x) => x.year === st.year);
  const kk = st.calc.deductionValue;
  const negVal = kk + st.rates.negKapNedslag;
  const used = deds.filter((d) => !d.info && d.amount > 0);
  const totalValue = Math.round(st.kapital.expense * negVal + used.reduce((a, d) => a + d.amount * (d.personal ? kk + st.rates.bund : kk), 0) + st.ekstraPension.amount * kk);
  return (
    <div className="card">
      <div className="card-head"><h2>Udgifter, der giver fradrag</h2><span className="chip ded-status done">≈ {kr(totalValue)} mindre i skat</span></div>
      <table className="small tax-table">
        <tbody>
          <tr className="sub-h"><td colSpan={3}>Renteudgifter (trækkes fra i kapitalindkomsten)</td></tr>
          {loans.length ? loans.map((x) => (
            <tr key={x.key}><td>{x.label}<span className="muted"> · {x.kind === 'loan' ? 'lån på din balance' : 'kategori'}</span></td><td className="num">{kr(-x.amount)}</td><td className="num muted">≈ {kr(Math.round(-x.amount * negVal))}</td></tr>
          )) : <tr><td colSpan={3} className="muted">Ingen renteudgifter fundet i {st.year}.</td></tr>}
          {stmt?.totals?.interestDeductible !== undefined && (
            <tr><td colSpan={3} className="small">
              <b>Kontoudtog for studiegæld {st.year}:</b> fradragsberettigede renter {kr(stmt.totals.interestDeductible)}{stmt.totals.interest !== undefined ? ` (af ${kr(stmt.totals.interest)} tilskrevet)` : ''} – Udbetaling Danmark indberetter dem selv til Skat.
              {suLoanItem && Math.abs(-suLoanItem.amount - stmt.totals.interestDeductible) > 100 && <span className="muted"> Finstate har {kr(-suLoanItem.amount)} på SU-lånet; forskellen er typisk renter, der ikke giver fradrag, eller betalinger, der mangler i bankdata.</span>}
            </td></tr>
          )}
          <tr className="sub-h"><td colSpan={3}>Andre fradrag (fra Glemte fradrag)</td></tr>
          {used.length ? used.map((d) => (
            <tr key={d.key}><td>{d.label}{d.auto ? <span className="muted"> · indberettes automatisk</span> : <span className="muted"> · du skal selv indberette</span>}</td><td className="num">{kr(d.amount)}</td><td className="num muted">≈ {kr(Math.round(d.amount * (d.personal ? kk + st.rates.bund : kk)))}</td></tr>
          )) : <tr><td colSpan={3} className="muted">Ingen endnu. <button className="linkish" onClick={goFradrag}>Gennemgå glemte fradrag →</button></td></tr>}
          {st.ekstraPension.amount > 0 && <tr><td>Ekstra pensionsfradrag<span className="muted"> · {Math.round(st.ekstraPension.rate * 100)} % af pensionsindbetalinger ({kr(st.ekstraPension.base)}) · automatisk</span></td><td className="num">{kr(st.ekstraPension.amount)}</td><td className="num muted">≈ {kr(Math.round(st.ekstraPension.amount * kk))}</td></tr>}
        </tbody>
      </table>
      {missed.length > 0 && (
        <div className="banner info small" style={{ marginTop: 10 }}>
          <div><b>{missed.length} {missed.length === 1 ? 'transaktion' : 'transaktioner'} med "rente" i teksten tæller ikke som renter</b> ({missed.slice(0, 3).map((m) => <button key={m.txId} className="linkish" onClick={() => showTx(m.txId)}>{m.text} {kr(Math.abs(m.amount))}</button>).reduce((a: React.ReactNode[], b, i) => (i ? [...a, ', ', b] : [b]), [])}{missed.length > 3 ? ' …' : ''}). Er det renter, så giv kategorien typen Renter under Indstillinger.</div>
        </div>
      )}
      <InfoBox label="Læs mere om fradrag for udgifter">
        Renter på lån (bolig, bil, SU-lån, kassekredit, forbrugslån) er negativ kapitalindkomst: de trækkes fra i kommune- og kirkeskatten (ca. {(Math.round(kk * 1000) / 10).toLocaleString('da-DK')} %),
        og for de første {st.rates.negKapLimit.toLocaleString('da-DK')} kr. får du {Math.round(st.rates.negKapNedslag * 100)} % ekstra – i alt ca. {(Math.round(negVal * 1000) / 10).toLocaleString('da-DK')} % af renten.
        Bankerne indberetter renterne selv. Renter på lån, der står som gæld på din balance, findes ud fra lånets værdiændring (det, der ikke er afdrag).
        Almindelige udgifter (mad, husleje, tøj) giver ikke fradrag – kun de særlige, som fagforening, a-kasse, kørsel, gaver til velgørenhed og håndværkere. Værdien af et fradrag er ca. {(Math.round(kk * 1000) / 10).toLocaleString('da-DK')} % af beløbet.
      </InfoBox>
    </div>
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
      <InfoBox label="Læs mere om skattetrin">
        Bundskat betales af personlig indkomst over personfradraget. Fra 2026 er der tre trin oven på: mellemskat, topskat og toptopskat (før 2026 var der kun topskat) – hver med sin grænse, der regnes efter AM-bidrag.
        Pensionsindbetalinger via arbejdsgiveren tæller med i grundlaget for de øverste trin, selv om de ikke er udbetalt. Kommuneskat og fradrag påvirker ikke, hvornår du rammer trinnene.
      </InfoBox>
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
      <InfoBox label="Læs mere om anden indkomst">
        Brug det til indkomst, der ikke står i dine kategorier – fx SU, dagpenge eller et honorar fra før, du brugte Finstate. Har du SU eller dagpenge i en kategori med typen Overførsel, er de allerede med (regnet om fra det udbetalte), så skriv dem ikke her også.
        Aktiegevinster fra frie depoter regnes ud fra dine handler under Værdipapirer; brug feltet til gevinst/tab, Finstate ikke kender (fx fra en bank, du ikke har importeret).
      </InfoBox>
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
        <label className="row small" style={{ gap: 6, paddingBottom: 8 }} title="Giver 32 % ekstra pensionsfradrag i stedet for 12 %"><input type="checkbox" checked={!!tax.nearPension} onChange={(ev) => setTax((s) => ({ ...s, nearPension: ev.target.checked || undefined }))} /> Under 15 år til folkepension</label>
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
      <InfoBox label="Læs mere om honorarer">
        Et honorar (fx for en opgave, et foredrag eller freelance uden at være ansat) er B-indkomst: den, der betaler, trækker ikke skat. Du skal betale 8 % AM-bidrag og almindelig skat af beløbet efter AM-bidrag – her ca. {pct} % i alt ud fra din øvrige indkomst.
        Skriv forventede honorarer på forskudsopgørelsen, så kommer skatten med i dit skattekort. Gør du ikke, kommer den som restskat. Har du et CVR-nummer og driver virksomhed, gælder andre regler.
      </InfoBox>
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
      <InfoBox label="Læs mere om skat af værdipapirer">
        Aktier og udloddende foreninger i et frit depot beskattes, når du sælger. ETF'er og akkumulerende foreninger beskattes hvert år af stigningen (lager). Aktieindkomst beskattes med 27 % op til grænsen og 42 % derover.
        Aktiesparekonto: 17 % af årets stigning, trukket af banken. Pension: 15,3 % pensionsafkastskat, trukket af pensionsselskabet. Børneopsparing er skattefri. Papir- og kontotype vælges under Værdipapirer.
      </InfoBox>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------

/** Har året nogen indkomst- eller rentedata i Finstate? */
const hasTaxData = (t: TaxStatus) => t.salary.months.length > 0 || t.overforsel.count > 0 || t.b.count > 0 || t.kapital.items.length > 0;

/**
 * Hvad forskudsopgørelsen sammenlignes med. Forskudsopgørelsen er Skats gæt på et helt år – ofte et år, der ikke er
 * begyndt endnu. Finstate kan ikke kende fremtiden, så:
 *  - året er slut: årets faktiske tal
 *  - året er i gang: prognose for hele året ud fra månederne indtil nu
 *  - ingen tal for året endnu: sidste års faktiske tal ("ændrer intet sig …")
 */
type ForskudBasis = { kind: 'aar' | 'prognose' | 'sidste' | 'ingen'; st: TaxStatus; col: string; text: string };

function forskudBasis(st: TaxStatus, prev?: TaxStatus): ForskudBasis {
  if (hasTaxData(st)) {
    if (!st.running) return { kind: 'aar', st, col: `Dine tal ${st.year}`, text: `${st.year} er slut, så forskudsopgørelsen sammenlignes med årets faktiske tal. Er der rettet noget forkert her, ses det først på årsopgørelsen.` };
    const n = st.salary.months.length;
    return { kind: 'prognose', st, col: `Prognose ${st.year}`, text: n >= 12
      ? `${st.year} er næsten slut, og Finstate har løn for hele året – tallene er stort set årets facit.`
      : `${st.year} er i gang: Finstate har løn for ${n} ${n === 1 ? 'måned' : 'måneder'} og regner resten af året som gennemsnittet af de seneste. Andet (SU, renter, fradrag) er kun det, der er sket indtil nu.${n < 3 ? ' Med så få måneder er prognosen usikker.' : ''}` };
  }
  if (prev && hasTaxData(prev)) return { kind: 'sidste', st: prev, col: `Sidste år (${prev.year})`, text: `Finstate har ingen tal for ${st.year} endnu – året er ikke begyndt, eller der er intet importeret. Forskudsopgørelsen er Skats gæt på ${st.year}, så den sammenlignes med, hvordan ${prev.year} faktisk så ud. Ændrer din indkomst sig (nyt job, mere eller mindre SU, lån), skal du selv regne med det.` };
  return { kind: 'ingen', st, col: 'Finstate', text: `Finstate har ingen tal for ${st.year} eller ${st.year - 1} endnu, så der er intet at sammenligne med. Du kan godt importere eller skrive tallene nu – sammenligningen kommer, når der er data.` };
}

function ForskudTab({ st: cur, prev, yr, deds, setYear }: { st: TaxStatus; prev?: TaxStatus; yr: TaxYear; deds: DedInfo[]; setYear: (f: (y: TaxYear) => TaxYear) => void }) {
  const tax = useStore((s) => s.data.tax) ?? defaultTaxSettings();
  const f = yr.forskud ?? {};
  const setF = (patch: Partial<NonNullable<TaxYear['forskud']>>) => setYear((y) => ({ ...y, forskud: { ...y.forskud, ...patch } }));
  const basis = forskudBasis(cur, prev);
  const st = basis.st;
  const none = basis.kind === 'ingen';
  // Finstates tal i samme form som forskudsopgørelsen.
  const mine = { loen: st.projected.gross - st.salary.pensionOwn - st.salary.atp, b: st.b.income, su: st.overforsel.gross, fradrag: st.deductions, kapital: st.kapital.net };
  const lr = localRates(tax, st.year);
  const kk = (lr.kommune + lr.kirke) / 100;
  // Ca. skat pr. ekstra krone (til "hvad betyder forskellen") – vejledende.
  const rate: Record<keyof typeof mine, number> = {
    loen: st.rates.am + (1 - st.rates.am) * (st.rates.bund + kk), b: st.rates.am + (1 - st.rates.am) * (st.rates.bund + kk),
    su: st.rates.bund + kk, fradrag: kk, kapital: st.kapital.net < 0 ? kk + st.rates.negKapNedslag : kk + st.rates.bund,
  };
  const rows: { key: keyof typeof mine; label: string; hint: string; neg?: boolean; felt?: string }[] = [
    { key: 'loen', label: 'Lønindkomst (før AM-bidrag)', hint: 'Personlig indkomst · lønindkomst – A-indkomst, hvoraf der betales AM-bidrag', felt: 'felt 201' },
    { key: 'b', label: 'Honorarer (B-indkomst)', hint: 'Personlig indkomst · honorarer, freelance m.v., hvor der ikke er trukket skat' },
    { key: 'su', label: 'SU (før skat)', hint: 'Personlig indkomst · stipendier fra SU' },
    { key: 'fradrag', label: 'Fradrag (kørsel, fagforening, a-kasse, gaver, service)', hint: 'Ligningsmæssige fradrag – uden beskæftigelsesfradrag' },
    { key: 'kapital', label: 'Kapitalindkomst (renter ind − renter ud)', hint: 'Renteudgifter skrives med minus', neg: true },
  ];
  const typed = rows.some((r) => f[r.key] !== undefined);
  const off = none ? [] : rows.filter((r) => f[r.key] !== undefined && Math.abs((f[r.key] ?? 0) - mine[r.key]) > Math.max(5000_00, Math.abs(mine[r.key]) * 0.05));
  const openDed = deds.filter((d) => !d.info && !d.auto && d.amount > 0 && !d.state);
  return (
    <>
      {basis.kind === 'prognose' && <ResultHero st={st} label={st.result > 0 ? `Trækkes der for lidt? Forventet restskat ${st.year}` : `Trækkes der for meget? Forventet tilbage ${st.year}`} />}
      <div className="card">
        <h2>Tjek din forskudsopgørelse for {cur.year}</h2>
        <p className="small ink2" style={{ marginTop: 0 }}>Forskudsopgørelsen er Skats gæt på, hvad du tjener i {cur.year} – den bestemmer din trækprocent og dit fradrag. Den laves, før året er gået, så Finstate kan heller ikke kende facit; den kan kun sammenligne med det bedste, der findes.</p>
        <div className={`banner ${basis.kind === 'sidste' || basis.kind === 'ingen' ? 'warn' : 'info'} small forskud-basis`} style={{ margin: '0 0 10px' }}><div><b>{none ? 'Intet at sammenligne med endnu.' : `Sammenlignes med: ${basis.col.toLowerCase()}.`}</b> {basis.text}</div></div>
        <ForskudImport year={cur.year} yr={yr} setYear={setYear} />
        <table className="tax-table forskud-table">
          <thead><tr><th /><th className="num">Forskudsopgørelsen</th><th className="num">{basis.col}</th><th className="num">Forskel</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const v = f[r.key];
              const diff = v === undefined || none ? undefined : mine[r.key] - v;
              return (
                <tr key={r.key} className={off.includes(r) ? 'off' : ''}>
                  <td><b>{r.label}</b><div className="muted small">{r.hint}</div></td>
                  <td className="num"><KrInput value={v} onChange={(x) => setF({ [r.key]: x })} label={r.label} allowNegative={r.neg} /></td>
                  <td className="num">{none ? '–' : kr(mine[r.key])}</td>
                  <td className={`num ${diff && Math.abs(diff) >= 100_00 ? (diff > 0 ? 'neg' : 'pos') : 'muted'}`}>{diff === undefined ? '–' : `${diff > 0 ? '+' : ''}${kr(diff)}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {typed && !none && (off.length ? (
          <div className="banner warn tax-advice" style={{ marginTop: 12 }}>
            <div>
              <b>{basis.kind === 'sidste' ? `Her afviger forskudsopgørelsen fra ${st.year} – overvej om det er rigtigt:` : 'Det bør du rette – og hvorfor:'}</b>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, display: 'grid', gap: 4 }}>
                {off.map((r) => {
                  const diff = mine[r.key] - (f[r.key] ?? 0);
                  // Mere indkomst (eller færre fradrag) end forskudsopgørelsen regner med → der trækkes for lidt.
                  const more = r.key === 'fradrag' ? diff < 0 : diff > 0;
                  const eff = Math.round(Math.abs(diff) * rate[r.key]);
                  return (
                    <li key={r.key}>
                      {basis.kind === 'sidste' ? (
                        <><b>{r.label.split(' (')[0]}</b>: forskudsopgørelsen regner med {kr(f[r.key] ?? 0)}, men i {st.year} var det {kr(mine[r.key])}{r.felt ? ` (${r.felt})` : ''}.{' '}
                          <span className="ink2">Bliver {cur.year} som {st.year}, trækkes der ca. <b>{kr(eff)} for {more ? 'lidt' : 'meget'}</b> i skat. Ved du, at {cur.year} bliver anderledes, så skriv dit eget bedste bud på skat.dk.</span></>
                      ) : (
                        <><b>{r.label.split(' (')[0]}</b>: skriv ca. <b>{kr(mine[r.key])}</b> i stedet for {kr(f[r.key] ?? 0)}{r.felt ? ` (${r.felt})` : ''}.{' '}
                          <span className="ink2">{basis.kind === 'prognose' ? 'Prognosen' : 'Dine tal'} viser {kr(Math.abs(diff))} {diff > 0 ? 'mere' : 'mindre'} end forskudsopgørelsen regner med – så trækkes der ca. <b>{kr(eff)} for {more ? 'lidt' : 'meget'}</b> i skat ({more ? 'restskat' : 'penge tilbage'}){basis.kind === 'aar' ? '' : ', hvis du ikke retter det'}.</span></>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
            <a className="btn sm" href={tax.forskudUrl ?? 'https://skat.dk/borger/forskudsopgoerelse'} target="_blank" rel="noreferrer noopener">Ret på skat.dk ↗</a>
          </div>
        ) : <div className="banner ok" style={{ marginTop: 12 }}>{basis.kind === 'sidste' ? `Forskudsopgørelsen ligner ${st.year} (inden for 5 %). Ændrer intet sig, passer den. 👍` : 'Din forskudsopgørelse passer med dine data (inden for 5 %). 👍'}</div>)}
        {yr.forskudDoc && !none && <ForskudExtraChecks doc={yr.forskudDoc.doc} st={st} year={cur.year} cmp={basis.kind === 'sidste' ? `${st.year}` : undefined} />}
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
  const saving = Math.round(d.amount * (d.info ? st.calc.deductionValue + r.negKapNedslag : d.personal ? st.calc.deductionValue + r.bund : st.calc.deductionValue));
  const status = d.state === 'no' ? 'Ikke relevant' : d.state === 'done' ? (d.auto ? 'Tjekket' : 'Indberettet') : d.auto ? 'Automatisk' : d.amount > 0 || d.found > 0 ? 'Skal indberettes' : d.key === 'befordring' ? 'Udfyld km' : d.key === 'loenmodtager' ? 'Udfyld beløb' : 'Ingen fundet';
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
          <label className="row small" style={{ gap: 6, paddingBottom: 8 }} title={r.kmUdkant ? `${r.kmUdkant.toLocaleString('da-DK')} kr. pr. km over 24 km` : 'Satsen for yderkommuner kendes ikke for året'}>
            <input type="checkbox" checked={!!yr.udkant} disabled={!r.kmUdkant} onChange={(ev) => setYear((y) => ({ ...y, udkant: ev.target.checked || undefined }))} /> Yderkommune eller småø
          </label>
          <span className="small muted">{yr.km ? (kmPerDay(yr.km, r, yr.udkant) > 0 ? `${kmPerDay(yr.km, r, yr.udkant).toLocaleString('da-DK', { maximumFractionDigits: 2 })} kr. pr. dag${yr.days ? ` × ${yr.days} dage = ${kr(befordring({ ...yr, bro: undefined }, r))}` : ''}` : 'Under 12 km hver vej giver ikke fradrag.') : 'En normal fuldtid er ca. 216 dage (uden ferie og helligdage).'}</span>
        </div>
      )}
      {d.key === 'befordring' && r.bro && (
        <div className="bro-grid">
          <span className="small ink2"><b>Broture i året</b> (én vej = én tur){d.txs.length ? ` – Finstate har fundet ${d.txs.length} betalinger til broer i dine bankdata` : ''}:</span>
          {([['sbCar', `Storebælt i bil (${r.bro.sbCar} kr.)`], ['sbTrain', `Storebælt med tog/bus (${r.bro.sbTrain} kr.)`], ['osCar', `Øresund i bil (${r.bro.osCar} kr.)`], ['osTrain', `Øresund med tog/bus (${r.bro.osTrain} kr.)`]] as const).map(([k, l]) => (
            <label key={k} className="field small">{l}
              <input className="sm" style={{ width: 90 }} inputMode="numeric" value={yr.bro?.[k] ?? ''} placeholder="0" onChange={(ev) => setYear((y) => ({ ...y, bro: { ...y.bro, [k]: Number(ev.target.value) || undefined } }))} />
            </label>
          ))}
          {broFradrag(yr, r) > 0 && <span className="small muted">Bro-fradrag {kr(broFradrag(yr, r))}</span>}
        </div>
      )}
      {d.key === 'boernebidrag' && (
        <div className="row small" style={{ gap: 10, alignItems: 'center', marginTop: 10 }}>
          <label className="row" style={{ gap: 6 }}>Antal børn, du betaler bidrag for
            <input className="sm" style={{ width: 70 }} inputMode="numeric" value={yr.bidragBoern ?? ''} placeholder="1" onChange={(ev) => setYear((y) => ({ ...y, bidragBoern: Number(ev.target.value) || undefined }))} />
          </label>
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
      {d.approx && <p className="small neg" style={{ margin: '8px 0 0' }}>{d.approx}</p>}
      {d.key === 'service' && d.found > 0 && !d.own && <p className="small" style={{ margin: '8px 0 0' }}>Kun arbejdslønnen giver fradrag – skriv den fra fakturaen herunder.</p>}

      {!d.info && d.key !== 'befordring' && (
        <div className="row small" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
          <label className="row" style={{ gap: 6 }}>{d.key === 'service' ? 'Arbejdsløn' : d.key === 'loenmodtager' ? 'Udgifter i alt' : 'Beløb'} (kr.)
            <KrInput value={d.own ? yr.ded?.[d.key]?.amount : undefined} onChange={(v) => setDed(d.key, { amount: v || undefined })} label={`${d.label} beløb`} />
          </label>
          {!d.own && d.found > 0 && d.key !== 'service' && <span className="muted">Tomt = det fundne beløb</span>}
          {d.key === 'loenmodtager' && d.own && <span className="muted">{d.amount > 0 ? `${kr(d.amount)} over bundgrænsen giver fradrag` : 'Under bundgrænsen – intet fradrag'}</span>}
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
      {d.more && <InfoBox label="Læs mere">{d.more}</InfoBox>}
    </div>
  );
}

/** Importér forskudsopgørelsen (PDF): link til skat.dk, forhåndsvisning (med PDF'en), og brug tallene først, når du siger til. */
function ForskudImport({ year, yr, setYear }: { year: number; yr: TaxYear; setYear: (f: (y: TaxYear) => TaxYear) => void }) {
  const update = useStore((s) => s.update);
  const tax = useStore((s) => s.data.tax) ?? defaultTaxSettings();
  const [st, setSt] = useState<{ file: File; doc?: ForskudDoc; error?: string; busy?: boolean; lines?: string[]; ocr?: string }>();
  const pick = async (file?: File) => {
    if (!file) return;
    setSt({ file, busy: true });
    try {
      const { variants, items } = await pdfLineVariants(file, 6);
      let best: ReturnType<typeof parseForskudBest> & { ocr?: boolean } = parseForskudBest(variants);
      // Skats PDF tegner ofte teksten som streger (ingen tekst at læse) – så læses siderne med OCR her på computeren.
      if (!forskudFound(best.doc) && items < 200) {
        setSt({ file, busy: true, ocr: 'Teksten i PDF\'en er tegnet som billede – Finstate læser den (OCR) her på din computer …' });
        const { ocrPdf } = await import('../ocr');
        const o = await ocrPdf(file, 4, (i, n) => setSt({ file, busy: true, ocr: `Læser side ${i} af ${n} (OCR) her på din computer …` }));
        const b2 = parseForskudBest(o.variants);
        if (forskudFound(b2.doc) || !items) best = { ...b2, ocr: true };
      }
      setSt(forskudFound(best.doc) ? { file, doc: best.doc, lines: best.lines, ocr: best.ocr ? 'ocr' : undefined } : { file, lines: best.lines, error: 'Finstate kunne ikke genkende tallene i PDF\'en – heller ikke ved at læse den som billede (OCR). Se nedenfor, hvad der blev læst.' });
    } catch (e) { setSt({ file, error: `PDF'en kunne ikke læses: ${(e as Error).message}` }); }
  };
  const use = async () => {
    if (!st?.doc) return;
    const doc = st.doc, file = st.file;
    const fig = forskudFigures(doc);
    const old = yr.forskudDoc?.attachment;
    let attachment: Attachment | undefined;
    try { attachment = await saveFile(file, `Forskudsopgørelse ${doc.year ?? year}`); } catch { /* vises uden fil */ }
    setYear((y) => ({ ...y, forskud: { ...y.forskud, ...Object.fromEntries(Object.entries(fig).filter(([, v]) => v !== undefined)) }, forskudDoc: { doc, at: new Date().toISOString(), file: file.name, attachment } }));
    if (old) void deleteFile(old);
    setSt(undefined);
  };
  const d = st?.doc;
  const fig = d ? forskudFigures(d) : undefined;
  return (
    <div className="forskud-import">
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 300px' }}>Link til din forskudsopgørelse
          <input className="sm" type="url" placeholder="fx https://skat.dk/…" defaultValue={tax.forskudUrl ?? ''} key={tax.forskudUrl ?? ''} aria-label="Link til forskudsopgørelsen"
            onBlur={(ev) => { const v = ev.target.value.trim(); if (v !== (tax.forskudUrl ?? '')) update((x) => ({ ...x, tax: { ...(x.tax ?? defaultTaxSettings()), forskudUrl: v ? (/^https?:\/\//i.test(v) ? v : `https://${v}`) : undefined } })); }} />
        </label>
        <a className="btn sm" href={tax.forskudUrl ?? 'https://skat.dk/borger/forskudsopgoerelse'} target="_blank" rel="noreferrer noopener">{tax.forskudUrl ? 'Åbn siden ↗' : 'Forskudsopgørelsen på skat.dk ↗'}</a>
        <label className="btn sm">{st?.busy ? 'Læser …' : '📄 Importér forskudsopgørelse (PDF)'}<input type="file" accept="application/pdf,.pdf" hidden onChange={(ev) => void pick(ev.target.files?.[0])} /></label>
        {yr.forskudDoc?.attachment && <button className="btn sm ghost" onClick={() => viewAttachment(yr.forskudDoc!.attachment!)}>📄 Vis importeret ({yr.forskudDoc.doc.year ?? year})</button>}
      </div>
      {yr.forskudDoc && !st && <p className="small muted" style={{ margin: '6px 0 0' }}>Importeret {dateDa(yr.forskudDoc.at.slice(0, 10))} fra {yr.forskudDoc.file}{yr.forskudDoc.doc.card ? ` · ${yr.forskudDoc.doc.card.kind} med trækprocent ${yr.forskudDoc.doc.card.traekprocent ?? '?'} og ${kr(yr.forskudDoc.doc.card.perMonth ?? 0)} i fradrag pr. måned` : ''}. <button className="linkish" onClick={() => { const a = yr.forskudDoc?.attachment; setYear((y) => ({ ...y, forskudDoc: undefined })); if (a) void deleteFile(a); }}>Fjern</button></p>}
      {st?.busy && st.ocr && <p className="small muted" role="status" style={{ margin: '6px 0 0' }}>{st.ocr}</p>}
      {st?.error && <div className="banner error small" style={{ marginTop: 8 }}>{st.error}</div>}
      {st?.lines && (st.error || st.doc) && (
        <details className="small forskud-raw" style={{ marginTop: 8 }} open={!!st.error}>
          <summary>Vis teksten, Finstate læste ({st.lines.length} linjer)</summary>
          <p className="muted" style={{ margin: '4px 0' }}>Bliver tallene ikke fundet, så send mig nogle af linjerne – fx dem med "Lønindkomst", "Skatteprocent" og "Hovedkort" – med dine beløb og dit cpr-nummer sløret. Så kan aflæsningen rettes til din PDF. Teksten bliver kun vist her på din computer.</p>
          <pre className="forskud-raw-pre">{st.lines.slice(0, 80).join('\n')}</pre>
          {st.file && <button className="btn sm ghost" onClick={() => viewAttachment(previewAttachment(st.file, st.file.name))}>📄 Vis PDF</button>}
        </details>
      )}
      {d && fig && (
        <div className="stmt-preview">
          <div className="row small" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span><b>{st!.file.name}</b> · forskudsopgørelse {d.year ?? '?'}{d.kommune ? ` · ${d.kommune} kommune` : ''}</span>
            <button className="btn sm ghost" onClick={() => viewAttachment(previewAttachment(st!.file, st!.file.name))}>📄 Vis PDF</button>
          </div>
          {st?.ocr && <div className="banner info small" style={{ marginTop: 8 }}>Teksten blev læst som billede (OCR) – det kan give læsefejl. <b>Sammenlign tallene med PDF'en</b>, før du bruger dem.</div>}
          {d.year && d.year !== year && <div className="banner warn small" style={{ marginTop: 8 }}>Forskudsopgørelsen er for {d.year}, men du har {year} åben. Tallene bliver gemt under {year} – åbn financial statement for {d.year} for at bruge dem til det rigtige år.</div>}
          <table className="small stmt-table" style={{ marginTop: 6 }}><tbody>
            {[
              ['Lønindkomst før AM-bidrag', fig.loen], ['Honorarer', fig.b], ['SU før skat', fig.su], ['Kapitalindkomst', fig.kapital], ['Fradrag (uden beskæftigelsesfradrag)', fig.fradrag],
              ['Skattepligtig indkomst', d.skattepligtig], ['Samlet forskudsskat inkl. AM-bidrag', d.samletSkat],
            ].filter(([, v]) => v !== undefined).map(([l, v]) => <tr key={l as string}><td>{l}</td><td className="num">{kr(v as number)}</td></tr>)}
            {d.kommunePct !== undefined && <tr><td>Kommuneskat / kirkeskat</td><td className="num">{d.kommunePct.toLocaleString('da-DK')} %{d.kirkePct !== undefined ? ` / ${d.kirkePct.toLocaleString('da-DK')} %` : ''}</td></tr>}
            {d.card && <tr><td>{d.card.kind === 'frikort' ? 'Frikort' : d.card.kind === 'bikort' ? 'Bikort' : 'Hovedkort'}</td><td className="num">trækprocent {d.card.traekprocent ?? '?'} · {kr(d.card.perMonth ?? 0)} pr. måned</td></tr>}
          </tbody></table>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="btn sm primary" onClick={() => void use()}>Brug tallene i sammenligningen</button>
            <button className="btn sm ghost" onClick={() => setSt(undefined)}>Annullér</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Ekstra tjek fra den importerede forskudsopgørelse: kommuneskat og samlet skat. */
function ForskudExtraChecks({ doc, st, year, cmp }: { doc: ForskudDoc; st: TaxStatus; year: number; cmp?: string }) {
  const update = useStore((s) => s.update);
  const tax = useStore((s) => s.data.tax) ?? defaultTaxSettings();
  // Kommuneskatten tjekkes for forskudsopgørelsens eget år – også når tallene sammenlignes med sidste år.
  const lr = localRates(tax, year);
  const out: React.ReactNode[] = [];
  if (doc.kommunePct !== undefined && Math.abs(doc.kommunePct - lr.kommune) > 0.005) {
    const name = doc.kommune && KOMMUNE_NAVNE.find((n) => n.toLowerCase() === doc.kommune!.toLowerCase().replace(/s$/, '') || n.toLowerCase() === doc.kommune!.toLowerCase());
    out.push(<li key="k">Forskudsopgørelsen bruger kommuneskat <b>{doc.kommunePct.toLocaleString('da-DK')} %</b>{doc.kommune ? ` (${doc.kommune})` : ''}, Finstate bruger {lr.kommune.toLocaleString('da-DK')} %.{' '}
      {name && <button className="linkish" onClick={() => update((x) => ({ ...x, tax: { ...(x.tax ?? defaultTaxSettings()), kommuneName: name } }))}>Brug {name} i Finstate</button>}</li>);
  }
  if (doc.samletSkat !== undefined) {
    const diff = st.calc.total - doc.samletSkat;
    if (Math.abs(diff) > 1000_00) out.push(<li key="s">Forskudsopgørelsen regner med <b>{kr(doc.samletSkat)}</b> i skat i alt (inkl. AM-bidrag) – {cmp ? `i ${cmp} gav dine tal` : 'dine data giver'} ca. <b>{kr(st.calc.total)}</b>. Forskellen på {kr(Math.abs(diff))} ender som {diff > 0 ? 'restskat' : 'penge tilbage'}, {cmp ? `hvis året bliver som ${cmp}` : 'hvis forskudsopgørelsen ikke rettes'}.</li>);
  }
  if (doc.card?.kind === 'bikort') out.push(<li key="c">Kortet på forskudsopgørelsen er et <b>bikort</b> (ingen fradrag): det er normalt, hvis du har dit hovedkort et andet sted – fx hos SU eller din arbejdsgiver. Tjek på skat.dk, hvem der har hentet hvilket kort.</li>);
  if (!out.length) return null;
  return <div className="banner info small" style={{ marginTop: 10 }}><ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>{out}</ul></div>;
}
