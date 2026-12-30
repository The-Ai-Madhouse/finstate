/**
 * Import af en depot-eksport (fx Nordnet): filen kan rumme flere depoter. Hvert depotnummer vises for sig – med dets
 * transaktioner, papirer og likvide midler – og du vælger, hvilket depot i Finstate det er (eller opretter det).
 */
import { useState } from 'react';
import { importBroker, previewDepot, splitByDepot, suggestTarget, targetCash, type DepotGroup, type DepotPreview, type DepotTarget } from '../../domain/brokerImport';
import { foreignRows, type BrokerKind } from '../../domain/brokerTrades';
import { depots } from '../../domain/depots';
import { dateDa, kr } from '../../domain/format';
import { DEPOT_HINT, DEPOT_LABEL, type DepotType } from '../../domain/paperTax';
import { orderChain } from '../../domain/reconcile';
import { withSuAuto } from '../../domain/suAuto';
import type { AppData, ColumnMapping } from '../../domain/types';
import { usePeriod } from '../../store/actions';
import { useStore } from '../../store/store';
import { PHONE } from '../../phone';
import { syncDepots } from '../depotSync';
import { InfoBox, Money, SearchCombo } from './common';
import { ColumnSection, type Pending } from './ImportColumns';

export const KIND_LABEL: Record<BrokerKind, string> = {
  buy: 'Køb', sell: 'Salg', dividend: 'Udbytte', deposit: 'Indbetaling', withdrawal: 'Udbetaling', tax: 'Skat', fee: 'Gebyr', interest: 'Rente', other: 'Andet',
};
const TYPES: DepotType[] = ['frit', 'ask', 'pension', 'boern'];
const FETCH_KEY = 'finstate:ui:brokerHoldings';
const today = () => new Date().toISOString().slice(0, 10);

