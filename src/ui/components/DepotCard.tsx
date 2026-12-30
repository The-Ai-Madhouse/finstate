/**
 * Ét depot: værdipapirerne, de likvide midler og transaktionerne, udviklingen og oplysningerne om depotet.
 * Papirerne: søg papiret, angiv hvor mange du har, og Finstate henter kurserne (via serveren på din egen computer) og
 * gemmer dem i dine data. Depotets værdi ved hver måneds udgang lægges ind som værdiansættelser.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { dateShort, dateTimeDa, kr } from '../../domain/format';
import { SPANS, anchorOffset, gainSeries, hasEstimates, holdingYears, monthlyGains, paperLinks, priceAt, qtyAt, sample, spanRange, withDepotValues, type SpanId } from '../../domain/prices';
import { addDays } from '../../domain/util';
import { useEngine } from '../../store/actions';
import { balancesAt } from '../../domain/ledger';
import { MonthGainBars, TimeLine, type TimePoint } from './charts';
import { avgCost, isUnresolved, tradeTxs, withSymbol, withTradesAsTransfers } from '../../domain/brokerTrades';
import { syncDepots, type SyncResult } from '../depotSync';
import { depotNow, holdingsIn, paperAccounts, type Depot } from '../../domain/depots';
import type { Account, AppData, Holding } from '../../domain/types';
import { uid } from '../../domain/util';
import { useStore } from '../../store/store';
import { fetchIntraday, pricesAvailable, searchPapers, type Intraday, type Security } from '../priceApi';
import { DEMO } from '../../demo';
import { PHONE } from '../../phone';
import { InfoBox } from './common';
import { AddAsset, DepotSettings, DepotTransactions } from './DepotParts';
import { PaperTypePicker } from './DepotTax';

const today = () => new Date().toISOString().slice(0, 10);
const fmtQty = (q: number) => q.toLocaleString('da-DK', { maximumFractionDigits: 4 });
const parseQty = (s: string) => { const v = Number(s.replace(/\s/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) ? v : NaN; };

type Msg = { level: 'info' | 'error'; text: string };

type Tab = 'papers' | 'cash' | 'gain' | 'setup';

export function DepotCard({ info }: { info: Depot }) {
  const e = useEngine();
  const data = e.data;
  const update = useStore((s) => s.update);
  const [available, setAvailable] = useState<boolean>();
  const [busy, setBusy] = useState<string>();
  const [msg, setMsg] = useState<Msg>();
  const [tab, setTab] = useState<Tab>('papers');
  // Et papir valgt i listen: vis kun dets transaktioner.
  const [paper, setPaper] = useState<string>();
  const depot = info.account;

  useEffect(() => { let alive = true; void pricesAvailable().then((ok) => alive && setAvailable(ok)); return () => { alive = false; }; }, []);

  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label); setMsg(undefined);
    try { await f(); } catch (err) { setMsg({ level: 'error', text: (err as Error).message }); } finally { setBusy(undefined); }
  };
  const describe = (r: SyncResult) => {
    const parts = Object.entries(r.written).filter(([, n]) => n).map(([id, n]) => `${useStore.getState().data.accounts.find((x) => x.id === id)?.name}: ${n} estimater`);
    const problems = [...r.failed, ...r.unresolved.map((x) => `${x} blev ikke fundet – vælg papiret under "Find papiret"`)];
    setMsg(problems.length
      ? { level: 'error', text: problems.join(' · ') }
      : { level: 'info', text: `Kurserne er opdateret.${parts.length ? ` ${parts.join(', ')} – dine egne værdier tæller stadig.` : ''}` });
  };

  const holdings = holdingsIn(data, info);
  // Aktiver i depotet uden beholdning: værdien er den, du selv har tastet.
  const balance = balancesAt(e.ledger, today());
  const assets = info.members.filter((a) => !holdings.some((h) => h.accountId === a.id)).map((a) => ({ a, value: balance.get(`acc:${a.id}`) ?? 0 }));
  const count = holdings.length + assets.length;
  const now = depotNow(data, e.ledger, info, today());
  const tracked = holdings.some((h) => !isUnresolved(h) && h.changes.length);
  const rest = now.papers - holdings.reduce((a, h) => { const p = priceAt(data.prices?.[h.symbol], today()); return a + Math.round(qtyAt(h, today()) * (p?.price ?? avgCost(h) ?? 0)); }, 0) - assets.reduce((t, x) => t + x.value, 0);
  const tabs: [Tab, string][] = [['papers', `Værdipapirer${count ? ` (${count})` : ''}`], ['cash', 'Transaktioner'], ...(tracked ? [['gain', 'Udvikling'] as [Tab, string]] : []), ['setup', 'Om depotet']];
  const fetched = data.settings.pricesFetch;
  const lookups = available && !PHONE;

  return (
    <div className="card" data-focus="securities:prices">
      <div className="card-head">
        <h2 className="grow">{depot.name}</h2>
        {fetched && holdings.length > 0 && <span className={`small ${fetched.ok ? 'muted' : 'neg'}`} title={fetched.error}>{fetched.ok ? 'Kurser hentet' : 'Hentning fejlede'} {dateTimeDa(fetched.at)}</span>}
        {lookups && holdings.length > 0 && <button className="btn" disabled={!!busy} onClick={() => void run('Henter kurser …', async () => describe(await syncDepots()))}>{busy ?? '↻ Hent nye kurser'}</button>}
      </div>
      <div className="tabs" role="tablist" aria-label={depot.name}>
        {tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => { setTab(id); if (id === 'cash') setPaper(undefined); }}>{label}</button>)}
      </div>
      <div className="col" style={{ gap: 12 }}>
        {msg && <div className={`banner ${msg.level === 'error' ? 'error' : 'info'}`}>{msg.text}</div>}
        {paperAccounts(info).map((a) => <LooseTrades key={a.id} depot={a} onFixed={(n) => setMsg({ level: 'info', text: `${n} køb/salg er nu bogført som flytning til ${a.name} – afkastet er rettet.` })} />)}
        {tab === 'papers' && (
          <>
            {count > 0 ? (
              <div className="table-wrap">
                <table className="small prices-table">
                  <thead><tr><th>Papir</th><th className="num">Antal</th><th className="num prices-kurs">Kurs</th><th className="num">Værdi</th><th /></tr></thead>
                  <tbody>{holdings.map((h) => <HoldingRow key={h.id} h={h} data={data} onMoves={() => { setPaper(h.id); setTab('cash'); }} onLinked={() => void run('Henter kurser …', async () => describe(await syncDepots([h.accountId])))} />)}
                    {assets.map(({ a, value }) => (
                      <tr key={a.id}>
                        <td><div className="prices-name">{a.name}</div><div className="muted">aktiv med den værdi, du selv taster</div></td>
                        <td className="num">–</td><td className="num prices-kurs">–</td><td className="num">{kr(value)}</td>
                        <td className="num"><button className="btn sm ghost" onClick={() => useStore.getState().showPost(a.id)}>Ret værdi</button></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    {rest !== 0 && <tr><td colSpan={2}>{tracked ? 'Justering til de værdier, du selv har tastet' : 'Værdi tastet på selve depotet'}</td><td className="prices-kurs" /><td className="num">{kr(rest)}</td><td /></tr>}
                    <tr className="sum"><td colSpan={2}>Værdipapirer i alt{now.priceDate ? ` (kurser ${dateShort(now.priceDate)})` : ''}</td><td className="prices-kurs" /><td className="num"><b>{kr(now.papers)}</b></td><td /></tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <div className="small ink2">
                Ingen papirer registreret i {depot.name} endnu. <button className="link-btn" onClick={() => useStore.getState().goTo({ view: 'import', key: 'import:drop' })}>Importér en eksport fra Nordnet</button>, så lægges
                køb og salg ind af sig selv{lookups ? ' – eller tilføj papirerne herunder' : ''}.{now.papers ? ` Værdien (${kr(now.papers)}) er den, du selv har tastet under Aktiver & passiver.` : ''}
              </div>
            )}
            {now.atCost.length > 0 && <div className="small ink2">{now.atCost.join(', ')} har ingen kurs endnu og tæller derfor med købsprisen.{lookups ? ' Tryk "Hent nye kurser".' : ''}</div>}
            {PHONE ? <div className="small ink2">Nye papirer tilføjes, og kurser hentes, på computeren – de kommer med hertil. Køb og salg kan du rette her.</div>
              : available === false ? <div className="small ink2">At slå papirer op og hente kurser kræver, at Finstate kører på din egen computer (<code>npm start</code> eller Mac-appen).</div>
              : available && <AddPaper depot={depot} busy={!!busy} onAdd={(sec, qty, date) => void run('Henter kurser …', async () => {
                update((d) => addHolding(d, depot.id, sec.symbol, qty, date));
                describe(await syncDepots([depot.id]));
              })} />}
            <AddAsset depot={info} />
            <InfoBox label="Kurser: hvad sendes ud – og hvad bliver hjemme?">
              Kurserne hentes af Finstate på din computer fra <b>Yahoo Finance</b> (gratis, ingen konto). Der sendes kun, <i>hvilket</i> papir der slås op,
              og fra hvilken dato – aldrig hvor mange du har, depotets værdi eller andre data. Kurser i fremmed valuta omregnes til kroner.
              Kurserne gemmes krypteret sammen med dine øvrige data, og der hentes kun, når du trykker.{DEMO && ' I demoen er papirer og kurser fiktive.'}
            </InfoBox>
            {tracked && (
              <div className="small muted">
                <b>Estimat:</b> antal × lukkekurs ved hver måneds udgang (og seneste kurs i denne måned). De værdier, du selv taster på {depot.name} (fx ved årsskiftet),
                tæller altid i regnskabet – estimatet lægges ud imellem dem.{info.cash && <> Tast kun papirernes værdi: de likvide midler tælles for sig på {info.cash.name}.</>}{' '}
                <button className="btn sm ghost" disabled={!!busy} onClick={() => { let n = 0; for (const id of new Set(holdings.map((h) => h.accountId))) { const r = withDepotValues(useStore.getState().data, id, today()); update(() => r.data); n += r.written; } setMsg({ level: 'info', text: `${n} estimater lagt ind på ${depot.name}.` }); }}>Beregn estimaterne igen</button>
              </div>
            )}
          </>
        )}
        {tab === 'cash' && <DepotTransactions depot={info} cash={now.cash} paperId={paper} onPaper={setPaper} onSetup={() => setTab('setup')} />}
        {tab === 'gain' && tracked && <DepotGain depot={depot} holdings={holdings} data={data} />}
        {tab === 'setup' && <DepotSettings depot={info} />}
      </div>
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
function HoldingRow({ h, data, onLinked, onMoves }: { h: Holding; data: AppData; onLinked: () => void; onMoves: () => void }) {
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
          <PaperTypePicker h={h} data={data} />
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
            <div><button className="link-btn" onClick={onMoves}>Se papirets transaktioner, også udbytte →</button></div>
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

const signedKr = (v: number) => { const r = Math.round(v / 100); return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${kr(Math.abs(v))}`; };
const pctTxt = (v: number, base: number) => { if (base <= 0) return ''; const p = Math.round((v / base) * 1000) / 10; return ` (${p > 0 ? '+' : p < 0 ? '−' : '±'}${Math.abs(p).toLocaleString('da-DK', { maximumFractionDigits: 1 })} %)`; };

/** Periodevalg som hos en netbroker – plus regnskabsårene, som gevinsten tæller i. */
function SpanPicker({ value, onChange, years }: { value: SpanId; onChange: (s: SpanId) => void; years: number[] }) {
  return (
    <div className="span-pick">
      <div className="seg" role="radiogroup" aria-label="Periode">
        {SPANS.map((sp) => <button key={sp.id} role="radio" title={sp.title} aria-checked={value === sp.id} className={value === sp.id ? 'on plain' : ''} onClick={() => onChange(sp.id)}>{sp.label}</button>)}
      </div>
      {years.length > 0 && (
        <div className="seg" role="radiogroup" aria-label="Regnskabsår">
          {years.map((y) => { const id = `y${y}` as SpanId; return <button key={y} role="radio" title={`Regnskabsåret ${y}: fra ultimo ${y - 1}`} aria-checked={value === id} className={value === id ? 'on plain' : ''} onClick={() => onChange(id)}>{y}</button>; })}
        </div>
      )}
    </div>
  );
}

