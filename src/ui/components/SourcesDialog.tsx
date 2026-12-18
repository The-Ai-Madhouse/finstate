import { ModalLayer } from './common';
import { TRANSFER_LABEL, transferInfo, type TransferInfo } from '../../domain/transfers';
import { useEffect, useState } from 'react';
import { moveKey, openMoves } from '../../domain/openMoves';
import { addDays } from '../../domain/util';
import { dateShort, kr } from '../../domain/format';
import { balanceSources, isTransitRef, plSources, transitAccountId } from '../../domain/ledger';
import type { Period } from '../../domain/types';
import { setManual, useEngine } from '../../store/actions';
import { useStore } from '../../store/store';
import { AccountSelect, Money, categoryLabel } from './common';

/**
 * "Hvor kommer beløbet fra?" – transaktioner, værdiændringer på aktiver/passiver og manuelle poster,
 * der tilsammen giver tallet i regnskabet.
 */
export function SourcesDialog({ title, refs, kind, period, onClose }: {
  title: string;
  refs: Set<string>;
  kind: 'income' | 'expense';
  period: Period;
  onClose: () => void;
}) {
  const e = useEngine();
  const { data } = e;
  const { showTx, showPost } = useStore.getState();
  const src = plSources(data, e.ledger, period, refs);
  // Vis beløb som i regnskabet: indtægter positive, udgifter positive (refusion negativ).
  const show = (v: number) => (kind === 'income' ? v : -v);
  const acc = (id?: string) => data.accounts.find((a) => a.id === id);
  const catName = (ref: string) => (ref.startsWith('cat:') ? categoryLabel(data.categories, ref.slice(4)) : kind === 'income' ? 'Ukategoriseret' : 'Ukategoriseret');
  const multiCat = new Set([...src.tx, ...src.other].map((p) => p.ref)).size > 1;

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <ModalLayer>
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal card" role="dialog" aria-label={title} onMouseDown={(ev) => ev.stopPropagation()}>
        <div className="card-head">
          <h2 className="keep-case">Hvor kommer {title} fra?</h2>
          <button className="btn sm ghost" onClick={onClose} aria-label="Luk">✕</button>
        </div>
        <p className="small ink2" style={{ marginBottom: 12 }}>{period.name} · {dateShort(period.start)} – {dateShort(period.end)}</p>

        {src.valuations.length > 0 && (
          <section className="modal-section">
            <div className="section-label">Værdiændring på aktiver/passiver</div>
            <p className="small muted" style={{ marginBottom: 6 }}>
              Ikke en transaktion: det er det, posten har ændret sig <i>ud over</i> dine egne indskud/afdrag.
            </p>
            <table>
              <thead><tr><th>Post</th><th>Fra → til</th><th className="num">Værdi</th><th className="num">Dine overførsler</th><th className="num">= Beløb</th><th /></tr></thead>
              <tbody>
                {src.valuations.map((v) => {
                  const a = acc(v.accountId);
                  const sign = a?.side === 'liability' ? -1 : 1;
                  return (
                    <tr key={v.valuationId}>
                      <td>{a?.name}</td>
                      <td className="small">{v.from ? `${dateShort(v.from)} → ${dateShort(v.to)}` : dateShort(v.to)}</td>
                      <td className="num small">{kr(sign * v.valueFrom)} → {kr(sign * v.valueTo)}<div className="muted">{(v.valueTo - v.valueFrom) * sign >= 0 ? '+' : '−'}{kr(Math.abs(v.valueTo - v.valueFrom))}</div></td>
                      <td className="num small">{v.transfers ? `${v.transfers * sign > 0 ? '−' : '+'}${kr(Math.abs(v.transfers))}` : '0 kr'}</td>
                      <td className="num"><b><Money v={show(v.amount)} /></b></td>
                      <td className="num"><button className="btn sm ghost" onClick={() => { onClose(); showPost(v.accountId, 'change'); }}>Se i balancen →</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}

        {src.tx.length > 0 && (
          <section className="modal-section">
            <div className="section-label">Transaktioner ({src.tx.length})</div>
            <div className="modal-scroll">
              <table>
                <thead><tr><th>Dato</th><th>Konto</th><th>Tekst</th>{multiCat && <th>Kategori</th>}<th className="num">Beløb</th><th /></tr></thead>
                <tbody>
                  {[...src.tx].sort((a, b) => (a.date < b.date ? -1 : 1)).map((p, i) => {
                    const t = e.txById.get(p.txId!)!;
                    const partial = t && Math.abs(t.amount) !== Math.abs(p.amount);
                    return (
                      <tr key={p.txId! + i}>
                        <td className="small">{dateShort(p.date)}</td>
                        <td className="small muted">{acc(t?.accountId)?.name}</td>
                        <td className="ellipsis" style={{ maxWidth: 320 }} title={t?.text}>{t?.text}{partial && <span className="small muted"> (del af {kr(t.amount)})</span>}</td>
                        {multiCat && <td className="small muted">{catName(p.ref)}</td>}
                        <td className="num"><Money v={show(p.amount)} decimals /></td>
                        <td className="num"><button className="btn sm ghost" onClick={() => { onClose(); showTx(p.txId!); }}>Vis →</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {src.other.length > 0 && (
          <section className="modal-section">
            <div className="section-label">Manuelle poster</div>
            <table>
              <tbody>
                {src.other.map((p, i) => {
                  const o = data.openItems.find((x) => x.id === p.openItemId);
                  return (
                    <tr key={i}>
                      <td className="small">{dateShort(p.date)}</td>
                      <td>{o ? `${o.note ?? 'Afskrivning'} – ${acc(o.accountId)?.name ?? o.counterparty}` : 'Manuel post'}</td>
                      <td className="num"><Money v={show(p.amount)} decimals /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}

        {!src.tx.length && !src.valuations.length && !src.other.length && <p className="muted">Ingen bevægelser i perioden.</p>}

        <div className="row" style={{ marginTop: 12, borderTop: '1.5px solid var(--ink)', paddingTop: 10 }}>
          <b>I alt</b>
          <span className="spacer" />
          <b><Money v={show(src.total)} decimals /></b>
        </div>
      </div>
    </div>
    </ModalLayer>
  );
}

/**
 * "Hvad består posten af?" – primo, alle bevægelser i perioden og ultimo for en balancepost.
 */
export function BalanceSourcesDialog({ refKey, label, side, period, view = 'period', onClose }: {
  refKey: string;
  label: string;
  side: 'asset' | 'liability';
  period: Period;
  /** primo: hvordan saldoen ved periodens start er bygget op (fra bogføringsstart). period: primo + bevægelser = ultimo. */
  view?: 'primo' | 'period';
  onClose: () => void;
}) {
  const e = useEngine();
  const { data } = e;
  const { showTx } = useStore.getState();
  const { bookStart } = data.settings;
  const primoDate = addDays(period.start, -1);
  // Primo: alle posteringer til og med dagen før perioden – åbningen ved bogføringsstart + bevægelserne siden.
  const src = view === 'primo'
    ? (() => {
        const moves = e.ledger.postings.filter((p) => p.ref === refKey && p.date <= primoDate);
        const total = moves.reduce((s, p) => s + p.amount, 0);
        return { primo: 0, moves, ultimo: total };
      })()
    : balanceSources(e.ledger, refKey, period);
  const sign = side === 'asset' ? 1 : -1;
  const ownAccountId = refKey.startsWith('acc:') ? refKey.slice(4) : undefined;
  // "Det, der er tilbage": bevægelser, der ikke er parret/går op (afstemte poster) – eller overførsler uden modpost (bankkonti).
  const om = view === 'period' ? openMoves(data, e.ledger, e.resolved, e.txById, refKey, period) : undefined;
  const [onlyOpen, setOnlyOpen] = useState(false);
  const isOpen = (p: { txId?: string; openItemId?: string }) => { const k = moveKey(p); return !!k && !!om?.keys.has(k); };
  const openCount = om ? new Set(src.moves.filter(isOpen).map(moveKey)).size + (om.primo ? 1 : 0) : 0;
  const filtering = !!om && onlyOpen;
  const shownMoves = filtering ? src.moves.filter(isOpen) : src.moves;
  const openLabel = om?.mode === 'transfers' ? 'Mangler modpost' : 'Går ikke op';
  const acc = (id?: string) => data.accounts.find((a) => a.id === id);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const describe = (p: (typeof src.moves)[number]) => {
    if (p.txId) {
      const t = e.txById.get(p.txId);
      const from = t && t.accountId !== ownAccountId ? acc(t.accountId)?.name : undefined;
      const xfer = t ? transferInfo(data, e.resolved, e.txById, t, period) : undefined;
      return { text: t?.text ?? 'Transaktion', where: from ? `${p.amount * sign > 0 ? 'fra' : 'til'} ${from}` : '', txId: p.txId, note: t?.memo, xfer };
    }
    if (p.openItemId) {
      const o = data.openItems.find((x) => x.id === p.openItemId);
      return { text: o?.categoryId ? `Afskrivning (${categoryLabel(data.categories, o.categoryId)})` : 'Startsaldo', where: o?.note ?? '' };
    }
    if (p.valuationId) {
      const v = data.valuations.find((x) => x.id === p.valuationId);
      if (p.date === bookStart) return { text: `Værdi pr. ${dateShort(v?.date ?? bookStart)} (dit tal)${v && v.date !== bookStart ? ' minus overførsler indtil da' : ''}`, where: 'åbning' };
      return { text: 'Værdiændring ud over dine overførsler (afkast/renter)', where: '' };
    }
    if (p.date === bookStart && isTransitRef(refKey)) return { text: 'Penge undervejs ved bogføringsstart – tastet af dig under Åbningsbalance', where: 'åbning' };
    if (p.date === bookStart) return { text: 'Åbningssaldo (fra bankens saldo)', where: 'åbning' };
    return { text: 'Åbningssaldo', where: '' };
  };

  return (
    <ModalLayer>
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal card" role="dialog" aria-label={label} onMouseDown={(ev) => ev.stopPropagation()}>
        <div className="card-head">
          <h2 className="keep-case">{view === 'primo' ? `Hvor kommer primo for ${label} fra?` : `Hvad består ${label} af?`}</h2>
          <button className="btn sm ghost" onClick={onClose} aria-label="Luk">✕</button>
        </div>
        <p className="small ink2" style={{ marginBottom: 12 }}>
          {view === 'primo'
            ? <>Saldoen pr. {dateShort(primoDate)}: åbningen ved bogføringsstart ({dateShort(bookStart)}) plus alt, der er sket siden, frem til {period.name} starter.</>
            : <>{period.name} · {dateShort(period.start)} – {dateShort(period.end)}</>}
        </p>

        {isTransitRef(refKey) && <TransitGuide refKey={refKey} period={period} onClose={onClose} />}

        {om && (
          <div className="row" style={{ marginBottom: 10, gap: 10 }}>
            <div className="seg" role="radiogroup" aria-label="Vis">
              <button role="radio" aria-checked={!onlyOpen} className={!onlyOpen ? 'on plain' : ''} onClick={() => setOnlyOpen(false)}>Alle</button>
              <button role="radio" aria-checked={onlyOpen} className={onlyOpen ? 'on plain' : ''} onClick={() => setOnlyOpen(true)}>{openLabel} ({openCount})</button>
            </div>
            <span className="small ink2">{om.mode === 'transfers'
              ? 'Interne overførsler, hvor den anden side ikke er fundet.'
              : 'Det, der ikke er parret – eller er parret, men ikke går op. Det, der går op, er sorteret fra.'}</span>
          </div>
        )}

        {view === 'period' && !filtering && (
          <div className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--line-strong)' }}>
            <b>Primo</b><span className="muted small">pr. {dateShort(primoDate)}</span><span className="spacer" /><b><Money precise v={sign * src.primo} /></b>
          </div>
        )}
        {filtering && om?.primo !== undefined && (
          <div className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--line-strong)' }}>
            <b>Primo – ikke afklaret</b><span className="muted small">fra før perioden</span><span className="spacer" /><b><Money precise v={sign * om.primo} /></b>
          </div>
        )}

        <section className="modal-section" style={{ marginTop: 10 }}>
          <div className="section-label">{view === 'primo' ? `Posteringer til og med ${dateShort(primoDate)}` : filtering ? `${openLabel} i perioden` : 'Bevægelser i perioden'} ({shownMoves.length})</div>
          {!shownMoves.length ? <p className="muted small">{view === 'primo' ? 'Ingen posteringer før perioden – primo er 0.' : filtering ? (om!.primo !== undefined ? 'Ingen af periodens bevægelser – kun primo er ikke afklaret.' : `Alt går op ✓ – ${om!.mode === 'transfers' ? 'alle overførsler har en modpost' : 'intet er tilbage'}.`) : 'Ingen bevægelser i perioden.'}</p> : (
            <div className="modal-scroll">
              <table>
                <thead><tr><th>Dato</th><th>Tekst</th><th>Fra/til</th><th>Overførsel</th><th className="num">Beløb</th><th /></tr></thead>
                <tbody>
                  {[...shownMoves].sort((a, b) => (a.date < b.date ? -1 : 1)).map((p, i) => {
                    const d = describe(p);
                    return (
                      <tr key={i}>
                        <td className="small">{dateShort(p.date)}</td>
                        <td className="ellipsis" style={{ maxWidth: 340 }} title={d.text}>{d.text}{d.note && <div className="small muted ellipsis">✎ {d.note}</div>}</td>
                        <td className="small muted">{d.where}</td>
                        <td className="small">{'xfer' in d && d.xfer && <XferChip info={d.xfer} />}
                          {om?.mode === 'settle' && moveKey(p) && (om.carried.has(moveKey(p)!) ? <span className="chip" title="Tages med til næste periode">tages med</span> : isOpen(p) ? <span className="chip review" title="Ikke parret – eller i en gruppe, der ikke går op">går ikke op</span> : null)}</td>
                        <td className="num"><Money precise signed colored v={sign * p.amount} /></td>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>
                          {'xfer' in d && d.xfer && <button className="btn sm ghost" title="Se overførslen på Overførsler-siden – par, ophæv eller ret" onClick={() => { onClose(); useStore.getState().showTransfers({ txId: d.txId }); }}>Overførsler →</button>}
                          {d.txId && <button className="btn sm ghost" title="Åbn i Kategorisér" onClick={() => { onClose(); showTx(d.txId!); }}>Vis →</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {view === 'period' && ownAccountId && src.moves.some((p) => { const d = describe(p); return 'xfer' in d && !!d.xfer; }) && (
          <div className="row small" style={{ marginTop: 8 }}>
            <span className="ink2">Interne overførsler på {label} kan parres, ophæves og rettes samlet på Overførsler-siden.</span>
            <span className="spacer" />
            <button className="btn sm" onClick={() => { onClose(); useStore.getState().showTransfers({ accountId: ownAccountId, status: 'all' }); }}>Alle overførsler for {label} →</button>
          </div>
        )}

        {filtering && om ? (
          <div className="row" style={{ marginTop: 12, borderTop: '1.5px solid var(--ink)', paddingTop: 10, gap: 8 }}>
            <b>Tilbage i alt</b>
            <span className="muted small">{om.mode === 'transfers' ? 'overførsler uden modpost' : `af ultimo ${kr(Math.abs(src.ultimo))} – resten går op`}</span>
            <span className="spacer" />
            {ownAccountId && <button className="btn sm ghost" onClick={() => { onClose(); useStore.getState().showTransfers(om.mode === 'transfers' ? { accountId: ownAccountId, status: 'missing' } : { settle: true, postId: ownAccountId }); }}>
              {om.mode === 'transfers' ? 'Find modposterne →' : 'Afstem posten →'}</button>}
            <b><Money precise v={sign * om.remaining} /></b>
          </div>
        ) : (
        <div className="row" style={{ marginTop: 12, borderTop: '1.5px solid var(--ink)', paddingTop: 10 }}>
          <b>{view === 'primo' ? 'Primo' : 'Ultimo'}</b>
          <span className="muted small">{view === 'primo' ? `pr. ${dateShort(primoDate)}` : `pr. ${dateShort(period.end)} = primo ${sign * (src.ultimo - src.primo) >= 0 ? '+' : '−'} ${kr(Math.abs(src.ultimo - src.primo))}`}</span>
          <span className="spacer" />
          <b><Money precise v={sign * src.ultimo} /></b>
        </div>
        )}
      </div>
    </div>
    </ModalLayer>
  );
}

/** Status for en intern overførsel – samme farver og ord som på Overførsler-siden. */
export function XferChip({ info }: { info: TransferInfo }) {
  const cls = info.kind === 'pair' ? 'user' : info.kind === 'missing' ? 'review' : '';
  const tip = info.kind === 'pair' ? `Parret med ${dateShort(info.partner!.date)} "${info.partner!.text}"`
    : info.kind === 'transit' ? `Modposten (${dateShort(info.partner!.date)}) ligger i en anden periode – pengene er undervejs`
    : info.kind === 'direct' ? `Bogført direkte på ${info.target?.name ?? 'posten'} – kun én side, intet at parre`
    : 'Den anden side af overførslen er ikke fundet';
  if (info.transitRef) return <span className="chip" title="Bogført mod penge undervejs fra forrige periode">Fra undervejs</span>;
  return <span className={`chip ${cls}`} title={tip}>{info.kind === 'pair' ? '⇄ ' : ''}{TRANSFER_LABEL[info.kind]}</span>;
}

/**
 * Penge undervejs: hvad er det, hvor kommer beløbet fra – og hvordan løser man det? Med rettelser direkte her.
 * "Ukendt modtager" = en intern overførsel, hvor der ikke er valgt, hvilken af dine konti pengene gik til
 * (eller et beløb tastet ved bogføringsstart). "Undervejs til X" = pengene er sendt, men ikke fundet på X endnu.
 */
function TransitGuide({ refKey, period, onClose }: { refKey: string; period: Period; onClose: () => void }) {
  const e = useEngine();
  const { data } = e;
  const update = useStore((st) => st.update);
  const { bookStart } = data.settings;
  const receiver = transitAccountId(refKey);
  const receiverName = receiver ? data.accounts.find((a) => a.id === receiver)?.name ?? 'en slettet konto' : undefined;
  const upTo = e.ledger.postings.filter((p) => p.ref === refKey && p.date <= period.end);
  const total = upTo.reduce((sum, p) => sum + p.amount, 0);
  const opening = refKey === 'transit' ? data.settings.openingTransit : 0;
  const byTx = new Map<string, number>();
  for (const p of upTo) if (p.txId) byTx.set(p.txId, (byTx.get(p.txId) ?? 0) + p.amount);
  const rows = [...byTx].filter(([, v]) => v).map(([id, v]) => ({ tx: e.txById.get(id)!, v })).filter((x) => x.tx)
    .sort((a, b) => (a.tx.date < b.tx.date ? 1 : -1));
  // Kun transaktioner med én linje (intern uden modtager) kan rettes her – opdelte åbnes i Kategorisér.
  const fixable = (id: string) => {
    const r = e.resolved.get(id);
    return !!r && r.lines.length === 1 && r.lines[0].type === 'internal' && !r.lines[0].targetAccountId && !r.lines[0].transitRef;
  };
  if (!total && !rows.length && !opening) return null;
  return (
    <div className="transit-guide">
      <div className="transit-guide-head">
        <b>{receiver ? `Penge sendt til ${receiverName}, som ikke er fundet dér` : 'Penge undervejs uden kendt modtager'}</b>
        <span className="small">I alt <b><Money precise v={total} /></b> pr. {dateShort(period.end)}</span>
      </div>
      {receiver ? (
        <p className="small">
          Pengene er gået fra en af dine konti til <b>{receiverName}</b>, men indsætningen på {receiverName} er ikke fundet. Det er helt normalt ved årsskiftet
          (overførslen lander først i det nye år). Ellers: mangler der data på {receiverName} (se <b>Importér</b>), eller er indsætningen bogført som noget andet?
        </p>
      ) : (
        <p className="small">
          Beløbet stammer fra <b>interne overførsler, hvor der ikke er valgt, hvilken af dine konti pengene gik til</b>{opening ? <> – og et beløb, der er tastet ved bogføringsstart</> : ''}.
          Løs det ved at vælge modtagerkontoen herunder. Gik pengene til en anden person eller et firma, er det ikke en intern overførsel: åbn transaktionen og vælg en udgift (eller et udlæg).
          Er det din egen konto, som ikke er i Finstate endnu (fx en opsparing), så tilføj den under <b>Aktiver &amp; passiver</b> først.
        </p>
      )}
      <ol className="transit-steps small">
        {opening !== 0 && (
          <li>
            <span className="grow"><b>Startbeløb {kr(opening)}</b> tastet som "penge undervejs" pr. {dateShort(bookStart)} (Åbningsbalance). Var der ikke penge på vej mellem dine konti ved start, skal det være 0.</span>
            <button className="btn sm" onClick={() => update((d) => ({ ...d, settings: { ...d.settings, openingTransit: 0 } }))}>Sæt til 0</button>
            <button className="btn sm ghost" onClick={() => { onClose(); useStore.getState().goTo({ view: 'balance', key: 'balance:bookstart' }); }}>Åbningsbalance →</button>
          </li>
        )}
        {rows.slice(0, 25).map(({ tx, v }) => (
          <li key={tx.id}>
            <span className="small muted transit-date">{dateShort(tx.date)}</span>
            <span className="grow ellipsis" title={tx.text}>{tx.text}<span className="muted"> · {data.accounts.find((a) => a.id === tx.accountId)?.name}</span></span>
            <b className="num"><Money precise v={v} /></b>
            {!receiver && fixable(tx.id) && (
              <span className="transit-fix" title="Vælg den af dine konti, pengene gik til">
                <AccountSelect className="sm" filter={(a) => a.id !== tx.accountId && !a.archived} placeholder="— gik til konto —"
                  onChange={(id) => id && setManual([tx.id], { type: 'internal', targetAccountId: id })} />
              </span>
            )}
            <button className="btn sm ghost" title="Åbn i Kategorisér – fx hvis det ikke er en intern overførsel" onClick={() => { onClose(); useStore.getState().showTx(tx.id); }}>Vis →</button>
          </li>
        ))}
        {rows.length > 25 && <li className="muted">… og {rows.length - 25} til</li>}
      </ol>
      {receiver && (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn sm" onClick={() => { onClose(); useStore.getState().showTransfers({ status: 'transit' }); }}>Se overførslerne, der er undervejs →</button>
          <button className="btn sm ghost" onClick={() => { onClose(); useStore.getState().goTo({ view: 'import', key: `import:cover:${receiver}` }); }}>Mangler data på {receiverName}? →</button>
        </div>
      )}
    </div>
  );
}
