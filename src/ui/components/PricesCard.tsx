/**
 * Kurser på aktier og fonde: søg papiret, angiv hvor mange du har, og Finstate henter kurserne (via serveren på din egen
 * computer) og gemmer dem i dine data. Depotets værdi ved hver måneds udgang lægges ind som værdiansættelser.
 */
import { useEffect, useState } from 'react';
import { dateShort, kr } from '../../domain/format';
import { depotIds, depotValueAt, fetchFrom, priceAt, qtyAt, withDepotValues, withPrices } from '../../domain/prices';
import type { Account, AppData, Holding } from '../../domain/types';
import { uid } from '../../domain/util';
import { useStore } from '../../store/store';
import { fetchPrices, pricesAvailable, searchPapers, type Security } from '../priceApi';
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

  /** Henter kurser for papirerne og gemmer dem. */
  const fetchFor = async (symbols: string[]) => {
    const failed: string[] = [];
    for (const sym of symbols) {
      try {
        const h = await fetchPrices(sym, fetchFrom(useStore.getState().data, sym));
        update((d) => withPrices(d, h));
      } catch (e) { failed.push(`${sym}: ${(e as Error).message}`); }
    }
    return failed;
  };

  /** Lægger depotværdien ind – spørger først, hvis den erstatter værdier, du selv har tastet. */
  const applyValues = (accountId: string, ask: boolean): number | undefined => {
    const d = useStore.getState().data;
    const acc = d.accounts.find((a) => a.id === accountId)!;
    const preview = withDepotValues(d, accountId, today());
    if (preview.replaced && ask && !confirm(`Depotværdien erstatter ${preview.replaced} ${preview.replaced === 1 ? 'værdi' : 'værdier'}, du selv har tastet på ${acc.name} på samme datoer (fx ved årsskiftet).\n\nKontanter i depotet er ikke med i beregningen. Fortsæt?`)) return undefined;
    if (preview.replaced && !ask) return undefined;
    update((x) => withDepotValues(x, accountId, today()).data);
    return preview.written;
  };

  const refreshAll = () => run('Henter kurser …', async () => {
    const syms = [...new Set((data.holdings ?? []).map((h) => h.symbol))];
    const failed = await fetchFor(syms);
    const parts: string[] = [];
    for (const id of depotIds(useStore.getState().data)) {
      const n = applyValues(id, true);
      if (n !== undefined) parts.push(`${data.accounts.find((a) => a.id === id)?.name}: ${n} værdier`);
    }
    setMsg(failed.length ? { level: 'error', text: `Kunne ikke hente: ${failed.join(' · ')}` } : { level: 'info', text: `Kurserne er opdateret.${parts.length ? ` Depotværdi lagt ind – ${parts.join(', ')}.` : ''}` });
  });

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
            Angiv hvilke papirer du har i dit depot og hvor mange – så henter Finstate dagskurserne og lægger depotets værdi ind ved hver
            måneds udgang. Nettoformuen følger dermed kurserne.{DEMO && ' I demoen er papirer og kurser fiktive.'}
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
                        <tbody>{holdings.map((h) => <HoldingRow key={h.id} h={h} data={data} />)}</tbody>
                        <tfoot><tr className="sum"><td colSpan={2}>{depot.name} i dag{now?.priceDate ? ` (kurser ${dateShort(now.priceDate)})` : ''}</td><td className="prices-kurs" /><td className="num"><b>{kr(now?.value ?? 0)}</b></td><td /></tr></tfoot>
                      </table>
                    </div>
                  )}
                  {now && now.missing.length > 0 && <div className="small neg">Mangler kurser for {now.missing.join(', ')} – tryk "Hent nye kurser".</div>}
                  <AddPaper depot={depot} busy={!!busy} onAdd={(sec, qty, date) => void run('Henter kurser …', async () => {
                    update((d) => addHolding(d, depot.id, sec.symbol, qty, date));
                    const failed = await fetchFor([sec.symbol]);
                    if (failed.length) { setMsg({ level: 'error', text: failed.join(' · ') }); return; }
                    const n = applyValues(depot.id, true);
                    setMsg({ level: 'info', text: `${sec.name} er tilføjet${n !== undefined ? `, og ${depot.name} har fået ${n} værdier (én pr. måned)` : ' – depotværdien er ikke lagt ind'}.` });
                  })} />
                  {holdings.length > 0 && (
                    <div className="small muted">
                      Depotværdien = antal × lukkekurs ved hver måneds udgang (og seneste kurs i denne måned). Kontanter i depotet er ikke med – hav dem som en
                      bankkonto eller en egen post. Værdier, du selv har tastet på andre datoer, bliver stående.{' '}
                      <button className="btn sm ghost" disabled={!!busy} onClick={() => { const n = applyValues(depot.id, true); if (n !== undefined) setMsg({ level: 'info', text: `${n} værdier lagt ind på ${depot.name}.` }); }}>Læg depotværdien ind igen</button>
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
function HoldingRow({ h, data }: { h: Holding; data: AppData }) {
  const update = useStore((s) => s.update);
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState('');
  const [date, setDate] = useState(today());
  const s = data.prices?.[h.symbol];
  const q = qtyAt(h, today());
  const p = priceAt(s, today());
  const patch = (f: (x: Holding) => Holding | undefined) =>
    update((d) => ({ ...d, holdings: (d.holdings ?? []).flatMap((x) => (x.id === h.id ? (f(x) ? [f(x)!] : []) : [x])) }));
  const n = parseQty(qty);
  return (
    <>
      <tr>
        <td><div className="prices-name">{s?.name ?? h.symbol}</div><div className="muted">{h.symbol}{s && s.currency !== 'DKK' ? ` · ${s.currency} omregnet til kr.` : ''}</div></td>
        <td className="num">{fmtQty(q)}</td>
        <td className="num prices-kurs">{p ? <>{kr(p.price)}<div className="muted">{dateShort(p.date)}</div></> : '–'}</td>
        <td className="num">{p ? kr(Math.round(q * p.price)) : '–'}</td>
        <td className="num"><button className="btn sm ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Luk' : 'Køb/salg'}</button></td>
      </tr>
      {open && (
        <tr className="prices-detail"><td colSpan={5}>
          <div className="col" style={{ gap: 8 }}>
            {[...h.changes].sort((a, b) => (a.date < b.date ? -1 : 1)).map((c) => (
              <div key={c.id} className="row" style={{ gap: 8 }}>
                <span className="prices-date">{dateShort(c.date)}</span>
                <span className={c.qty >= 0 ? 'pos' : 'neg'}>{c.qty >= 0 ? 'Køb' : 'Salg'} {fmtQty(Math.abs(c.qty))} stk.</span>
                <button className="btn sm ghost" aria-label="Fjern" onClick={() => patch((x) => ({ ...x, changes: x.changes.filter((y) => y.id !== c.id) }))}>✕</button>
              </div>
            ))}
            <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label className="field">Dato<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></label>
              <label className="field">Antal (− for salg)<input inputMode="decimal" value={qty} placeholder="fx 10 eller −5" onChange={(e) => setQty(e.target.value.replace('−', '-'))} /></label>
              <button className="btn sm" disabled={!qty || !n || !date} onClick={() => { patch((x) => ({ ...x, changes: [...x.changes, { id: uid('hc'), date, qty: n }] })); setQty(''); }}>Tilføj</button>
              <span className="grow" />
              <button className="btn sm ghost" onClick={() => confirm(`Fjern ${s?.name ?? h.symbol} fra depotet? Værdier, der allerede er lagt ind, bliver stående, til du lægger depotværdien ind igen.`) && patch(() => undefined)}>Fjern papiret</button>
            </div>
            <span className="small muted">Husk at lægge depotværdien ind igen (eller hente nye kurser), når du har rettet antallet.</span>
          </div>
        </td></tr>
      )}
    </>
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
