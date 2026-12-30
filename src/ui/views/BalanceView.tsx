import { TRANSFER_LABEL, postMovements, transferInfo, type TransferKind } from '../../domain/transfers';
import { NoPeriod } from '../components/PeriodPrompt';
import { Fragment, useState } from 'react';
import { KIND_HINT, KIND_LABEL, isValuationAny, kindIn, NO_TYPE, noteFor, suggestCategory, switchKind, switchKindIn, typeName, withAccountInPeriods, withValuation } from '../../domain/accountTypes';
import { dateShort, kr } from '../../domain/format';
import type { BsRow } from '../../domain/ledger';
import type { Account, Period, Valuation } from '../../domain/types';
import { addDays, uid } from '../../domain/util';
import { deleteAccount, deleteImpact, moveAccounts, useEngine, usePeriod } from '../../store/actions';
import { useStore } from '../../store/store';
import { useFocusIntent } from '../components/NavFocus';
import { AccountNote, AmountInput, CategoryCombo, KindSelect, Money, ResultParts, SearchCombo, TypeSelect, InfoBox } from '../components/common';
import { valuationResultInPeriod } from '../../domain/ledger';
import { BalanceSourcesDialog } from '../components/SourcesDialog';
import { SettleToggle } from '../components/SettlePanel';
import { isSettled } from '../../domain/settle';
import { balanceBlocks, depotOf, depots, isDepotAccount, paperName, rowName, type BalanceBlock, type Depot } from '../../domain/depots';
import { DEPOT_LABEL } from '../../domain/paperTax';
import { PutInDepot } from '../components/DepotParts';
import { decodeBytes } from '../../domain/csv';
import { qtyAt, tracksPrices, valueSource } from '../../domain/prices';
import { lastPerMonth, readValueSheet, seriesFrom, withValueSeries, type ValueSheet } from '../../domain/valueSeries';

export function BalanceView() {
  const period = usePeriod();
  return (
    <div className="stack">
      <h1>Aktiver & passiver</h1>
      {period ? <BalanceSheet period={period} /> : <NoPeriod title="Vælg en periode for at se balancen" />}
      <Opening />
    </div>
  );
}

const SIDE_LABEL = { asset: 'Aktiver', liability: 'Passiver' } as const;

type SrcReq = { ref: string; label: string; side: 'asset' | 'liability'; view: 'primo' | 'period' };
type ShowSources = (s: SrcReq) => void;

/** Klikbart beløb i balancen → "Hvad består posten af?" */
function SrcAmount({ v, signed, colored, inverted, onOpen }: { v: number; signed?: boolean; colored?: boolean; inverted?: boolean; onOpen: () => void }) {
  return (
    <button className="amount-link" title="Se hvad beløbet består af" onClick={(ev) => { ev.stopPropagation(); onOpen(); }}>
      <Money precise v={v} signed={signed} colored={colored} inverted={inverted} />
    </button>
  );
}

/** Det, der trækkes lige nu: en post eller et helt depot (kun inden for samme side). */
let dragging: { ids: string[]; side: Account['side'] } | undefined;

/** Hele balancen ét sted: aktiver og passiver, redigerbare på stedet. */
function BalanceSheet({ period }: { period: Period }) {
  const e = useEngine();
  const s = e.statement(period);
  const [open, setOpen] = useState<string>();
  // Kommer man fra Overblik, Kategorisér eller Overførsler med en bestemt post: fold den ud (rul og fremhæv klares af NavFocus).
  useFocusIntent('balance', (f) => {
    const id = f.ctx?.open;
    if (!id) return;
    if (s.rows.some((r) => r.ref === `acc:${id}`)) { setOpen(id); return; }
    const acc = e.data.accounts.find((a) => a.id === id);
    if (acc && !f.quiet) useStore.getState().setNavNotice({ text: `${acc.name} er ikke med i balancen for ${period.name}. Tilføj den med "+ Tilføj aktiv/passiv" – eller vælg den i Indstillinger → Poster.` });
  });
  // Netop oprettet post: markøren skal stå i det felt, der skal udfyldes.
  const [justAdded, setJustAdded] = useState<string>();
  const [sources, setSources] = useState<SrcReq>();
  // Periodens poster (og poster uden for listen, der har en saldo) – placeret efter fortegn: positiv = aktiv, negativ = passiv.
  const accById = new Map(e.data.accounts.map((a) => [`acc:${a.id}`, a]));
  const sign = (sd: 'asset' | 'liability') => (sd === 'asset' ? 1 : -1);

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="grow">Balance {period.name}</h2>
        <span className="small muted">Primo = {addDays(period.start, -1)} · Ultimo = {period.end}</span>
      </div>
      <InfoBox>
        Alt du ejer og skylder. Bankkonti følger dine importerede transaktioner; andre poster følger enten dine overførsler, eller du skriver værdien selv.
        En post med positiv saldo står under aktiver, en med negativ under passiver. Ændringer, der ikke skyldes dine egne overførsler, bliver til afkast, renter m.m. – klik på en række for detaljer.
      </InfoBox>
      <table className="bs">
        {(['asset', 'liability'] as const).map((sd) => {
          const accRows = s.rows.filter((r) => r.side === sd && accById.has(r.ref));
          const autoRows = s.rows.filter((r) => r.side === sd && (r.kind === 'cp' || r.kind === 'transit'));
          const total = sd === 'asset' ? [s.assetsOpen, s.assetsClose] : [s.liabOpen, s.liabClose];
          return (
            <tbody key={sd}>
              <tr className="bs-head">
                <th>{SIDE_LABEL[sd]}</th><th>Type</th><th className="num">Primo</th><th className="num">Ultimo</th><th className="num">Ændring</th><th />
              </tr>
              {balanceBlocks(e.data, accRows).flatMap((b) => {
                // Gæld (fx en overtrukket kontantkonto) grupperes ikke – depotet står under aktiver.
                const depot = sd === 'asset' ? b.depot : undefined;
                const line = (row: BsRow) => {
                  const a = accById.get(row.ref)!;
                  return (
                    <AccountRow key={a.id} acc={a} row={row} period={period} depot={depot} expanded={open === a.id} justAdded={justAdded === a.id} onToggle={() => setOpen(open === a.id ? undefined : a.id)} onSources={setSources} />
                  );
                };
                if (!depot) return b.rows.map(line);
                const id = depot.account.id;
                return [<DepotRow key={`depot:${id}`} block={b} period={period} own={b.rows.some((r) => r.ref === `acc:${id}`)} expanded={open === id} onToggle={() => setOpen(open === id ? undefined : id)} />, ...b.rows.map(line)];
              })}
              {autoRows.map((r) => (
                <tr key={r.ref} data-focus={r.kind === 'cp' ? 'balance:cp' : 'balance:transit'}>
                  <td>{r.label}</td>
                  <td><span className="chip" title={r.kind === 'transit' ? 'Interne overførsler, hvor den anden side ikke er fundet (endnu) – klik "Løs det" for en forklaring' : undefined}>{r.kind === 'cp' ? (r.side === 'asset' ? 'Tilgodehavende · udlæg' : 'Gæld · udlæg') : 'Penge undervejs'}</span></td>
                  <td className="num"><SrcAmount v={r.open * sign(sd)} onOpen={() => setSources({ ref: r.ref, label: r.label, side: sd, view: 'primo' })} /></td>
                  <td className="num"><SrcAmount v={r.close * sign(sd)} onOpen={() => setSources({ ref: r.ref, label: r.label, side: sd, view: 'period' })} /></td>
                  <td className="num ink2"><SrcAmount v={(r.close - r.open) * sign(sd)} signed colored inverted={sd === 'liability'} onOpen={() => setSources({ ref: r.ref, label: r.label, side: sd, view: 'period' })} /></td>
                  <td className="num">{r.kind === 'cp'
                    ? <button className="btn sm ghost" title="Se udlæggene, beløbet består af" onClick={() => setSources({ ref: r.ref, label: r.label, side: sd, view: 'period' })}>Se udlæg</button>
                    : r.close ? <button className="btn sm" title="Hvad er det – og hvordan løser jeg det?" onClick={() => setSources({ ref: r.ref, label: r.label, side: sd, view: 'period' })}>Løs det →</button>
                    : <button className="btn sm ghost" onClick={() => useStore.getState().showTransfers({ status: 'transit' })}>Se overførsler →</button>}</td>
                </tr>
              ))}
              <AddRow side={sd} period={period} onAdded={(id) => { setOpen(id); setJustAdded(id); }} />
              <tr className="sum">
                <td colSpan={2}>{SIDE_LABEL[sd]} i alt</td>
                <td className="num"><Money precise v={total[0]} /></td>
                <td className="num"><Money precise v={total[1]} /></td>
                <td className="num"><Money precise v={total[1] - total[0]} signed colored inverted={sd === 'liability'} /></td>
                <td />
              </tr>
              <tr className="bs-gap"><td colSpan={6} /></tr>
            </tbody>
          );
        })}
        <tbody>
          <tr className="sum equity">
            <td colSpan={2}>Egenkapital (aktiver − passiver)</td>
            <td className="num"><Money precise v={s.equityOpen} /></td>
            <td className="num"><Money precise v={s.equityClose} /></td>
            <td className="num"><Money precise v={s.equityClose - s.equityOpen} signed colored /></td>
            <td />
          </tr>
        </tbody>
      </table>
      {sources && <BalanceSourcesDialog refKey={sources.ref} label={sources.label} side={sources.side} view={sources.view} period={period} onClose={() => setSources(undefined)} />}
    </div>
  );
}