/** Dagens kurser for papirerne (til 1D) – hentes, når 1D vælges, og gemmes ikke. */
function useIntraday(symbols: string[], active: boolean, data: AppData) {
  const [res, setRes] = useState<{ key: string; byS: Map<string, Intraday>; error?: string }>();
  const key = symbols.join(',');
  useEffect(() => {
    if (!active || !symbols.length) return;
    let alive = true;
    (async () => {
      const byS = new Map<string, Intraday>();
      try {
        for (const sym of symbols) byS.set(sym, await fetchIntraday(sym, data.prices?.[sym]?.days.at(-1)?.[1]));
        if (alive) setRes({ key, byS });
      } catch (e) { if (alive) setRes({ key, byS, error: (e as Error).message }); }
    })();
    return () => { alive = false; };
  }, [active, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return res?.key === key ? res : undefined;
}

/** Dagens værdi/gevinst for papirerne: antal × (kurs − gårsdagens lukkekurs), lagt sammen over tidspunkterne. */
function intradayGain(holdings: Holding[], byS: Map<string, Intraday>, data: AppData): TimePoint[] {
  const t = today();
  const parts = holdings.map((h) => ({ q: qtyAt(h, t), d: byS.get(h.symbol), prev: byS.get(h.symbol)?.prevClose ?? priceAt(data.prices?.[h.symbol], addDays(t, -1))?.price ?? 0 })).filter((x) => x.q && x.d?.points.length);
  const times = [...new Set(parts.flatMap((x) => x.d!.points.map(([ts]) => ts)))].sort();
  return times.map((ts) => {
    let gain = 0, value = 0;
    for (const x of parts) {
      const last = x.d!.points.filter(([u]) => u <= ts).pop() ?? x.d!.points[0];
      gain += Math.round(x.q * (last[1] - x.prev)); value += Math.round(x.q * last[1]);
    }
    return { date: ts, value: gain, extra: [{ label: 'Værdi', value }] };
  });
}

/** Ét papir: vejledende kursgraf (med dine køb/salg) eller din gevinst på papiret – og links til at se det andre steder. */
function PaperChart({ h, data }: { h: Holding; data: AppData }) {
  const s = data.prices![h.symbol];
  const [mode, setMode] = useState<'price' | 'gain'>('price');
  const [span, setSpan] = useState<SpanId>('ytd');
  const t = today();
  const firstChange = h.changes.map((c) => c.date).sort()[0] ?? t;
  const years = holdingYears([h], t);
  const { from, to } = spanRange(span, t, mode === 'price' ? (s.days[0]?.[0] ?? t) : firstChange);
  const intra = useIntraday([h.symbol], span === '1d', data);
  const markers = h.changes.map((c) => ({ date: c.date, kind: c.qty > 0 ? 'buy' as const : 'sell' as const, text: `${dateShort(c.date)}: ${c.qty > 0 ? 'køb' : 'salg'} ${fmtQty(Math.abs(c.qty))} stk.` }));
  const year = /^y\d{4}$/.test(span) ? Number(span.slice(1)) : Number(t.slice(0, 4));
  const months = monthlyGains(data, [h], year, t);

  let chart: ReactNode, head: ReactNode;
  if (span === '1d') {
    const d = intra?.byS.get(h.symbol);
    if (!intra) chart = <div className="small muted">Henter dagens kurser …</div>;
    else if (intra.error || !d?.points.length) chart = <div className="small muted">Ingen kurser i dag{intra.error ? ` (${intra.error})` : ' – børsen har måske ikke åbnet endnu'}.</div>;
    else if (mode === 'price') {
      const pts: TimePoint[] = d.points.map(([date, value]) => ({ date, value }));
      const base = d.prevClose ?? pts[0].value, last = pts[pts.length - 1].value;
      head = <>Kurs <b>{kr(last)}</b> · <span className={last >= base ? 'pos' : 'neg'}>{signedKr(last - base)}{pctTxt(last - base, base)}</span> i dag</>;
      chart = <TimeLine label="Kurs" intraday points={pts} />;
    } else {
      const pts = intradayGain([h], intra.byS, data);
      const g = pts[pts.length - 1]?.value ?? 0;
      head = <>Din gevinst i dag <b className={g >= 0 ? 'pos' : 'neg'}>{signedKr(g)}</b></>;
      chart = <TimeLine label="Gevinst i dag" intraday zero signed points={pts} />;
    }
  } else if (mode === 'price') {
    const base = priceAt(s, from);
    const pts: TimePoint[] = [...(base ? [{ date: from, value: base.price }] : []), ...sample(s.days.filter(([d]) => d > from && d <= to), 320).map(([date, value]) => ({ date, value }))];
    const last = pts[pts.length - 1];
    if (base && last) head = <>Kurs <b>{kr(last.value)}</b> · <span className={last.value >= base.price ? 'pos' : 'neg'}>{signedKr(last.value - base.price)}{pctTxt(last.value - base.price, base.price)}</span> i perioden</>;
    chart = <TimeLine label="Kurs" points={pts} markers={markers} />;
  } else {
    const g = gainSeries(data, [h], from, to);
    const last = g?.points[g.points.length - 1];
    if (g && last) head = <>Din gevinst <b className={last.gain >= 0 ? 'pos' : 'neg'}>{signedKr(last.gain)}</b> · værdi {kr(last.value)} − {kr(g.start)} ved start − sat ind {kr(last.invested)}</>;
    chart = g ? <TimeLine label="Gevinst" zero signed markers={markers} points={g.points.map((p) => ({ date: p.date, value: p.gain, extra: [{ label: 'Værdi', value: p.value }, { label: 'Sat ind netto', value: p.invested }] }))} />
      : <div className="small muted">Mangler kurser til at regne gevinsten for perioden.</div>;
  }

  return (
    <div className="col viz-root paper-chart" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="seg" role="radiogroup" aria-label="Graf">
          <button role="radio" aria-checked={mode === 'price'} className={mode === 'price' ? 'on plain' : ''} onClick={() => setMode('price')}>Kurs</button>
          <button role="radio" aria-checked={mode === 'gain'} className={mode === 'gain' ? 'on plain' : ''} onClick={() => setMode('gain')}>Din gevinst</button>
        </div>
        <span className="grow" />
        <span className="small prices-links">Se papiret hos {paperLinks(h.symbol, s.name, h.isin).map((l, i) => <span key={l.label}>{i ? ' · ' : ''}<a href={l.url} target="_blank" rel="noreferrer noopener">{l.label} ↗</a></span>)}</span>
      </div>
      <SpanPicker value={span} onChange={setSpan} years={years} />
      {head && <div className="small chart-head">{head}</div>}
      {chart}
      <span className="small muted">
        {mode === 'price' ? <>Vejledende lukkekurs pr. stk. i kroner{s.currency !== 'DKK' ? ` (omregnet fra ${s.currency})` : ''}. Stiplede streger er dine køb (grøn) og salg (rød).</>
          : <>Gevinst = værdi − værdien ved periodens start − køb + salg i perioden; den starter forfra fra 0 i hver periode.</>}
        {' '}Træk hen over grafen for at markere en periode.
      </span>
      <div className="mg-head"><h4 className="md-h">Gevinst eller tab pr. måned · {year}</h4><span className="small muted">{signedKr(months.reduce((a, m) => a + m.gain, 0))} i alt</span></div>
      <MonthGainBars items={months} />
    </div>
  );
}

/** Hele depotet: gevinst i den valgte periode (forfra fra periodens start) uden det, du har sat ind – og pr. måned. */
function DepotGain({ depot, holdings, data }: { depot: Account; holdings: Holding[]; data: AppData }) {
  const hs = holdings.filter((h) => !isUnresolved(h));
  const t = today();
  const [span, setSpan] = useState<SpanId>('ytd');
  const first = hs.flatMap((h) => h.changes.map((c) => c.date)).sort()[0] ?? t;
  const years = holdingYears(hs, t);
  const { from, to } = spanRange(span, t, first);
  // "Sat ind" = alt, der er flyttet til depotet i regnskabet (køb/salg og andre indskud) – samme tal som årets afkast bruger.
  const ledger = useEngine().ledger;
  const ids = [...new Set(hs.map((h) => h.accountId))];
  const refs = new Set(ids.map((id) => `acc:${id}`));
  const offsets = ids.map((id) => anchorOffset(data, id));
  const transfers = ledger.postings.filter((p) => p.txId && refs.has(p.ref));
  const invested = (f: string, tt: string) => transfers.reduce((sum, p) => (p.date > f && p.date <= tt ? sum + p.amount : sum), 0);
  const opts = { offset: (date: string) => offsets.reduce((t, f) => t + f(date), 0), invested };
  const intra = useIntraday(hs.map((h) => h.symbol), span === '1d', data);
  const g = span === '1d' ? undefined : gainSeries(data, hs, from, to, opts);
  const year = /^y\d{4}$/.test(span) ? Number(span.slice(1)) : Number(t.slice(0, 4));
  const months = monthlyGains(data, hs, year, t, opts);
  const last = g?.points[g.points.length - 1];
  const dayPts = span === '1d' && intra ? intradayGain(hs, intra.byS, data) : [];
  const dayGain = dayPts[dayPts.length - 1]?.value;
  const base = g ? g.start + Math.max(0, last?.invested ?? 0) : 0;
  const pct = last && base > 0 ? (last.gain / base) * 100 : undefined;
  const isYear = /^y\d{4}$/.test(span) || span === 'ytd';
  return (
    <div className="prices-gain viz-root">
      <div className="row" style={{ alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <h3 className="viz-title grow">Din gevinst i {depot.name} – uden det, du har sat ind</h3>
      </div>
      <SpanPicker value={span} onChange={setSpan} years={years} />
      {span === '1d' ? (
        <>
          <div className="prices-tiles">
            <div className="viz-tile"><div className="small ink2">Gevinst i dag</div><div className={`viz-tile-v ${(dayGain ?? 0) >= 0 ? 'pos' : 'neg'}`}>{dayGain === undefined ? '…' : signedKr(dayGain)}</div><div className="small muted">antal × (kurs − gårsdagens lukkekurs)</div></div>
          </div>
          {!intra ? <div className="small muted">Henter dagens kurser …</div>
            : dayPts.length > 1 ? <TimeLine label="Gevinst i dag" intraday zero signed points={dayPts} />
            : <div className="small muted">Ingen kurser i dag{intra.error ? ` (${intra.error})` : ' – børsen har måske ikke åbnet endnu'}.</div>}
        </>
      ) : g && last ? (
        <>
          <div className="prices-tiles">
            <div className="viz-tile"><div className="small ink2">Gevinst</div><div className={`viz-tile-v ${last.gain >= 0 ? 'pos' : 'neg'}`}>{signedKr(last.gain)}</div>{pct !== undefined && <div className="small muted">{pct >= 0 ? '+' : '−'}{Math.abs(pct).toLocaleString('da-DK', { maximumFractionDigits: 1 })} % af udgangspunkt + indsat</div>}</div>
            <div className="viz-tile"><div className="small ink2">{isYear ? `Ultimo ${dateShort(from)}` : `Ved start ${dateShort(from)}`}</div><div className="viz-tile-v">{kr(g.start)}</div><div className="small muted">udgangspunktet</div></div>
            <div className="viz-tile"><div className="small ink2">Sat ind netto</div><div className="viz-tile-v">{kr(last.invested)}</div><div className="small muted">flyttet til depotet i perioden</div></div>
            <div className="viz-tile"><div className="small ink2">Værdi {last.date >= addDays(t, -5) ? 'nu' : dateShort(last.date)}</div><div className="viz-tile-v">{kr(last.value)}</div><div className="small muted">estimat</div></div>
          </div>
          <TimeLine label="Gevinst" zero signed points={g.points.map((p) => ({ date: p.date, value: p.gain, extra: [{ label: 'Værdi', value: p.value }, { label: 'Sat ind netto', value: p.invested }] }))} />
        </>
      ) : <div className="small muted">Mangler kurser til at regne gevinsten for perioden.</div>}
      <div className="mg-head"><h4 className="md-h">Gevinst eller tab pr. måned · {year}</h4><span className="small muted">{signedKr(months.reduce((a, m) => a + m.gain, 0))} i alt{year === Number(t.slice(0, 4)) ? ' indtil nu' : ''}</span></div>
      <MonthGainBars items={months} />
      <span className="small muted">
        Gevinst = værdi − værdien ved periodens start − det, du har flyttet til depotet (køb, salg og indskud); den starter forfra i hver periode.
        Værdien er depotets estimat (beholdning × kurs, justeret til de værdier, du selv har tastet), så et regnskabsårs gevinst er lig årets afkast i regnskabet,
        når du har tastet ultimo. Træk hen over grafen for at markere en periode. Udbetalt udbytte er ikke med.
      </span>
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