export function BrokerImportCard({ p, onChange, onDone, onCancel }: { p: Pending; onChange: (p: Pending) => void; onDone: (msg: string) => void; onCancel: () => void }) {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const period = usePeriod();
  const m = p.mapping as ColumnMapping;
  const groups = splitByDepot(p.sheet, m);
  // Dine valg pr. depotnummer – ellers forslaget. null = du skal selv vælge.
  const [picked, setPicked] = useState<Record<string, DepotTarget>>({});
  const targetOf = (g: DepotGroup): DepotTarget | undefined => picked[g.no] ?? suggestTarget(data, g.no);
  // Kurserne hentes kun, hvis du beder om det (der sendes, hvilke papirer der slås op).
  const [fetchPrices, setFetch] = useState(() => { try { return !PHONE && localStorage.getItem(FETCH_KEY) === '1'; } catch { return false; } });
  const rememberFetch = (v: boolean) => { setFetch(v); try { localStorage.setItem(FETCH_KEY, v ? '1' : '0'); } catch { /* ingen adgang */ } };

  // Perioden gælder hele filen – også for et depot, der ikke havde bevægelser de første eller sidste dage.
  const dates = groups.flatMap((g) => previewDepot(data, g, m, undefined).txs.map((t) => t.date)).sort();
  const from = p.from ?? dates[0], to = p.to ?? dates[dates.length - 1];
  const rangeBad = !!from && !!to && from > to;
  const rows = groups.map((g) => { const target = targetOf(g); return { g, target, pv: previewDepot(data, g, m, target, { from, to }) }; });

  const key = (t?: DepotTarget) => (!t || t.to === 'new' ? undefined : targetCash(data, t)?.id ?? t.id);
  const clash = rows.filter((r) => key(r.target) && rows.some((o) => o !== r && key(o.target) === key(r.target)));
  const missing = rows.filter((r) => !r.target || (r.target.to === 'new' && !r.target.name.trim()));
  const sum = (f: (pv: DepotPreview) => number) => rows.reduce((a, r) => a + f(r.pv), 0);
  const fresh = sum((x) => x.fresh.length), trades = sum((x) => x.newTrades.length), fills = sum((x) => x.fills), errors = sum((x) => x.errors.length), outside = sum((x) => x.outside);
  const foreign = foreignRows(p.sheet, m.amount);
  const off = period ? rows.flatMap((r) => r.pv.fresh).filter((t) => t.date < period.start || t.date > period.end).length : 0;

  const doImport = () => {
    if (off && period && !confirm(`${off} af de ${fresh} nye transaktioner ligger uden for ${period.name}, som du har åbent.\n\nImportér alligevel?`)) return;
    const plans = rows.map((r) => ({ group: r.g, target: r.target! }));
    const r = importBroker(useStore.getState().data, plans, m, { fileName: p.fileName, from, to, periodId: period?.id, signature: p.sheet.headerSignature });
    update(() => withSuAuto(r.data, today()).data);
    if (fetchPrices && r.depotIds.length) void syncDepots(r.depotIds).catch(() => {});
    onDone(`${p.fileName}: ${r.done.map((x) => `${x.name} fik ${x.fresh} transaktioner${x.trades ? ` og ${x.trades} køb/salg` : ''}${x.moved ? ` (${x.moved} flyttet fra en anden konto)` : ''}`).join(' · ')}.`
      + `${fetchPrices ? ' Kurserne hentes nu.' : ''} Se depoterne under Værdipapirer.`);
  };

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="grow ellipsis keep-case">{p.fileName}</h2>
        <span className="chip">Depot-eksport</span>
        <span className="muted small">{p.sheet.rows.length} rækker</span>
        <button className="btn sm ghost" onClick={onCancel}>Fjern</button>
      </div>

      <div className="section-label">1 · {groups.length > 1 ? `Filen har ${groups.length} depoter – hvor hører de til?` : 'Hvilket depot er filen fra?'}</div>
      <InfoBox label="Sådan bogføres et depot">
        Et depot har <b>likvide midler</b> og <b>værdipapirer</b>. Alle transaktioner ligger på de likvide midler, og saldoen i filen er dem.
        Et køb er ikke en udgift – pengene flytter fra de likvide midler over i papirerne, og et salg flytter dem tilbage. Udbytte er en indtægt.
        Alle køb og salg i filen lægges i beholdningen (også uden for perioden), så antallet passer. Det, du allerede selv har afgjort, røres ikke.
      </InfoBox>
      <div className="bi-list">
        {rows.map((r) => (
          <GroupCard key={r.g.no} data={data} g={r.g} pv={r.pv} target={r.target} clash={clash.includes(r)} onTarget={(t) => setPicked((x) => ({ ...x, [r.g.no]: t }))} />
        ))}
      </div>

      <ColumnSection step={2} sheet={p.sheet} mapping={p.mapping} onChange={(mapping) => onChange({ ...p, mapping })} />

      <div className="section-label">3 · Hvilken periode dækker filen?</div>
      <div className="row" style={{ marginBottom: 16, alignItems: 'flex-end' }}>
        <label className="field">Fra<input type="date" value={from ?? ''} onChange={(e) => onChange({ ...p, from: e.target.value || undefined })} aria-label="Filen dækker fra" /></label>
        <label className="field">Til<input type="date" value={to ?? ''} onChange={(e) => onChange({ ...p, to: e.target.value || undefined })} aria-label="Filen dækker til" /></label>
        {(p.from || p.to) && dates.length > 0 && <button className="btn sm ghost" onClick={() => onChange({ ...p, from: undefined, to: undefined })}>Hele filen ({dateDa(dates[0])} – {dateDa(dates[dates.length - 1])})</button>}
        {period && (from !== period.start || to !== period.end) && <button className="btn sm ghost" onClick={() => onChange({ ...p, from: period.start, to: period.end })}>Hele {period.name}</button>}
      </div>

      <div className="section-label">4 · Importér</div>
      {rangeBad && <div className="banner warn" style={{ marginBottom: 12 }}>"Fra" skal ligge før "Til".</div>}
      {missing.length > 0 && <div className="banner warn" style={{ marginBottom: 12 }}>Vælg, hvor {missing.map((r) => (r.g.no ? `depot ${r.g.no}` : 'filens transaktioner')).join(' og ')} hører til (trin 1).</div>}
      {clash.length > 0 && <div className="banner warn" style={{ marginBottom: 12 }}>To depoter i filen kan ikke lægges i samme depot – så passer hverken saldo eller beholdning.</div>}
      {foreign > 0 && <div className="banner warn" style={{ marginBottom: 12 }}>{foreign} {foreign === 1 ? 'række er' : 'rækker er'} i en anden valuta end kroner. Finstate regner i kroner, så beløbene på {foreign === 1 ? 'den' : 'dem'} bliver forkerte – fjern dem fra filen, eller ret dem bagefter.</div>}
      {off > 0 && period && (
        <div className="banner warn" style={{ marginBottom: 12 }}>
          <span><b>{off} af de {fresh} nye transaktioner ligger uden for {period.name}</b>, som du har åbent.</span>
          <span className="spacer" />
          <button className="btn sm" onClick={() => onChange({ ...p, from: period.start, to: period.end })}>Kun {period.name}</button>
        </div>
      )}
      {!PHONE && trades > 0 && (
        <label className="row small" style={{ marginBottom: 12, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
          <input type="checkbox" checked={fetchPrices} style={{ marginTop: 3, flex: 'none' }} onChange={(e) => rememberFetch(e.target.checked)} />
          <span><b>Hent kurser på papirerne bagefter</b> – så depotets værdi følger kursen. Finstate slår op hos Yahoo Finance fra din egen computer og sender kun, hvilket papir det er, aldrig antal eller beløb.</span>
        </label>
      )}
      <div className="row">
        <span className="chip user">{fresh} nye transaktioner</span>
        {trades > 0 && <span className="chip user">{trades} køb/salg</span>}
        {fills > 0 && <span className="chip user" title="Fandtes i forvejen – filen fortæller, hvilket papir de handler om">{fills} får papir eller kurtage tilføjet</span>}
        {outside > 0 && <span className="chip" title="Uden for den valgte periode – importeres ikke">{outside} uden for perioden</span>}
        {errors > 0 && <span className="chip review" title={rows.flatMap((r) => r.pv.errors).slice(0, 5).map((e) => e.reason).join('\n')}>{errors} rækker sprunget over</span>}
        <span className="spacer" />
        <button className="btn primary" disabled={rangeBad || !!missing.length || !!clash.length || (!fresh && !trades && !fills)} onClick={doImport}>
          {fresh ? `Importér ${fresh} transaktioner` : trades ? `Læg ${trades} køb/salg i beholdningen` : fills ? `Opdatér ${fills} transaktioner` : 'Intet nyt i filen'}
        </button>
      </div>
    </div>
  );
}

/** Ét depot i filen: hvad det indeholder, og hvilket depot i Finstate det er. */
function GroupCard({ data, g, pv, target, clash, onTarget }: { data: AppData; g: DepotGroup; pv: DepotPreview; target?: DepotTarget; clash: boolean; onTarget: (t: DepotTarget) => void }) {
  const [show, setShow] = useState(false);
  const all = depots(data);
  const linked = new Set(all.map((x) => x.cash?.id));
  const loose = data.accounts.filter((a) => a.kind === 'bank' && !a.archived && !linked.has(a.id));
  const options = [
    ...all.map((x) => ({ id: `depot:${x.account.id}`, label: x.account.name, hint: x.no ? `· nr. ${x.no}` : undefined })),
    { id: 'new', label: 'Opret som nyt depot' },
    ...loose.map((a) => ({ id: `cash:${a.id}`, label: a.name, hint: '· konto uden depot endnu' })),
  ];
  const value = !target ? undefined : target.to === 'new' ? 'new' : `${target.to}:${target.id}`;
  const pick = (id?: string) => {
    if (!id) return;
    if (id === 'new') onTarget({ to: 'new', name: g.no ? `Depot ${g.no}` : 'Depot', type: 'frit' });
    else onTarget({ to: id.startsWith('cash:') ? 'cash' : 'depot', id: id.slice(id.indexOf(':') + 1) });
  };
  const kinds = new Map<BrokerKind, number>();
  for (const t of pv.txs) { const k = pv.kinds.get(t.id) ?? 'other'; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  const chain = orderChain(pv.txs);
  const last = chain.ordered[chain.ordered.length - 1];
  const from = [...new Set([...pv.moved.values()].map((t) => data.accounts.find((a) => a.id === t.accountId)?.name))].filter(Boolean).join(' og ');
  const existing = new Set(pv.txs.filter((t) => !pv.fresh.includes(t)).map((t) => t.id));
  return (
    <section className="bi-depot" aria-label={g.no ? `Depot ${g.no}` : 'Depot'}>
      <div className="bi-head">
        <div className="grow">
          <div className="bi-no">{g.no ? `Depot ${g.no}` : 'Filen har intet depotnummer'}</div>
          <div className="small ink2">{pv.txs.length} transaktioner{g.papers ? ` · ${g.trades.length} køb/salg i ${g.papers} ${g.papers === 1 ? 'papir' : 'papirer'}` : ' · ingen køb eller salg'}</div>
        </div>
        {last?.balance !== undefined && <div className="bi-cash"><b className="num">{kr(last.balance)}</b><span className="small ink2">likvide midler {dateDa(last.date)}</span></div>}
      </div>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="field">Hører til
          <SearchCombo className="sm" options={options} value={value} onChange={pick} needsChoice placeholder="— vælg depot —" ariaLabel={`Depot i Finstate for ${g.no || 'filen'}`} searchPlaceholder="Søg depot eller konto…" emptyText="Intet matcher" />
        </label>
        {target?.to === 'new' && (
          <>
            <label className="field">Navn<input value={target.name} onChange={(e) => onTarget({ ...target, name: e.target.value })} /></label>
            <div>
              <div className="seg sm" role="radiogroup" aria-label="Kontotype">
                {TYPES.map((x) => <button key={x} role="radio" aria-checked={target.type === x} className={target.type === x ? 'on plain' : ''} title={DEPOT_HINT[x]} onClick={() => onTarget({ ...target, type: x })}>{DEPOT_LABEL[x]}</button>)}
              </div>
            </div>
          </>
        )}
      </div>
      {target?.to === 'new' && <div className="small muted">Der oprettes to poster, som hører sammen: "{target.name || 'Depot'}" med papirerne og "{target.name || 'Depot'} – kontanter" med de likvide midler.</div>}
      {target?.to === 'depot' && !targetCash(data, target) && <div className="small muted">Depotet har ingen konto til likvide midler endnu – den oprettes.</div>}
      {target?.to === 'cash' && g.trades.length > 0 && <div className="small muted">Kontoen bliver depotets likvide midler, og der oprettes en post til papirerne.</div>}
      {clash && <div className="small neg">Et andet depot i filen peger samme sted hen.</div>}
      {pv.moved.size > 0 && <div className="banner info small">{pv.moved.size} af transaktionerne ligger allerede på {from}. De flyttes hertil med dine valg, så de ikke tæller to gange.</div>}
      <div className="row" style={{ gap: 6 }}>
        {[...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => <span key={k} className="chip">{n} {KIND_LABEL[k].toLowerCase()}</span>)}
        {existing.size > 0 && <span className="chip">{existing.size} findes allerede</span>}
        {pv.txs.length > 0 && (chain.breaks.length
          ? <span className="chip review" title="Saldoen i filen passer ikke med beløbene – der mangler transaktioner">Saldoen passer ikke {chain.breaks.length} {chain.breaks.length === 1 ? 'sted' : 'steder'}</span>
          : last?.balance !== undefined && <span className="chip user" title="Hver saldo = forrige saldo + beløb, så ingen transaktioner mangler">Saldoen passer ✓</span>)}
        {g.skipped.filter((x) => !/udbytte|dividend|skat|tax/i.test(x.type)).map((x) => <span key={x.type} className="chip review" title="Ændrer måske antallet (fx et split) – ret beholdningen selv under Værdipapirer">{x.count} {x.type.toLowerCase()} tælles ikke i beholdningen</span>)}
        <span className="spacer" />
        {pv.txs.length > 0 && <button className="btn sm ghost" aria-expanded={show} onClick={() => setShow(!show)}>{show ? 'Skjul transaktioner' : 'Vis transaktioner'}</button>}
      </div>
      {show && (
        <div className="table-wrap import-scroll">
          <table className="small">
            <thead><tr><th>Dato</th><th>Hvad</th><th>Tekst</th><th className="num">Beløb</th><th className="num">Saldo</th><th /></tr></thead>
            <tbody>
              {pv.txs.map((t) => (
                <tr key={t.id} className={existing.has(t.id) ? 'muted' : ''}>
                  <td style={{ whiteSpace: 'nowrap' }}>{dateDa(t.date)}</td>
                  <td>{KIND_LABEL[pv.kinds.get(t.id) ?? 'other']}</td>
                  <td className="ellipsis" style={{ maxWidth: 320 }} title={t.text}>{t.paper?.name ?? t.text}</td>
                  <td className="num"><Money v={t.amount} decimals colored /></td>
                  <td className="num">{t.balance !== undefined ? <Money v={t.balance} decimals /> : ''}</td>
                  <td>{existing.has(t.id) ? <span className="chip">findes</span> : pv.moved.has(t.id) ? <span className="chip">flyttes</span> : <span className="chip user">ny</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