/** Overskriften for et depot: dets eget navn og summen af det, der ligger i det (rækkerne under). */
function DepotRow({ block, period, own, expanded, onToggle }: { block: BalanceBlock; period: Period; own: boolean; expanded: boolean; onToggle: () => void }) {
  const depot = block.depot!;
  const acc = depot.account;
  const ids = block.rows.map((r) => r.ref.slice(4));
  const [draggable, setDraggable] = useState(false);
  const [over, setOver] = useState(false);
  const sum = (f: (r: BsRow) => number) => block.rows.reduce((t, r) => t + f(r), 0);
  const open = sum((r) => r.open), close = sum((r) => r.close);
  return (
    <Fragment>
      <tr className={`depot-head ${over ? 'drop-over' : ''}`} {...(own ? {} : { 'data-postrow': acc.id, 'data-focus': `post:${acc.id}` })}
        draggable={draggable}
        onDragStart={(ev) => { dragging = { ids, side: 'asset' }; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', acc.id); }}
        onDragEnd={() => { dragging = undefined; setDraggable(false); }}
        onDragOver={(ev) => { if (dragging && dragging.side === 'asset' && !dragging.ids.includes(ids[0])) { ev.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(ev) => { ev.preventDefault(); setOver(false); if (dragging) moveAccounts(dragging.ids, firstInList(ids)); dragging = undefined; }}>
        <td>
          <span className="drag-handle" title="Træk for at flytte hele depotet" aria-hidden onMouseDown={() => setDraggable(true)} onMouseUp={() => setDraggable(false)}>⋮⋮</span>
          <b>{acc.name}</b>
          <div className="small muted depot-sub">Depot{depot.no ? ` nr. ${depot.no}` : ''} · <button className="link-btn" onClick={() => useStore.getState().goTo({ view: 'securities', ctx: { open: acc.id } })}>se papirer og handler</button></div>
        </td>
        <td><span className="chip">{DEPOT_LABEL[depot.type]}</span></td>
        <td className="num"><b><Money precise v={open} /></b></td>
        <td className="num"><b><Money precise v={close} /></b></td>
        <td className="num"><Money precise v={close - open} signed colored /></td>
        <td className="num">{!own && <button className="btn sm ghost" onClick={onToggle}>{expanded ? 'Luk' : 'Detaljer'}</button>}</td>
      </tr>
      {!own && expanded && <tr className="drawer-row"><td colSpan={6}><AccountDetails acc={acc} period={period} /></td></tr>}
    </Fragment>
  );
}

/** Den af posterne, der står først i din rækkefølge. */
const firstInList = (ids: string[]) => useStore.getState().data.accounts.find((a) => ids.includes(a.id))?.id;

/** Hvilke papirer en række i et depot dækker over – når navnet ikke allerede siger det. */
function PaperLines({ acc, date }: { acc: Account; date: string }) {
  const data = useStore((s) => s.data);
  const hs = (data.holdings ?? []).filter((h) => h.accountId === acc.id && qtyAt(h, date));
  if (!hs.length) return null;
  const q = (n: number) => `${n.toLocaleString('da-DK', { maximumFractionDigits: 4 })} stk.`;
  return <div className="small muted">{hs.length === 1 ? q(qtyAt(hs[0], date)) : hs.map((h) => <div key={h.id}>{paperName(data, h)} · {q(qtyAt(h, date))}</div>)}</div>;
}

/** Under navnet på en post uden for grupperingen (fx en overtrukket kontantkonto): vejen til depotet. */
function DepotLink({ acc }: { acc: Account }) {
  const data = useStore((s) => s.data);
  const d = isDepotAccount(data, acc) ? depotOf(data, acc) : acc.kind === 'bank' ? depots(data).find((x) => x.cash?.id === acc.id) : undefined;
  if (!d) return null;
  const isCash = d.cash?.id === acc.id;
  return (
    <div className="small muted" style={{ paddingLeft: 16 }}>
      {isCash ? 'Likvide midler i ' : 'Værdipapirerne i depotet · '}
      <button className="link-btn" onClick={() => useStore.getState().goTo({ view: 'securities', ctx: { open: d.account.id } })}>{isCash ? d.account.name : 'se papirer og handler'}</button>
    </div>
  );
}

function useValuationActions(acc: Account) {
  const update = useStore((s) => s.update);
  return {
    upsert: (date: string, shown: number | undefined) => update((d) => withValuation(d, acc, date, shown)),
    patchValuation: (id: string, fn: (v: Valuation) => Valuation) =>
      update((d) => ({ ...d, valuations: d.valuations.map((v) => (v.id === id ? fn(v) : v)) })),
    patchAccount: (patch: Partial<Account>) =>
      update((d) => {
        const sideFlip = patch.side && patch.side !== acc.side;
        return {
          ...d,
          accounts: d.accounts.map((a) => (a.id === acc.id ? { ...a, ...patch } : a)),
          // Skifter posten side (aktiv ↔ passiv), vendes de gemte værdier også.
          valuations: sideFlip ? d.valuations.map((v) => (v.accountId === acc.id ? { ...v, value: -v.value } : v)) : d.valuations,
        };
      }),
  };
}

function AccountRow({ acc, row, period, depot, expanded, onToggle, onSources, justAdded }: { acc: Account; row: BsRow; period: Period; /** Sat, når rækken står under depotets navn. */ depot?: Depot; expanded: boolean; justAdded?: boolean; onToggle: () => void; onSources: ShowSources }) {
  const openSources = (view: 'primo' | 'period' = 'period') => onSources({ ref: `acc:${acc.id}`, label: depot ? `${depot.account.name} · ${rowName(e.data, depot, row, period.end)}` : acc.name, side: row.side, view });
  const [draggable, setDraggable] = useState(false);
  const [over, setOver] = useState(false);
  const e = useEngine();
  const sign = row.side === 'asset' ? 1 : -1;
  // Værdier tastes med postens naturlige fortegn (gæld som positivt tal).
  const inSign = acc.side === 'asset' ? 1 : -1;
  const primoDate = addDays(period.start, -1);
  const { upsert } = useValuationActions(acc);
  const vals = e.data.valuations.filter((v) => v.accountId === acc.id);
  const vPrimo = vals.find((v) => v.date === primoDate);
  const vUltimo = vals.find((v) => v.date === period.end);
  const manual = kindIn(acc, period) === 'valuation';
  const missing = manual && !vUltimo;
  const tracked = manual && tracksPrices(e.data, acc.id);
  // Ingen værdi pr. periodens slut, men et estimat fra kurser før den: vis det som forslag i feltet.
  const estUltimo = tracked && !vUltimo && valueSource(e.data, acc.id, period.end)?.kind === 'estimate';
  const hasTx = acc.kind === 'bank' && e.data.txs.some((t) => t.accountId === acc.id);
  return (
    <Fragment>
      <tr data-postrow={acc.id} data-focus={`post:${acc.id}`} className={`click ${depot ? 'in-depot' : ''} ${expanded ? 'expanded' : ''} ${over ? 'drop-over' : ''}`}
        onClick={(ev) => { if (!(ev.target as HTMLElement).closest('input,button,select,.drag-handle,.combo-list')) onToggle(); }}
        draggable={draggable}
        onDragStart={(ev) => { dragging = { ids: [acc.id], side: row.side }; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', acc.id); }}
        onDragEnd={() => { dragging = undefined; setDraggable(false); }}
        onDragOver={(ev) => { if (dragging && dragging.side === row.side && !depot && !dragging.ids.includes(acc.id)) { ev.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(ev) => { ev.preventDefault(); setOver(false); if (dragging) moveAccounts(dragging.ids, acc.id); dragging = undefined; }}>
        <td>
          {!depot && <span className="drag-handle" title="Træk for at flytte" aria-hidden onMouseDown={() => setDraggable(true)} onMouseUp={() => setDraggable(false)}>⋮⋮</span>}
          <span className={`caret ${expanded ? 'open' : ''}`} aria-hidden>›</span> {depot ? rowName(e.data, depot, row, period.end) : acc.name} {noteFor(acc, period.id) ? <div style={{ paddingLeft: 16 }}><AccountNote account={acc} /></div> : <AccountNote account={acc} />}{depot ? <div style={{ paddingLeft: 16 }}>{depot.cash?.id === acc.id ? <div className="small muted">Likvide midler</div> : <PaperLines acc={acc} date={period.end} />}</div> : <DepotLink acc={acc} />}</td>
        <td><span className={`chip ${acc.typeId ? '' : 'muted'}`} title={`${KIND_LABEL[acc.kind]}. ${KIND_HINT[acc.kind]}`}>{typeName(e.data.accountTypes, acc)}</span></td>
        {manual ? (
          <>
            <td className="num" style={{ width: 150 }} data-focus={`post:${acc.id}:primo`} data-focus-field="">
              <AmountInput className="sm" value={vPrimo ? vPrimo.value * inSign : undefined} placeholder={kr(row.open * inSign)} onCommit={(v) => upsert(primoDate, v)} ariaLabel={`${acc.name} primo`} />
              {vPrimo && tracked && (vPrimo.auto ? <EstTag /> : <OwnTag />)}
            </td>
            <td className="num" style={{ width: 150 }} data-focus={`post:${acc.id}:ultimo`} data-focus-field="">
              <AmountInput className={`sm ${missing ? 'missing' : ''}`} value={vUltimo ? vUltimo.value * inSign : undefined} placeholder={estUltimo ? `≈ ${kr(row.close * inSign)}` : 'angiv værdi'} onCommit={(v) => upsert(period.end, v)} ariaLabel={`${acc.name} ultimo`} autoFocus={justAdded} />
              {vUltimo && tracked ? (vUltimo.auto ? <EstTag /> : <OwnTag />) : estUltimo && <EstTag />}
            </td>
          </>
        ) : (
          <>
            <td className="num"><SrcAmount v={row.open * sign} onOpen={() => openSources('primo')} /></td>
            <td className="num"><SrcAmount v={row.close * sign} onOpen={() => openSources()} />{acc.kind === 'bank' && !hasTx && <div className="small neg">ingen import</div>}</td>
          </>
        )}
        <td className="num ink2"><SrcAmount v={(row.close - row.open) * sign} signed colored inverted={row.side === 'liability'} onOpen={() => openSources()} />{manual && <ResultParts parts={valuationResultInPeriod(e.data, e.ledger, period, acc.id)} categories={e.data.categories} />}</td>
        <td className="num"><button className="btn sm ghost" onClick={onToggle}>{expanded ? 'Luk' : 'Detaljer'}</button></td>
      </tr>
      {expanded && (
        <tr className="drawer-row"><td colSpan={6}><AccountDetails acc={acc} period={period} focusOpening={justAdded && kindIn(acc, period) === 'tracked'} /></td></tr>
      )}
    </Fragment>
  );
}

function AccountDetails({ acc, period, focusOpening }: { acc: Account; period: Period; focusOpening?: boolean }) {
  const [newAdj, setNewAdj] = useState<string>();
  const e = useEngine();
  const { data } = e;
  const { patchAccount, patchValuation } = useValuationActions(acc);
  const update = useStore((s) => s.update);
  const [aliases, setAliases] = useState(acc.aliases.join(', '));
  const sign = acc.side === 'asset' ? 1 : -1;
  const vals = data.valuations.filter((v) => v.accountId === acc.id).sort((a, b) => (a.date < b.date ? -1 : 1));
  const vUltimo = vals.find((v) => v.date === period.end);
  // Hele periodens ændring: fra værdien pr. primo (ellers den seneste før) – også når der er månedlige estimater imellem.
  const primoVal = vals.find((v) => v.date === addDays(period.start, -1));
  const prev = vUltimo ? primoVal ?? vals.filter((v) => v.date < vUltimo.date && v.date < period.start).pop() ?? vals.filter((v) => v.date < vUltimo.date)[0] : undefined;
  const moved = prev && vUltimo
    ? e.ledger.postings.filter((p) => p.ref === `acc:${acc.id}` && p.txId && p.date > prev.date && p.date <= vUltimo.date).reduce((s, p) => s + p.amount, 0)
    : 0;
  const residual = prev && vUltimo ? vUltimo.value - prev.value - moved : undefined;
  const adjSum = vUltimo?.adjustments.reduce((s, a) => s + a.amount, 0) ?? 0;
  const hasTx = data.txs.some((t) => t.accountId === acc.id && !t.origin);
  const row = e.statement(period).rows.find((r) => r.ref === `acc:${acc.id}`);
  const isZero = !row?.open && !row?.close;
  const note = noteFor(acc, period.id) ?? '';

  // Tast selv / følger overførsler gælder kun det valgte år (bankkonto er for alle år).
  const kind = kindIn(acc, period);
  const setKind = (k: Account['kind']) => update((d) => (k === 'bank' || acc.kind === 'bank' ? switchKind(d, acc.id, k) : switchKindIn(d, acc.id, k, period.id)));
  const otherYears = acc.kind !== 'bank' && acc.kindByPeriod ? data.periods.filter((p) => p.id !== period.id && (!p.accountIds || p.accountIds.includes(acc.id))).map((p) => ({ name: p.name, k: kindIn(acc, p) })).filter((x) => x.k !== kind) : [];
  const setNote = (v: string) =>
    update((d) => ({ ...d, accounts: d.accounts.map((a) => {
      if (a.id !== acc.id) return a;
      const notes = { ...a.notes };
      if (v) notes[period.id] = v; else delete notes[period.id];
      return { ...a, notes };
    }) }));
  // Uden mus kan rækken ikke trækkes – så flyttes den ét trin ad gangen.
  const blocks = balanceBlocks(data, e.statement(period).rows.filter((r) => r.side === (row?.side ?? acc.side) && r.ref.startsWith('acc:')));
  const at = blocks.findIndex((b) => b.depot?.account.id === acc.id || b.rows.some((r) => r.ref === `acc:${acc.id}`));
  const refs = (b: BalanceBlock) => b.rows.map((r) => r.ref.slice(4));
  const above = blocks[at - 1];
  const isDepot = isDepotAccount(data, acc);
  const removeFromPeriod = () =>
    update((d) => ({ ...d, periods: d.periods.map((p) => (p.id === period.id ? { ...p, accountIds: (p.accountIds ?? d.accounts.filter((a) => !a.archived).map((a) => a.id)).filter((id) => id !== acc.id) } : p)) }));

  return (
    <div className="drawer">
      <div className="drawer-grid">
        <section className="drawer-sec">
          <h4>Post</h4>
          <div className="drawer-fields">
            <label className="field">{isDepot ? 'Depotets navn' : 'Navn'}<input value={acc.name} onChange={(ev) => patchAccount({ name: ev.target.value })} /></label>
            <label className="field">Type<TypeSelect value={acc.typeId} onChange={(typeId) => patchAccount({ typeId })} /></label>
          </div>
          <label className="field" title="Navne kontoen har i andre kontis posteringstekster, fx 'Min opsparing'. Bruges til at genkende overførsler.">
            Genkendes i overførselstekster som
            <input value={aliases} placeholder="Komma-separeret, fx Min opsparing" onChange={(ev) => setAliases(ev.target.value)} onBlur={() => patchAccount({ aliases: aliases.split(',').map((x) => x.trim()).filter(Boolean) })} />
          </label>
          {acc.side === 'asset' && isValuationAny(acc) && <PutInDepot acc={acc} />}
        </section>

        <section className="drawer-sec">
          <h4>Saldo</h4>
          <div>{!hasTx ? (
              <div className="seg" role="radiogroup" aria-label="Saldo">
                {(acc.kind === 'bank' ? (['bank', 'tracked', 'valuation'] as const) : (['tracked', 'valuation'] as const)).map((k) => (
                  <button key={k} className={kind === k ? 'on plain' : ''} role="radio" aria-checked={kind === k} title={KIND_HINT[k]} onClick={() => kind !== k && setKind(k)}>{k === 'bank' ? 'Bankkonto' : KIND_LABEL[k]}</button>
                ))}
              </div>
            ) : <span className="chip">{KIND_LABEL.bank}</span>}
            {acc.kind !== 'bank' && <div className="small muted" style={{ marginTop: 4 }}>Gælder kun {period.name}.{otherYears.length ? ` Andre år: ${otherYears.map((x) => `${x.name} ${KIND_LABEL[x.k].toLowerCase()}`).join(', ')}.` : ''}</div>}</div>
          {kind === 'tracked' ? (
            period.start <= addDays(data.settings.bookStart, 1) || !acc.kindByPeriod
              ? <TrackedOpening acc={acc} autoFocus={focusOpening} />
              : <p className="small muted" style={{ margin: '6px 0 0' }}>Saldoen fortsætter fra ultimo året før ({kr(Math.abs(row?.open ?? 0))}) og følger dine overførsler i {period.name}. Værdier, du har tastet for {period.name}, tæller ikke, så længe posten følger overførsler.</p>
          ) : acc.kind === 'bank' ? (
            <>
              <label className="field" data-focus={`post:${acc.id}:opening`} data-focus-field="">Åbningssaldo (kun hvis den ikke kan udledes af filen)
                <AmountInput className="sm" value={acc.openingBalance} placeholder="automatisk" onCommit={(v) => patchAccount({ openingBalance: v })} ariaLabel="Åbningssaldo" />
              </label>
              <div><button className="btn sm" onClick={() => useStore.getState().goTo({ view: 'import', key: `import:cover:${acc.id}` })}>Importér transaktioner →</button></div>
            </>
          ) : (
            <>
              <label className="field" data-focus={`post:${acc.id}:category`} data-focus-field="">Uforklaret ændring bogføres som
                <CategoryCombo className="sm" value={acc.defaultCategoryId} allowClear="Ukategoriseret" onChange={(c) => patchAccount({ defaultCategoryId: c })} />
              </label>
              {!acc.defaultCategoryId && <span className="small neg">Vælg en kategori – ellers står ændringen som ukategoriseret.</span>}
              <span className="small muted">Værdien pr. periodens start og slut skriver du i rækken ovenfor.</span>
              {tracksPrices(data, acc.id) && (
                <span className="small"><span className="est-chip">≈ følger kurser</span> Mellem de værdier, du selv taster, estimeres værdien ud fra din beholdning × kurser – det er vejledende.
                  Taster du en værdi, overskriver den estimatet på datoen.{' '}
                  <button className="link-btn" onClick={() => useStore.getState().goTo({ view: 'securities' })}>Se Værdipapirer</button></span>
              )}
            </>
          )}
        </section>

        {kind === 'valuation' && (
          <section className="drawer-sec full" data-focus={`post:${acc.id}:change`}>
            <h4>Ændringen i {period.name}</h4>
            {vUltimo && prev && residual !== undefined ? (
              <table className="small" style={{ maxWidth: 680 }}>
                <tbody>
                  <tr><td>Værdi {prev.date} → {vUltimo.date}</td><td className="num"><Money v={(vUltimo.value - prev.value) * sign} signed /></td></tr>
                  <tr><td>Heraf dine egne overførsler (indskud/afdrag)</td><td className="num"><Money v={moved * sign} signed /></td></tr>
                  {vUltimo.adjustments.map((a) => (
                    <tr key={a.id}>
                      <td><div className="row" style={{ flexWrap: 'nowrap' }}>Heraf <CategoryCombo className="sm" value={a.categoryId} onChange={(c) => c && patchValuation(vUltimo.id, (x) => ({ ...x, adjustments: x.adjustments.map((y) => (y.id === a.id ? { ...y, categoryId: c } : y)) }))} />
                        <button className="btn sm ghost" onClick={() => patchValuation(vUltimo.id, (x) => ({ ...x, adjustments: x.adjustments.filter((y) => y.id !== a.id) }))} aria-label="Fjern">✕</button></div></td>
                      <td className="num"><AmountInput className="sm" value={a.amount} autoFocus={a.id === newAdj} onCommit={(n) => patchValuation(vUltimo.id, (x) => ({ ...x, adjustments: x.adjustments.map((y) => (y.id === a.id ? { ...y, amount: n ?? 0 } : y)) }))} /></td>
                    </tr>
                  ))}
                  <tr className="sum"><td>Uforklaret → {acc.defaultCategoryId ? data.categories.find((c) => c.id === acc.defaultCategoryId)?.name : 'ukategoriseret'}</td><td className="num"><Money v={residual - adjSum} signed colored /></td></tr>
                </tbody>
              </table>
            ) : (
              <span className="small muted">Angiv både primo og ultimo for at se, hvad ændringen består af.</span>
            )}
            {vUltimo && prev && (
              <div>
                <button className="btn sm ghost" disabled={!data.categories.length} onClick={() => { const adjId = uid('adj'); setNewAdj(adjId); patchValuation(vUltimo.id, (x) => ({ ...x, adjustments: [...x.adjustments, { id: adjId, categoryId: data.categories.find((c) => /skat/i.test(c.name))?.id ?? acc.defaultCategoryId ?? data.categories[0].id, amount: 0 }] })); }}>
                  + Specificér en del (fx skat eller gebyr)
                </button>
              </div>
            )}
          </section>
        )}

        {kind === 'valuation' && <ValueImport acc={acc} />}
        <AccountTransfers acc={acc} period={period} />
        <section className="drawer-sec full">
          <h4>Kommentar for {period.name}</h4>
          <textarea key={`${period.id}:${note}`} rows={2} defaultValue={note} placeholder="Fx rente 4 %, aftale om tilbagebetaling, hvor værdien kommer fra …"
            onBlur={(ev) => setNote(ev.target.value.trim())} aria-label={`Kommentar for ${period.name}`} />
        </section>

        {kind === 'tracked' && (
          <section className="drawer-sec full" data-focus={`post:${acc.id}:settle`}>
            <h4>Afstemning i {period.name}</h4>
            <SettleToggle acc={acc} />
          </section>
        )}
      </div>

      <footer className="drawer-foot">
        {above && <button className="btn sm ghost" onClick={() => moveAccounts(refs(blocks[at]), firstInList(refs(above)))}>↑ Flyt {blocks[at].depot && blocks[at].rows.length > 1 ? 'depotet ' : ''}op</button>}
        {isZero
          ? <button className="btn sm ghost" onClick={removeFromPeriod} title="Posten vises ikke længere i denne periodes balance (og kopieres ikke med til nye perioder herfra). Historikken bevares.">Fjern fra {period.name}</button>
          : <span className="small muted" title="Kun poster, der står i 0 både primo og ultimo, kan fjernes fra perioden">Kan ikke fjernes fra perioden – har en saldo</span>}
        <DeleteAccountButton acc={acc} />
      </footer>
    </div>
  );
}

function AddRow({ side, period, onAdded }: { side: 'asset' | 'liability'; period: Period; onAdded: (id: string) => void }) {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const [active, setActive] = useState(false);
  const [typeId, setTypeId] = useState<string>();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'tracked' | 'valuation'>('valuation');
  // Poster, der findes, men ikke er med i denne periode (fx fjernet tidligere).
  const missing = period.accountIds ? data.accounts.filter((a) => a.side === side && !period.accountIds!.includes(a.id)) : [];
  const add = () => {
    if (!name.trim()) return;
    const id = uid('acc');
    update((d) => withAccountInPeriods({
      ...d,
      accounts: [...d.accounts, { id, name: name.trim(), kind, typeId, side, aliases: kind === 'tracked' ? [] : [name.trim()], defaultCategoryId: kind === 'valuation' ? suggestCategory(d.categories, side) : undefined }],
    }, id, period.id));
    setName('');
    setActive(false);
    onAdded(id);
  };
  const addExisting = (id: string) => {
    update((d) => withAccountInPeriods(d, id, period.id));
    onAdded(id);
  };
  if (!active) {
    return (
      <tr className="add-row"
        onDragOver={(ev) => { if (dragging?.side === side) ev.preventDefault(); }}
        onDrop={(ev) => { ev.preventDefault(); if (dragging?.side === side) moveAccounts(dragging.ids); dragging = undefined; }}>
        <td colSpan={6}>
          <div className="row">
            <button className="btn sm ghost" onClick={() => setActive(true)}>+ Tilføj {side === 'asset' ? 'aktiv' : 'passiv'}</button>
            {missing.length > 0 && (
              <SearchCombo className="sm" options={missing.map((a) => ({ id: a.id, label: a.name }))} value={undefined} onChange={(id) => id && addExisting(id)}
                placeholder="Tilføj eksisterende post…" searchPlaceholder="Søg post…" ariaLabel="Tilføj eksisterende post" emptyText="Ingen post matcher" />
            )}
            {side === 'asset' && <span className="small muted">Bankkonti oprettes, når du <button className="linkish" onClick={() => useStore.getState().goTo({ view: 'import', key: 'import:drop' })}>importerer</button> deres transaktioner.</span>}
          </div>
        </td>
      </tr>
    );
  }
  return (
    <tr className="add-row sel">
      <td colSpan={6}>
        <div className="row" onKeyDown={(ev) => { if (ev.key === 'Enter' && (ev.target as HTMLElement).tagName !== 'BUTTON') add(); if (ev.key === 'Escape') setActive(false); }}>
          <input autoFocus placeholder={side === 'asset' ? 'Navn, fx Aktiedepot' : 'Navn, fx Billån'} value={name} onChange={(ev) => setName(ev.target.value)} aria-label="Navn" />
          <TypeSelect value={typeId} onChange={setTypeId} />
          <KindSelect value={kind} onChange={setKind} />
          <button className="btn sm primary" disabled={!name.trim()} onClick={add}>Tilføj</button>
          <button className="btn sm ghost" onClick={() => setActive(false)}>Annullér</button>
          <InfoBox label="Type og saldo">
            <b>{KIND_LABEL.tracked}:</b> {KIND_HINT.tracked}<br /><b>{KIND_LABEL.valuation}:</b> {KIND_HINT.valuation}<br />
            Typen er valgfri ({NO_TYPE.toLowerCase()} er fint) – opret dine egne med "+ Ny type…".
          </InfoBox>
        </div>
      </td>
    </tr>
  );
}

function Opening() {
  const e = useEngine();
  const update = useStore((s) => s.update);
  const { data } = e;
  const { bookStart } = data.settings;
  const opening = e.ledger.postings.filter((p) => p.date === bookStart && p.ref !== 'opening');
  const firstPeriod = [...data.periods].sort((a, b) => (a.start < b.start ? -1 : 1))[0];
  const txBefore = data.txs.filter((t) => t.date <= bookStart).length;

  return (
    <div className="card">
      <h2>Åbningsbalance & bogføringsstart</h2>
      <InfoBox>
        Bogføringen starter dagen efter <b>bogføringsstart</b>. Bankkontiens åbningssaldo udledes automatisk af saldokolonnen.
        Startsaldoen for poster som "Jonas skylder mig" skriver du under postens Detaljer i balancen ovenfor; penge der var undervejs mellem konti skriver du her.
      </InfoBox>
      {firstPeriod && addDays(bookStart, 1) !== firstPeriod.start && <p className="small neg" style={{ marginBottom: 8 }}>Tip: første periode starter {firstPeriod.start} – bogføringsstart bør typisk være {addDays(firstPeriod.start, -1)}.</p>}
      <div className="row" style={{ marginBottom: 12 }}>
        <label className="field" data-focus="balance:bookstart" data-focus-field="">Bogføringsstart {data.settings.bookStartSet ? '(valgt af dig)' : '(automatisk ud fra dine data)'}
          <input type="date" value={bookStart} onChange={(ev) => ev.target.value && update((d) => ({ ...d, settings: { ...d.settings, bookStart: ev.target.value, bookStartSet: true } }))} />
        </label>
        {data.settings.bookStartSet && (
          <button className="btn sm ghost" title="Lad bogføringsstart følge den første måned med data" onClick={() => update((d) => ({ ...d, settings: { ...d.settings, bookStartSet: false } }))}>Automatisk</button>
        )}
        <label className="field">Penge undervejs pr. {bookStart}
          <AmountInput value={data.settings.openingTransit} onCommit={(v) => update((d) => ({ ...d, settings: { ...d.settings, openingTransit: v ?? 0 } }))} />
        </label>
        {txBefore > 0 && <span className="small muted">{txBefore} importerede transaktioner ligger før bogføringsstart og tæller ikke med (men bruges til at finde åbningssaldo).</span>}
      </div>
        <table>
          <thead><tr><th>Åbningsposter pr. {bookStart}</th><th className="num">Beløb</th></tr></thead>
          <tbody>
            {opening.map((p, i) => {
              const a = p.ref.startsWith('acc:') ? data.accounts.find((x) => `acc:${x.id}` === p.ref) : undefined;
              return <tr key={i}><td>{a?.name ?? (p.ref === 'transit' ? 'Penge undervejs' : e.ledger.cpLabels.get(p.ref) ?? p.ref)}</td><td className="num"><Money v={p.amount} /></td></tr>;
            })}
            <tr className="sum"><td>Egenkapital primo</td><td className="num"><Money v={opening.reduce((s, p) => s + p.amount, 0)} /></td></tr>
          </tbody>
        </table>
    </div>
  );
}

/** Saldo ved bogføringsstart for en post, der ellers følger dine overførsler (fx "Jonas skylder mig"). */
function TrackedOpening({ acc, autoFocus }: { acc: Account; autoFocus?: boolean }) {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const { bookStart } = data.settings;
  const sign = acc.side === 'asset' ? 1 : -1;
  const item = data.openItems.find((o) => o.accountId === acc.id && !o.categoryId);
  const set = (v?: number) =>
    update((d) => {
      const rest = d.openItems.filter((o) => !(o.accountId === acc.id && !o.categoryId));
      if (!v) return { ...d, openItems: rest };
      return { ...d, openItems: [...rest, { id: item?.id ?? uid('oi'), date: bookStart, counterparty: acc.name, accountId: acc.id, amount: sign * v }] };
    });
  return (
    <label className="field" data-focus={`post:${acc.id}:opening`} data-focus-field="">Saldo ved bogføringsstart ({bookStart})
      <AmountInput className="sm" value={item ? item.amount * sign : undefined} placeholder="0" onCommit={set} ariaLabel="Startsaldo" autoFocus={autoFocus} />
    </label>
  );
}

/** Slet posten – med advarsel om præcis, hvad der fjernes. */
function DeleteAccountButton({ acc }: { acc: Account }) {
  const data = useStore((s) => s.data);
  const [asking, setAsking] = useState(false);
  const imp = deleteImpact(data, acc.id);
  if (imp.importedTxs) {
    return <span className="small muted" title="Slet først kontoens transaktioner under Importér">Kan ikke slettes ({imp.importedTxs} importerede transaktioner)</span>;
  }
  if (!asking) return <button className="btn sm ghost danger" onClick={() => setAsking(true)}>Slet post</button>;
  const lines = [
    imp.valuations && `${imp.valuations} indtastede værdier`,
    imp.openItems && 'startsaldoen',
    imp.txs && `${imp.txs} transaktioner bogført til posten (de nulstilles og skal afgøres igen)`,
    imp.rules && `${imp.rules} regler der peger på posten`,
  ].filter(Boolean);
  return (
    <div className="delete-confirm inline-confirm" role="alertdialog">
      <b>Er du helt sikker på, at du vil slette "{acc.name}"?</b>
      {lines.length > 0 && <div className="small ink2">Det fjerner også: {lines.join(', ')}.</div>}
      <div className="small muted">Det kan ikke fortrydes uden backup. Vil du bare skjule den, så fjern den fra perioden (når saldoen er 0).</div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
        <button className="btn sm" autoFocus onClick={() => setAsking(false)}>Annullér</button>
        <button className="btn sm danger-solid" onClick={() => deleteAccount(acc.id)}>Ja, slet {acc.name}</button>
      </div>
    </div>
  );
}

/** I postens detaljer: periodens interne overførsler på posten – parret, direkte, undervejs eller uden modpost – med link til Overførsler. */
/** En værdi beregnet ud fra beholdning × kurs – den tæller, indtil du selv taster værdien. */
const EstTag = () => (
  <div className="est-tag" title="Vejledende: beregnet ud fra din beholdning × kurser (se Værdipapirer). Tast selv værdien fra din depotoversigt i feltet – så er det din værdi, der tæller, og estimatet rettes ind efter den.">
    <span className="est-chip">≈ vejledende · kurser</span> <span className="muted">tast for at overskrive</span>
  </div>
);
/** Under feltet på en post, der følger kurser, men hvor værdien er din egen. */
const OwnTag = () => <div className="est-tag" title="Du har selv tastet denne værdi – den tæller i regnskabet. Kurserne bruges kun til estimater imellem dine værdier."><span className="own-chip">✓ din værdi</span></div>;

/** Værdier over tid fra en fil (fx depotets værdi dag for dag) – én pr. måned lægges ind som værdiansættelser. */
function ValueImport({ acc }: { acc: Account }) {
  const update = useStore((s) => s.update);
  const [file, setFile] = useState<{ name: string; vs: ValueSheet }>();
  const [col, setCol] = useState(0);
  const [monthly, setMonthly] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const read = async (f?: File) => {
    if (!f) return;
    const vs = readValueSheet(decodeBytes(await f.arrayBuffer()));
    if (!vs) { setFile(undefined); setMsg({ ok: false, text: `${f.name}: fandt ikke en kolonne med datoer og en med beløb. Filen skal være CSV – gem den som CSV fra Excel/Numbers, hvis den er et regneark.` }); return; }
    setFile({ name: f.name, vs }); setCol(vs.valueCols[0].index); setMsg(undefined);
  };
  const all = file ? seriesFrom(file.vs, col) : [];
  const pts = monthly ? lastPerMonth(all) : all;
  const apply = () => {
    let res = { added: 0, updated: 0 };
    update((d) => { const r = withValueSeries(d, acc, pts); res = r; return r.data; });
    setMsg({ ok: true, text: `${res.added} nye værdier lagt ind${res.updated ? `, ${res.updated} rettet` : ''}. Dine øvrige værdier er urørte.` });
    setFile(undefined);
  };
  return (
    <section className="drawer-sec full">
      <h4>Værdier fra fil</h4>
      <span className="small muted">Har du en fil med værdien over tid (dato og værdi, fx eksporteret fra din netbank eller dit depot), kan du lægge den ind her. Filen læses kun på din enhed.</span>
      <div className="row">
        <label className="btn sm">📄 Vælg CSV-fil
          <input type="file" accept=".csv,.txt,text/csv,text/plain" hidden onChange={(ev) => { void read(ev.target.files?.[0]); ev.target.value = ''; }} />
        </label>
        {file && <span className="small">{file.name}</span>}
      </div>
      {file && (
        <div className="value-import">
          {file.vs.valueCols.length > 1 && (
            <label className="field">Værdikolonne
              <select value={col} onChange={(ev) => setCol(Number(ev.target.value))}>
                {file.vs.valueCols.map((c) => <option key={c.index} value={c.index}>{c.name}</option>)}
              </select>
            </label>
          )}
          <div className="seg" role="radiogroup" aria-label="Hvor mange værdier">
            <button role="radio" aria-checked={monthly} className={monthly ? 'on plain' : ''} onClick={() => setMonthly(true)}>Sidste pr. måned</button>
            <button role="radio" aria-checked={!monthly} className={!monthly ? 'on plain' : ''} onClick={() => setMonthly(false)}>Alle datoer</button>
          </div>
          {pts.length ? (
            <>
              <span className="small">{all.length} værdier fra {dateShort(all[0].date)} til {dateShort(all[all.length - 1].date)}{monthly && pts.length !== all.length ? ` → ${pts.length} månedsværdier` : ''}. Seneste: <b>{kr(pts[pts.length - 1].value)}</b> ({dateShort(pts[pts.length - 1].date)}).</span>
              {!monthly && pts.length > 60 && <span className="small muted">Mange værdier gør listen lang – til nettoformuen pr. måned er én pr. måned nok.</span>}
              <div><button className="btn sm primary" onClick={apply}>Læg {pts.length} værdier ind på {acc.name}</button> <button className="btn sm ghost" onClick={() => setFile(undefined)}>Annullér</button></div>
            </>
          ) : <span className="small neg">Kolonnen har ingen værdier med dato.</span>}
        </div>
      )}
      {msg && <span className={`small ${msg.ok ? 'pos' : 'neg'}`}>{msg.text}</span>}
    </section>
  );
}

function AccountTransfers({ acc, period }: { acc: Account; period: Period }) {
  const e = useEngine();
  const ref = `acc:${acc.id}`;
  const ids = new Set(e.ledger.postings.filter((p) => p.ref === ref && p.txId && p.date >= period.start && p.date <= period.end).map((p) => p.txId!));
  const counts: Record<TransferKind, number> = { pair: 0, transit: 0, direct: 0, missing: 0 };
  for (const id of ids) {
    const t = e.txById.get(id);
    const info = t && transferInfo(e.data, e.resolved, e.txById, t, period);
    if (info) counts[info.kind]++;
  }
  const total = counts.pair + counts.transit + counts.direct + counts.missing;
  const [all, setAll] = useState(false);
  // Kommer man for at se en bestemt bevægelse, der ligger efter de første 6: vis dem alle.
  useFocusIntent('balance', (f) => {
    const pre = `post:${acc.id}:move:`;
    if (f.key?.startsWith(pre) && !moves.slice(0, 6).some((t) => f.key === pre + t.id)) setAll(true);
  });
  // Poster, der ikke er importerede bankkonti (fx en person eller et lån): vis bevægelserne – de hører sammen via posten.
  const imported = acc.kind === 'bank' && e.data.txs.some((t) => t.accountId === acc.id);
  // Afstemte poster viser bevægelserne i afstemningen nedenfor.
  const moves = imported || (kindIn(acc, period) === 'tracked' && isSettled(period, acc)) ? [] : postMovements(e.data, e.resolved, acc.id, period);
  if (!total && !moves.length) return null;
  const KINDS: TransferKind[] = ['pair', 'direct', 'transit', 'missing'];
  const sign = acc.side === 'asset' ? 1 : -1;
  const accName = (id: string) => e.data.accounts.find((a) => a.id === id)?.name ?? '';
  const shown = all ? moves : moves.slice(0, 6);
  const { showTx, showTransfers } = useStore.getState();
  return (
    <section className="drawer-sec full">
      <h4>{moves.length ? `Bevægelser på posten i ${period.name}` : `Interne overførsler i ${period.name}`}</h4>
      {moves.length > 0 && (
        <table className="small post-moves">
          <tbody>
            {shown.map((t) => {
              // Postens side af bevægelsen: penge ud fra banken = posten stiger (fx Jonas skylder mere).
              const v = -(e.resolved.get(t.id)!.lines.filter((l) => l.type === 'internal' && l.targetAccountId === acc.id).reduce((s, l) => s + l.amount, 0));
              return (
                <tr key={t.id} data-focus={`post:${acc.id}:move:${t.id}`}>
                  <td className="muted" style={{ whiteSpace: 'nowrap' }}>{dateShort(t.date)}</td>
                  <td className="muted">{accName(t.accountId)}</td>
                  <td className="ellipsis" style={{ maxWidth: 320 }}><button className="linkish" title="Åbn i Kategorisér" onClick={() => showTx(t.id)}>{t.text}</button>{t.memo && <span className="muted"> · ✎ {t.memo}</span>}</td>
                  <td className="num"><Money v={v * sign} decimals signed colored inverted={acc.side === 'liability'} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="row small" style={{ gap: 8, marginTop: moves.length ? 6 : 0 }}>
        {moves.length > 6 && <button className="btn sm ghost" onClick={() => setAll(!all)}>{all ? 'Vis færre' : `Vis alle ${moves.length}`}</button>}
        {KINDS.filter((k) => counts[k]).map((k) => (
          <span key={k} className={`chip ${k === 'pair' ? 'user' : k === 'missing' ? 'review' : ''}`} title={TIP[k]}>{k === 'pair' ? '⇄ ' : ''}{counts[k]} {TRANSFER_LABEL[k].toLowerCase()}</span>
        ))}
        <span className="spacer" />
        {total > 0 && <button className="btn sm" onClick={() => showTransfers({ accountId: acc.id, status: counts.missing ? 'missing' : 'all' })}>Se og ret i Overførsler →</button>}
      </div>
    </section>
  );
}
const TIP: Record<TransferKind, string> = {
  pair: 'Mellem to bankkonti, du importerer – begge sider er fundet og sat sammen',
  direct: 'Til/fra en post, du ikke importerer (depot, lån, en person) – kun én side, intet at parre',
  transit: 'Modposten ligger i en anden periode – pengene er undervejs',
  missing: 'Den anden side af overførslen er ikke fundet',
};
