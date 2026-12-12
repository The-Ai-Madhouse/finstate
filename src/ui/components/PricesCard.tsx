/**
 * Kurser på aktier og fonde: søg papiret, angiv hvor mange du har, og Finstate henter kurserne (via serveren på din egen
 * computer) og gemmer dem i dine data. Depotets værdi ved hver måneds udgang lægges ind som værdiansættelser.
 */
import { useEffect, useState } from 'react';
import { dateShort, kr } from '../../domain/format';
import { depotIds, depotValueAt, gainSeries, hasEstimates, paperLinks, priceAt, qtyAt, sample, withDepotValues } from '../../domain/prices';
import { addDays } from '../../domain/util';
import { useEngine } from '../../store/actions';
import { TimeLine } from './charts';
import { avgCost, isUnresolved, tradeTxs, withSymbol, withTradesAsTransfers } from '../../domain/brokerTrades';
import { syncDepots, type SyncResult } from '../depotSync';
import type { Account, AppData, Holding } from '../../domain/types';
import { uid } from '../../domain/util';
import { useStore } from '../../store/store';
import { pricesAvailable, searchPapers, type Security } from '../priceApi';
import { DEMO } from '../../demo';
import { InfoBox, SearchCombo } from './common';

const today = () => new Date().toISOString().slice(0, 10);
const fmtQty = (q: number) => q.toLocaleString('da-DK', { maximumFractionDigits: 4 });
const parseQty = (s: string) => { const v = Number(s.replace(/\s/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) ? v : NaN; };
const isDepot = (a: Account) => a.kind === 'valuation' && a.side === 'asset' && !a.archived;

type Msg = { level: 'info' | 'error'; text: string };

export function PricesCard() {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const [available, setAvailable] = useState<boolean>();
  const [busy, setBusy] = useState<string>();
  const [msg, setMsg] = useState<Msg>();
  const depots = data.accounts.filter(isDepot);
  const withHoldings = depotIds(data);
  const [depotId, setDepotId] = useState<string | undefined>(() => withHoldings[0] ?? depots.find((a) => /depot|aktie|invest/i.test(a.name))?.id ?? depots[0]?.id);
  const depot = depots.find((a) => a.id === depotId);

  useEffect(() => { let alive = true; void pricesAvailable().then((ok) => alive && setAvailable(ok)); return () => { alive = false; }; }, []);

  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label); setMsg(undefined);
    try { await f(); } catch (e) { setMsg({ level: 'error', text: (e as Error).message }); } finally { setBusy(undefined); }
  };

  const describe = (r: SyncResult) => {
    const parts = Object.entries(r.written).filter(([, n]) => n).map(([id, n]) => `${useStore.getState().data.accounts.find((x) => x.id === id)?.name}: ${n} estimater`);
    const problems = [...r.failed, ...r.unresolved.map((x) => `${x} blev ikke fundet – vælg papiret under "Find papiret"`)];
    setMsg(problems.length
      ? { level: 'error', text: problems.join(' · ') }
      : { level: 'info', text: `Kurserne er opdateret.${parts.length ? ` ${parts.join(', ')} – dine egne værdier tæller stadig.` : ''}` });
  };
  const refreshAll = () => run('Henter kurser …', async () => describe(await syncDepots()));

  if (available === undefined) return null;
  const holdings = (data.holdings ?? []).filter((h) => h.accountId === depotId);
  const now = depot ? depotValueAt(data, depot.id, today()) : undefined;
  const lastFetch = Object.values(data.prices ?? {}).map((p) => p.fetchedAt).sort().pop();

  return (
    <div className="card" data-focus="import:prices">
      <div className="card-head">
        <h2>Kurser på aktier og fonde</h2>
        {lastFetch && <span className="chip" title="Sidst hentet">Hentet {dateShort(lastFetch.slice(0, 10))}</span>}
      </div>
      {!available ? (
        <div className="small ink2">Kræver, at Finstate kører på din egen computer (<code>npm start</code> eller Mac-appen) – ikke med data i browseren.</div>
      ) : (
        <div className="col" style={{ gap: 12 }}>
          <div className="small ink2">
            Angiv hvilke papirer du har i dit depot og hvor mange – eller importér din Nordnet-eksport herover, så fylder handlerne beholdningen ud.
            Finstate henter dagskurserne og estimerer depotets værdi ved hver måneds udgang, så nettoformuen følger kurserne. Værdier, du selv taster, tæller altid.{DEMO && ' I demoen er papirer og kurser fiktive.'}
          </div>
          <InfoBox label="Hvad sendes ud – og hvad bliver hjemme?">
            Kurserne hentes af Finstate på din computer fra <b>Yahoo Finance</b> (gratis, ingen konto). Der sendes kun, <i>hvilket</i> papir der slås op,
            og fra hvilken dato – aldrig hvor mange du har, depotets værdi eller andre data. Kurser i fremmed valuta omregnes til kroner.
            Kurserne gemmes krypteret sammen med dine øvrige data, og der hentes kun, når du trykker.
          </InfoBox>
          {msg && <div className={`banner ${msg.level === 'error' ? 'error' : 'info'}`}>{msg.text}</div>}
          {!depots.length ? (
            <div className="small">Opret først en værdipost til depotet (fx "Aktiedepot") under <b>Aktiver &amp; passiver</b> → <i>+ Tilføj aktiv</i> – med saldo "Tast selv".</div>
          ) : (
            <>
              <div className="row" style={{ alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                <label className="field">Depot
                  <SearchCombo className="sm" options={depots.map((a) => ({ id: a.id, label: a.name }))} value={depotId} onChange={setDepotId} ariaLabel="Depot" searchPlaceholder="Søg post…" emptyText="Ingen post matcher" />
                </label>
                <span className="grow" />
                {(data.holdings ?? []).length > 0 && <button className="btn" disabled={!!busy} onClick={() => void refreshAll()}>{busy === 'Henter kurser …' ? busy : '↻ Hent nye kurser'}</button>}
              </div>
              {depot && (
                <>
                  {holdings.length > 0 && (
                    <div className="table-wrap">
                      <table className="small prices-table">
                        <thead><tr><th>Papir</th><th className="num">Antal</th><th className="num prices-kurs">Kurs</th><th className="num">Værdi</th><th /></tr></thead>
                        <tbody>{holdings.map((h) => <HoldingRow key={h.id} h={h} data={data} onLinked={() => void run('Henter kurser …', async () => describe(await syncDepots([h.accountId])))} />)}</tbody>
                        <tfoot><tr className="sum"><td colSpan={2}>{depot.name} i dag{now?.priceDate ? ` (kurser ${dateShort(now.priceDate)})` : ''}</td><td className="prices-kurs" /><td className="num"><b>{kr(now?.value ?? 0)}</b></td><td /></tr></tfoot>
                      </table>
                    </div>
                  )}
                  {now && now.missing.filter((m) => !m.startsWith('isin:')).length > 0 && <div className="small neg">Mangler kurser for {now.missing.filter((m) => !m.startsWith('isin:')).join(', ')} – tryk "Hent nye kurser".</div>}
                  <LooseTrades depot={depot} onFixed={(n) => setMsg({ level: 'info', text: `${n} køb/salg er nu bogført som flytning til ${depot.name} – afkastet er rettet.` })} />
                  {holdings.some((h) => !isUnresolved(h) && h.changes.length) && <DepotGain depot={depot} holdings={holdings} data={data} />}
                  <AddPaper depot={depot} busy={!!busy} onAdd={(sec, qty, date) => void run('Henter kurser …', async () => {
                    update((d) => addHolding(d, depot.id, sec.symbol, qty, date));
                    describe(await syncDepots([depot.id]));
                  })} />
                  {holdings.length > 0 && (
                    <div className="small muted">
                      <b>Estimat:</b> antal × lukkekurs ved hver måneds udgang (og seneste kurs i denne måned). De værdier, du selv taster på {depot.name} (fx ved årsskiftet),
                      tæller altid i regnskabet – estimatet lægges ud imellem dem, så kurven rammer dem (forskellen er typisk kontanter i depotet).{' '}
                      <button className="btn sm ghost" disabled={!!busy} onClick={() => { const r = withDepotValues(useStore.getState().data, depot.id, today()); update(() => r.data); setMsg({ level: 'info', text: `${r.written} estimater lagt ind på ${depot.name}.` }); }}>Beregn estimaterne igen</button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function addHolding(d: AppData, accountId: string, symbol: string, qty: number, date: string): AppData {
  const hs = d.holdings ?? [];
  const ex = hs.find((h) => h.accountId === accountId && h.symbol === symbol);
  const change = { id: uid('hc'), date, qty };
  if (ex) return { ...d, holdings: hs.map((h) => (h === ex ? { ...h, changes: [...h.changes, change] } : h)) };
  return { ...d, holdings: [...hs, { id: uid('hold'), symbol, accountId, changes: [change] }] };
}

/** Én linje pr. papir – fold ud for at se og rette køb/salg. */
function HoldingRow({ h, data, onLinked }: { h: Holding; data: AppData; onLinked: () => void }) {
  const update = useStore((s) => s.update);
  const [open, setOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [chart, setChart] = useState(false);
  const [qty, setQty] = useState('');
  const [date, setDate] = useState(today());
  const s = data.prices?.[h.symbol];
  const q = qtyAt(h, today());
  const p = priceAt(s, today());
  const cost = avgCost(h);
  const unresolved = isUnresolved(h);
  // Rettes beholdningen, regnes estimaterne om med det samme.
  const patch = (f: (x: Holding) => Holding | undefined) => update((d) => {
    const out = { ...d, holdings: (d.holdings ?? []).flatMap((x) => { if (x.id !== h.id) return [x]; const y = f(x); return y ? [y] : []; }) };
    return hasEstimates(d, h.accountId) ? withDepotValues(out, h.accountId, today()).data : out;
  });
  const n = parseQty(qty);
  const value = p ? Math.round(q * p.price) : undefined;
  const gain = value !== undefined && cost !== undefined && q > 0 ? value - Math.round(q * cost) : undefined;
  return (
    <>
      <tr>
        <td>
          {s ? <button className="prices-name prices-name-btn" aria-expanded={chart} title="Vis graf over kursen og din gevinst" onClick={() => setChart(!chart)}>{s.name} <span className="prices-chart-ico" aria-hidden>{chart ? '▾' : '📈'}</span></button>
            : <div className="prices-name">{h.name ?? h.symbol}</div>}
          <div className="muted">{unresolved ? <>ISIN {h.isin} · <span className="neg">ingen kurser endnu</span></> : <>{h.symbol}{s && s.currency !== 'DKK' ? ` · ${s.currency} omregnet til kr.` : ''}</>}</div>
          {unresolved && <button className="btn sm" style={{ marginTop: 4 }} onClick={() => setFinding(!finding)}>{finding ? 'Luk' : 'Find papiret'}</button>}
        </td>
        <td className="num">{fmtQty(q)}</td>
        <td className="num prices-kurs">{p ? <>{kr(p.price)}<div className="muted">{dateShort(p.date)}</div></> : '–'}{cost !== undefined && <div className="muted" title="Gennemsnitlig købspris pr. stk. ud fra handlerne i eksporten">købt til {kr(cost)}</div>}</td>
        <td className="num">{value !== undefined ? kr(value) : '–'}{gain !== undefined && <div className={gain >= 0 ? 'pos' : 'neg'} title="Ift. gennemsnitlig købspris">{gain >= 0 ? '+' : '−'}{kr(Math.abs(gain))}</div>}</td>
        <td className="num"><button className="btn sm ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Luk' : 'Køb/salg'}</button></td>
      </tr>
      {chart && s && (
        <tr className="prices-detail"><td colSpan={5}><PaperChart h={h} data={data} /></td></tr>
      )}
      {finding && (
        <tr className="prices-detail"><td colSpan={5}>
          <FindPaper initial={h.isin ?? h.name ?? ''} label={`Hvilket papir er "${h.name ?? h.isin}"? Kursleverandøren fandt det ikke på ISIN – prøv navnet eller tickeren.`}
            onPick={(sec) => { update((d) => withSymbol(d, h.id, sec.symbol)); setFinding(false); onLinked(); }} />
        </td></tr>
      )}
      {open && (
        <tr className="prices-detail"><td colSpan={5}>
          <div className="col" style={{ gap: 8 }}>
            {[...h.changes].sort((a, b) => (a.date < b.date ? -1 : 1)).map((c) => (
              <div key={c.id} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className="prices-date">{dateShort(c.date)}</span>
                <span className={c.qty >= 0 ? 'pos' : 'neg'}>{c.qty >= 0 ? 'Køb' : 'Salg'} {fmtQty(Math.abs(c.qty))} stk.</span>
                {c.price !== undefined && <span className="small muted">kurs {c.price.toLocaleString('da-DK', { maximumFractionDigits: 4 })}{c.currency && c.currency !== 'DKK' ? ` ${c.currency}` : ''}</span>}
                {c.amount !== undefined && <span className="small muted">· {kr(c.amount)}</span>}
                {c.ref && <span className="chip" title="Fra din importerede depot-eksport">fra fil</span>}
                <button className="btn sm ghost" aria-label="Fjern" onClick={() => patch((x) => ({ ...x, changes: x.changes.filter((y) => y.id !== c.id) }))}>✕</button>
              </div>
            ))}
            <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label className="field">Dato<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></label>
              <label className="field">Antal (− for salg)<input inputMode="decimal" value={qty} placeholder="fx 10 eller −5" onChange={(e) => setQty(e.target.value.replace('−', '-'))} /></label>
              <button className="btn sm" disabled={!qty || !n || !date} onClick={() => { patch((x) => ({ ...x, changes: [...x.changes, { id: uid('hc'), date, qty: n }] })); setQty(''); }}>Tilføj</button>
              <span className="grow" />
              <button className="btn sm ghost" onClick={() => confirm(`Fjern ${s?.name ?? h.name ?? h.symbol} fra depotet? Estimaterne regnes om.`) && patch(() => undefined)}>Fjern papiret</button>
            </div>
          </div>
        </td></tr>
      )}
    </>
  );
}

/** Søg et papir hos kursleverandøren og vælg det. */
function FindPaper({ initial, label, onPick }: { initial: string; label: string; onPick: (s: Security) => void }) {
  const [q, setQ] = useState(initial);
  const [results, setResults] = useState<Security[]>();
  const [err, setErr] = useState<string>();
  const search = async () => { setErr(undefined); try { setResults(await searchPapers(q)); } catch (e) { setErr((e as Error).message); } };
  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="small ink2">{label}</span>
      <form className="row" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (q.trim()) void search(); }}>
        <input className="grow" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Søg papir" />
        <button className="btn sm" disabled={!q.trim()}>Søg</button>
      </form>
      {err && <div className="small neg">{err}</div>}
      {results && !results.length && <div className="small muted">Ingen papirer fundet.</div>}
      {results && results.length > 0 && (
        <div className="prices-results">
          {results.map((r) => (
            <button key={r.symbol} className="prices-result" onClick={() => onPick(r)}>
              <span className="prices-name">{r.name}</span>
              <span className="small muted">{r.symbol}{r.exchange ? ` · ${r.exchange}` : ''}{r.type ? ` · ${r.type}` : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Søg et papir (navn, ticker eller ISIN) og angiv beholdningen. */
function AddPaper({ depot, busy, onAdd }: { depot: Account; busy: boolean; onAdd: (s: Security, qty: number, date: string) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Security[]>();
  const [searching, setSearching] = useState(false);
  const [err, setErr] = useState<string>();
  const [pick, setPick] = useState<Security>();
  const [qty, setQty] = useState('');
  const [date, setDate] = useState(today());
  const search = async () => {
    setSearching(true); setErr(undefined); setPick(undefined);
    try { setResults(await searchPapers(q)); } catch (e) { setErr((e as Error).message); } finally { setSearching(false); }
  };
  const n = parseQty(qty);
  return (
    <div className="prices-add">
      <div className="small ink2"><b>Tilføj et papir til {depot.name}</b> – søg på navn, ticker eller ISIN (står i din netbank/Nordnet ved papiret).</div>
      <form className="row" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (q.trim()) void search(); }}>
        <input className="grow" value={q} placeholder="Fx Novo Nordisk, Sparindex, DK0060300762" onChange={(e) => setQ(e.target.value)} aria-label="Søg papir" />
        <button className="btn sm" disabled={!q.trim() || searching || busy}>{searching ? 'Søger …' : 'Søg'}</button>
      </form>
      {err && <div className="small neg">{err}</div>}
      {results && !results.length && <div className="small muted">Ingen papirer fundet – prøv med ISIN eller et kortere navn.</div>}
      {results && results.length > 0 && !pick && (
        <div className="prices-results">
          {results.map((r) => (
            <button key={r.symbol} className="prices-result" onClick={() => setPick(r)}>
              <span className="prices-name">{r.name}</span>
              <span className="small muted">{r.symbol}{r.exchange ? ` · ${r.exchange}` : ''}{r.type ? ` · ${r.type}` : ''}</span>
            </button>
          ))}
        </div>
      )}
      {pick && (
        <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="grow"><div className="prices-name">{pick.name}</div><div className="small muted">{pick.symbol}{pick.exchange ? ` · ${pick.exchange}` : ''}</div></div>
          <label className="field">Antal stk.<input inputMode="decimal" value={qty} autoFocus placeholder="fx 25" onChange={(e) => setQty(e.target.value)} /></label>
          <label className="field">Har haft dem siden<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></label>
          <button className="btn sm primary" disabled={busy || !n || n <= 0 || !date} onClick={() => { onAdd(pick, n, date); setPick(undefined); setResults(undefined); setQ(''); setQty(''); }}>
            {busy ? 'Henter kurser …' : 'Tilføj og hent kurser'}
          </button>
          <button className="btn sm ghost" onClick={() => setPick(undefined)}>Tilbage</button>
        </div>
      )}
      {pick && <div className="small muted">Har du købt over flere gange, så angiv det, du havde ved regnskabets start (eller første køb) – senere køb og salg tilføjer du bagefter under "Køb/salg".</div>}
    </div>
  );
}

type Range = '1y' | '3y' | '5y' | 'all';
const RANGES: [Range, string][] = [['1y', '1 år'], ['3y', '3 år'], ['5y', '5 år'], ['all', 'Alt']];
const rangeFrom = (r: Range, first: string) => (r === 'all' ? first : addDays(today(), -365 * Number(r[0])));
const RangeSeg = ({ value, onChange }: { value: Range; onChange: (r: Range) => void }) => (
  <div className="seg" role="radiogroup" aria-label="Periode">
    {RANGES.map(([k, l]) => <button key={k} role="radio" aria-checked={value === k} className={value === k ? 'on plain' : ''} onClick={() => onChange(k)}>{l}</button>)}
  </div>
);

/** Ét papir: vejledende kursgraf (med dine køb/salg) eller din gevinst på papiret – og links til at se det andre steder. */
function PaperChart({ h, data }: { h: Holding; data: AppData }) {
  const s = data.prices![h.symbol];
  const [mode, setMode] = useState<'price' | 'gain'>('price');
  const [range, setRange] = useState<Range>('1y');
  const from = rangeFrom(range, s.days[0]?.[0] ?? today());
  const markers = h.changes.map((c) => ({ date: c.date, kind: c.qty > 0 ? 'buy' as const : 'sell' as const, text: `${dateShort(c.date)}: ${c.qty > 0 ? 'køb' : 'salg'} ${fmtQty(Math.abs(c.qty))} stk.` }));
  const gain = mode === 'gain' ? gainSeries(data, [h], from, today()) : [];
  const last = gain[gain.length - 1];
  return (
    <div className="col viz-root" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="seg" role="radiogroup" aria-label="Graf">
          <button role="radio" aria-checked={mode === 'price'} className={mode === 'price' ? 'on plain' : ''} onClick={() => setMode('price')}>Kurs</button>
          <button role="radio" aria-checked={mode === 'gain'} className={mode === 'gain' ? 'on plain' : ''} onClick={() => setMode('gain')}>Din gevinst</button>
        </div>
        <RangeSeg value={range} onChange={setRange} />
        <span className="grow" />
        <span className="small prices-links">Se papiret hos {paperLinks(h.symbol, s.name, h.isin).map((l, i) => <span key={l.label}>{i ? ' · ' : ''}<a href={l.url} target="_blank" rel="noreferrer noopener">{l.label} ↗</a></span>)}</span>
      </div>
      {mode === 'price' ? (
        <>
          <TimeLine label="Kurs" points={sample(s.days.filter(([d]) => d >= from), 320).map(([date, value]) => ({ date, value }))} markers={markers} />
          <span className="small muted">Vejledende lukkekurs pr. stk. i kroner{s.currency !== 'DKK' ? ` (omregnet fra ${s.currency})` : ''}. Stiplede streger er dine køb (grøn) og salg (rød).</span>
        </>
      ) : (
        <>
          <TimeLine label="Gevinst" zero signed points={gain.map((g) => ({ date: g.date, value: g.gain, extra: [{ label: 'Værdi', value: g.value }, { label: 'Sat ind netto', value: g.invested }] }))} markers={markers} />
          {last && <span className="small muted">Værdi {kr(last.value)} − sat ind netto {kr(last.invested)} = <b className={last.gain >= 0 ? 'pos' : 'neg'}>{last.gain >= 0 ? '+' : '−'}{kr(Math.abs(last.gain))}</b>. Det, du har sat ind, tæller ikke som gevinst.</span>}
        </>
      )}
    </div>
  );
}

/** Hele depotet: gevinst over tid uden det, du har sat ind. */
function DepotGain({ depot, holdings, data }: { depot: Account; holdings: Holding[]; data: AppData }) {
  const [range, setRange] = useState<Range>('all');
  const first = holdings.flatMap((h) => h.changes.map((c) => c.date)).sort()[0] ?? today();
  const pts = gainSeries(data, holdings.filter((h) => !isUnresolved(h)), rangeFrom(range, first), today());
  const last = pts[pts.length - 1];
  if (!last) return null;
  const pct = last.invested > 0 ? (last.gain / last.invested) * 100 : undefined;
  return (
    <div className="prices-gain viz-root">
      <div className="row" style={{ alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <h3 className="viz-title grow">Din gevinst i {depot.name} – uden det, du har sat ind</h3>
        <RangeSeg value={range} onChange={setRange} />
      </div>
      <div className="prices-tiles">
        <div className="viz-tile"><div className="small ink2">Gevinst</div><div className={`viz-tile-v ${last.gain >= 0 ? 'pos' : 'neg'}`}>{last.gain >= 0 ? '+' : '−'}{kr(Math.abs(last.gain))}</div>{pct !== undefined && <div className="small muted">{pct >= 0 ? '+' : '−'}{Math.abs(pct).toLocaleString('da-DK', { maximumFractionDigits: 1 })} % af det indsatte</div>}</div>
        <div className="viz-tile"><div className="small ink2">Sat ind netto</div><div className="viz-tile-v">{kr(last.invested)}</div><div className="small muted">køb − salg</div></div>
        <div className="viz-tile"><div className="small ink2">Værdi nu</div><div className="viz-tile-v">{kr(last.value)}</div><div className="small muted">antal × kurs</div></div>
      </div>
      <TimeLine label="Gevinst" zero signed points={pts.map((g) => ({ date: g.date, value: g.gain, extra: [{ label: 'Værdi', value: g.value }, { label: 'Sat ind netto', value: g.invested }] }))} />
      <span className="small muted">Ud fra beholdning × kurs og handlernes beløb (inkl. kurtage) – vejledende. Udbytte, der er udbetalt, og kontanter i depotet er ikke med.{range !== 'all' ? ' Gevinsten er den samlede siden første køb, vist for den valgte periode.' : ''}</span>
    </div>
  );
}

/** Køb/salg fra eksporten, der ikke er bogført som flytning til depotet – så tæller de som afkast. */
function LooseTrades({ depot, onFixed }: { depot: Account; onFixed: (n: number) => void }) {
  const e = useEngine();
  const update = useStore((s) => s.update);
  const [show, setShow] = useState(false);
  const loose = tradeTxs(e.data, e.resolved, depot.id).filter((x) => !x.ok);
  if (!loose.length) return null;
  const acc = (id: string) => e.data.accounts.find((a) => a.id === id)?.name ?? id;
  return (
    <div className="banner warn" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
      <div className="small">
        <b>{loose.length} {loose.length === 1 ? 'køb/salg er' : 'køb/salg er'} ikke bogført som flytning til {depot.name}.</b> Så tæller købene som afkast (og salgene som tab), og
        afkastet i regnskabet bliver for højt. Et køb er ikke en indtægt – pengene flytter bare fra {acc(loose[0].tx.accountId)} til depotet.
      </div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn sm primary" onClick={() => { const r = withTradesAsTransfers(useStore.getState().data, depot.id, loose.map((x) => x.tx.id)); update(() => r.data); onFixed(r.changed); }}>
          Bogfør dem som flytning til {depot.name}
        </button>
        <button className="btn sm ghost" aria-expanded={show} onClick={() => setShow(!show)}>{show ? 'Skjul' : 'Vis dem'}</button>
      </div>
      {show && (
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          {loose.map((x) => <li key={x.tx.id}>{dateShort(x.tx.date)} · {x.tx.text} · {kr(x.tx.amount)} ({x.change.qty > 0 ? 'køb' : 'salg'} af {fmtQty(Math.abs(x.change.qty))} stk. {data(x)})</li>)}
        </ul>
      )}
    </div>
  );
  function data(x: (typeof loose)[number]) { return e.data.prices?.[x.holding.symbol]?.name ?? x.holding.name ?? ''; }
}
