/** Dele af depotsiden: transaktionerne gennem depotet, oplysningerne om depotet, og oprettelse af et nyt. */
import { useState } from 'react';
import { textKind } from '../../domain/brokerTrades';
import { cashAccount, depotMoves, depots, directDeposits, isDepotAccount, paperName, patchDepot, withDepositsToCash, withDepot, type Depot } from '../../domain/depots';
import { isValuationAny, withAccountInPeriods } from '../../domain/accountTypes';
import { dateShort, kr } from '../../domain/format';
import { DEPOT_HINT, DEPOT_LABEL, type DepotType } from '../../domain/paperTax';
import type { AppData } from '../../domain/types';
import { uid } from '../../domain/util';
import { useEngine } from '../../store/actions';
import { useStore } from '../../store/store';
import { KIND_LABEL } from './BrokerImport';
import { Money, SearchCombo } from './common';
import { DepotTypePicker } from './DepotTax';

const qtyF = (q: number) => Math.abs(q).toLocaleString('da-DK', { maximumFractionDigits: 4 });
const PAGE = 40;

/** Alt, der er sket i depotet: penge ind og ud, køb og salg med papiret, udbytte – og saldoen på de likvide midler. */
export function DepotTransactions({ depot, cash, paperId, onPaper, onSetup }: { depot: Depot; cash: number; paperId?: string; onPaper: (id?: string) => void; onSetup: () => void }) {
  const e = useEngine();
  const update = useStore((s) => s.update);
  const [kind, setKind] = useState<'all' | 'trades' | 'dividend' | 'money'>('all');
  const [limit, setLimit] = useState(PAGE);
  const moves = depotMoves(e.data, e.resolved, depot);
  const papers = (e.data.holdings ?? []).filter((h) => h.accountId === depot.account.id);
  const list = moves
    .filter((m) => !paperId || m.holding?.id === paperId)
    .filter((m) => kind === 'all' || (kind === 'trades' ? m.kind === 'buy' || m.kind === 'sell' : kind === 'dividend' ? m.kind === 'dividend' : m.kind === 'deposit' || m.kind === 'withdrawal'));
  const direct = directDeposits(e.data, e.resolved, depot);
  return (
    <>
      {depot.cash ? (
        <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
          <span className="depot-num num">{kr(cash)}</span>
          <span className="small ink2">likvide midler på {depot.cash.name} – køb betales herfra, og salg og udbytte lander her</span>
        </div>
      ) : (
        <div className="banner warn"><span className="small">Depotet har ingen konto til likvide midler, så du kan kun se selve handlerne her.</span><span className="spacer" /><button className="btn sm" onClick={onSetup}>Vælg konto</button></div>
      )}
      {direct.length > 0 && depot.cash && (
        <div className="banner warn">
          <span className="small"><b>{direct.length} {direct.length === 1 ? 'overførsel går' : 'overførsler går'} direkte til papirerne</b> ({kr(Math.abs(direct.reduce((a, t) => a + t.amount, 0)))}), men pengene landede på {depot.cash.name}. Så tæller de både som indskud her og igen, når du køber for dem.</span>
          <span className="spacer" />
          <button className="btn sm" onClick={() => update((d) => withDepositsToCash(d, depot, direct.map((t) => t.id)))}>Ret til {depot.cash.name}</button>
        </div>
      )}
      <div className="row" style={{ gap: 10 }}>
        <div className="seg depot-seg" role="radiogroup" aria-label="Vis">
          {([['all', 'Alle'], ['trades', 'Køb og salg'], ['dividend', 'Udbytte'], ['money', 'Ind- og udbetalinger']] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={kind === k} className={kind === k ? 'on plain' : ''} onClick={() => { setKind(k); setLimit(PAGE); }}>{l}</button>)}
        </div>
        {papers.length > 0 && <SearchCombo className="sm" options={papers.map((h) => ({ id: h.id, label: paperName(e.data, h) }))} value={paperId} onChange={onPaper} allowClear="Alle papirer" placeholder="Alle papirer" ariaLabel="Papir" searchPlaceholder="Søg papir…" emptyText="Intet papir matcher" />}
      </div>
      {!list.length ? <div className="small muted">{moves.length ? 'Ingen transaktioner passer til valget.' : 'Ingen transaktioner endnu – importér en eksport fra Nordnet eller din bank.'}</div> : (
        <div className="table-wrap">
          <table className="small depot-moves">
            <thead><tr><th>Dato</th><th>Hvad</th><th>Papir eller tekst</th><th className="num">Antal</th><th className="num">Beløb</th><th className="num depot-bal">Saldo</th></tr></thead>
            <tbody>
              {list.slice(0, limit).map((m) => (
                <tr key={m.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{dateShort(m.date)}</td>
                  <td><span className={`chip dm-${m.kind}`}>{KIND_LABEL[m.kind]}</span></td>
                  <td className="ellipsis" style={{ maxWidth: 320 }}>
                    {m.tx ? <button className="link-btn" title={`${m.tx.text} – åbn i Kategorisér`} onClick={() => useStore.getState().showTx(m.tx!.id)}>{m.holding ? paperName(e.data, m.holding) : m.tx.paper?.name ?? m.text}</button> : m.text}
                    {!m.tx && <span className="muted"> · ingen transaktion på kontoen</span>}
                  </td>
                  <td className="num">{m.change ? <>{qtyF(m.change.qty)}{m.change.price !== undefined && <span className="muted"> à {m.change.price.toLocaleString('da-DK', { maximumFractionDigits: 4 })}</span>}</> : ''}</td>
                  <td className="num">{m.amount !== undefined ? <Money v={m.amount} decimals colored /> : m.change?.amount !== undefined ? <span className="muted">{kr(m.change.amount)}</span> : ''}</td>
                  <td className="num depot-bal">{m.balance !== undefined ? <Money v={m.balance} decimals /> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.length > limit && <div><button className="btn sm ghost" onClick={() => setLimit(limit + 100)}>Vis flere ({list.length - limit})</button></div>}
    </>
  );
}

/** Konti, der kan være et depots likvide midler. En konto, der allerede hører til et andet depot, viser hvilket. */
const cashOptions = (data: AppData, self?: string) => {
  const all = depots(data);
  // Konti med værdipapirhandler først – det er næsten altid en af dem.
  const trades = new Set(data.txs.filter((t) => t.paper || t.trade || ['buy', 'sell'].includes(textKind(t))).map((t) => t.accountId));
  return data.accounts.filter((a) => a.kind === 'bank' && !a.archived)
    .sort((a, b) => Number(trades.has(b.id)) - Number(trades.has(a.id)))
    .map((a) => { const other = all.find((x) => x.cash?.id === a.id && x.account.id !== self && !x.cashGuessed); return { id: a.id, label: a.name, hint: other ? `· bruges af ${other.account.name}` : undefined }; });
};

/** Kontotype, depotnummer og hvilken konto de likvide midler står på. */
export function DepotSettings({ depot }: { depot: Depot }) {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const periodId = useStore((s) => s.periodId);
  const id = depot.account.id;
  const [no, setNo] = useState(depot.no ?? '');
  const [name, setName] = useState(depot.account.name);
  const createCash = () => update((d) => {
    const cid = uid('acc');
    const acc = cashAccount(cid, depot.account.name, depot.no, depot.account.typeId);
    return patchDepot(withAccountInPeriods({ ...d, accounts: d.accounts.flatMap((a) => (a.id === id ? [a, acc] : [a])) }, cid, periodId), id, { cashAccountId: cid });
  });
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
        <label className="field">Navn<input value={name} onChange={(ev) => setName(ev.target.value)} onBlur={() => (name.trim() ? update((d) => patchDepot(d, id, { name: name.trim() })) : setName(depot.account.name))} /></label>
        <label className="field">Depotnummer
          <input value={no} placeholder="fx 12345678" onChange={(ev) => setNo(ev.target.value)} onBlur={() => update((d) => patchDepot(d, id, { depotNo: no.trim() || undefined }))} />
          <span className="muted">Så en eksport med flere depoter lander rigtigt</span>
        </label>
        <label className="field">Likvide midler står på
          <SearchCombo className="sm" options={cashOptions(data, id)} value={depot.cash?.id} allowClear="Ingen likvide midler" placeholder="Ingen likvide midler" ariaLabel="Konto til likvide midler" searchPlaceholder="Søg konto…" emptyText="Ingen konto matcher"
            onCreate={createCash} createLabel={() => `+ Opret "${depot.account.name} – kontanter"`}
            onChange={(cashAccountId) => update((d) => patchDepot(d, id, { cashAccountId: cashAccountId ?? '' }))} />
          {depot.cashGuessed && <span className="muted">Gættet ud fra dine handler. <button type="button" className="link-btn" onClick={() => update((d) => patchDepot(d, id, { cashAccountId: depot.cash!.id }))}>Det er rigtigt</button></span>}
        </label>
      </div>
      <DepotTypePicker depot={depot.account} />
      <div className="small muted">Depotet er to poster på balancen: {depot.account.name} (papirerne){depot.cash ? ` og ${depot.cash.name} (de likvide midler)` : ''}. <button className="link-btn" onClick={() => useStore.getState().showPost(id)}>Se dem under Aktiver &amp; passiver</button></div>
    </div>
  );
}

const TYPES: DepotType[] = ['frit', 'ask', 'pension', 'boern'];

/** Opret et depot – eller gør en værdipost, du allerede har, til et. */
export function NewDepotForm({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }) {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const periodId = useStore((s) => s.periodId);
  const [name, setName] = useState('');
  const [type, setType] = useState<DepotType>('frit');
  const [cash, setCash] = useState<string | undefined>('new');
  const others = data.accounts.filter((a) => isValuationAny(a) && a.side === 'asset' && !a.archived && !isDepotAccount(data, a));
  const create = () => {
    if (!name.trim()) return;
    let id = '';
    update((d) => {
      // Har kontoen allerede et (gættet) depot, slippes den dér.
      const r = withDepot(d, { name, type, cash }, periodId);
      id = r.id;
      return cash && cash !== 'new' ? patchDepot(r.data, r.id, { cashAccountId: cash }) : r.data;
    });
    onDone(id);
  };
  return (
    <div className="card">
      <div className="card-head"><h2 className="grow">Nyt depot</h2><button className="btn sm ghost" onClick={onCancel}>Annullér</button></div>
      <div className="col" style={{ gap: 14 }}>
        <div className="small ink2">Har du en eksport fra Nordnet, er det nemmest at <button className="link-btn" onClick={() => useStore.getState().goTo({ view: 'import', key: 'import:drop' })}>importere den</button> – så oprettes depoterne ud fra filen.</div>
        <div className="row" style={{ alignItems: 'flex-end', gap: 14 }}>
          <label className="field">Navn<input autoFocus value={name} placeholder="fx Aktiesparekonto" onChange={(ev) => setName(ev.target.value)} onKeyDown={(ev) => { if (ev.key === 'Enter') create(); }} /></label>
          <label className="field">Likvide midler står på
            <SearchCombo className="sm" options={[{ id: 'new', label: 'En ny konto' }, ...cashOptions(data)]} value={cash} allowClear="Ingen likvide midler" placeholder="Ingen likvide midler" onChange={setCash} ariaLabel="Konto til likvide midler" searchPlaceholder="Søg konto…" emptyText="Ingen konto matcher" />
          </label>
        </div>
        <div className="col" style={{ gap: 6, alignItems: 'flex-start' }}>
          <div className="seg sm" role="radiogroup" aria-label="Kontotype" style={{ flexWrap: 'wrap' }}>
            {TYPES.map((x) => <button key={x} role="radio" aria-checked={type === x} className={type === x ? 'on plain' : ''} onClick={() => setType(x)}>{DEPOT_LABEL[x]}</button>)}
          </div>
          <span className="small muted">{DEPOT_HINT[type]}</span>
        </div>
        <div className="row">
          <button className="btn primary" disabled={!name.trim()} onClick={create}>Opret depot</button>
          {others.length > 0 && (
            <>
              <span className="small muted">eller brug en post, du har:</span>
              <SearchCombo className="sm" options={others.map((a) => ({ id: a.id, label: a.name }))} value={undefined} placeholder="— vælg post —" ariaLabel="Brug en eksisterende post som depot" searchPlaceholder="Søg post…" emptyText="Ingen post matcher"
                onChange={(id) => { if (id) { update((d) => patchDepot(d, id, { depotType: type })); onDone(id); } }} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
