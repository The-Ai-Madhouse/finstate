import { ModalLayer } from './common';
import { useEffect, useRef, useState } from 'react';
import type { Attachment } from '../../domain/types';
import { clsOfLine, type Resolved } from '../../domain/classify';
import { kr } from '../../domain/format';
import type { Category, Classification, Split, Tx } from '../../domain/types';
import { saveSplitRule, setManual, setSplits } from '../../store/actions';
import { kr2f } from '../../domain/format';
import { mergePayslipParts, payslipIssues, payslipParts, type Payslip } from '../../domain/payslip';
import { readPayslip, renderPdf } from '../payslipPdf';
import { attachToTx, attachmentBlob, removeAttachment } from '../../store/attachments';
import { viewAttachment } from './AttachmentViewer';
import { useStore } from '../../store/store';
import { AmountInput, ClassEditor, Money, isComplete } from './common';

/** En del: beløb uden fortegn + retning (penge ind = +1, ud = −1). Indtægt er altid ind, udgift altid ud. */
export interface Part { cls: Classification; amt: number; dir: 1 | -1; /** Fx "A-skat" – når delen kommer fra en lønseddel. */ label?: string }
const clsOf = (l: Split): Classification => clsOfLine(l);
export type PartKind = 'income' | 'expense' | 'internal';
const kindOf = (c: Classification): PartKind => (c.type === 'income' ? 'income' : c.type === 'expense' ? 'expense' : 'internal');
/** Retningen for en del ud fra typen: indtægt ind, udgift ud – en intern del følger transaktionen, medmindre den er vendt. */
const dirFor = (c: Classification, sign: 1 | -1): 1 | -1 => (c.type === 'income' ? 1 : c.type === 'expense' ? -1 : sign);

/** Skift en dels type – kategorien bevares, hvis den passer til den nye type (eller går begge veje). */
export function withKind(p: Part, k: PartKind, sign: 1 | -1, categories: Category[]): Part {
  if (kindOf(p.cls) === k) return p;
  const cat = categories.find((c) => c.id === p.cls.categoryId);
  if (k === 'internal') return { ...p, cls: { type: 'internal', targetAccountId: p.cls.targetAccountId }, dir: p.cls.type === 'internal' ? p.dir : sign };
  return { ...p, cls: { type: k, categoryId: cat && (cat.kind === k || cat.kind === 'both') ? cat.id : undefined }, dir: k === 'income' ? 1 : -1 };
}
/** Ny klassifikation på en del (fra kategorivalget) – indtægt er altid ind, udgift altid ud. */
export const withCls = (p: Part, c: Classification): Part => ({ ...p, cls: c, dir: c.type === 'income' ? 1 : c.type === 'expense' ? -1 : p.dir });
export const flipDir = (p: Part): Part => ({ ...p, dir: (p.dir * -1) as 1 | -1 });

/**
 * Typevalget for en del: Indtægt, Udgift eller Intern – uanset om transaktionen er en ind- eller udbetaling.
 * Fx en løn, hvor en del er betalt skat (en udgift), eller et køb, hvor en del er en refusion.
 */
export function PartTypeSeg({ part, onPick, onFlip }: { part: Part; onPick: (k: PartKind) => void; onFlip: () => void }) {
  const cur = kindOf(part.cls);
  const opts: { k: PartKind; label: string; tip: string }[] = [
    { k: 'income', label: 'Indtægt', tip: 'Penge ind – fx lønnen før skat' },
    { k: 'expense', label: 'Udgift', tip: 'Penge ud – fx skat, der er trukket af lønnen' },
    { k: 'internal', label: 'Intern', tip: 'Penge til eller fra en post på din balance – hverken indtægt eller udgift' },
  ];
  return (
    <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
      <span className="seg" role="radiogroup" aria-label="Type for delen">
        {opts.map((o) => (
          <button key={o.k} data-t={o.k} className={cur === o.k ? 'on' : ''} role="radio" aria-checked={cur === o.k} title={o.tip} onClick={() => onPick(o.k)}>{o.label}</button>
        ))}
      </span>
      {cur === 'internal' && (
        <button className="btn sm ghost split-dir" onClick={onFlip} title="Skift retning: til posten (ud) eller fra posten (ind)">
          {part.dir < 0 ? 'ud ↑' : 'ind ↓'}
        </button>
      )}
    </span>
  );
}

/**
 * Opdel én transaktion i flere dele – fx en udbetaling, der både er indtægt og en
 * intern overførsel til en anden post. Første linje er altid "resten" og regnes automatisk.
 */
export interface SplitPreset { rest: Classification; parts: { cls: Classification; amt: number; dir?: 1 | -1 }[]; note?: string }

export function SplitDialog({ tx, resolved, onClose, onSaved, preset, initialSlip }: {
  tx: Tx; resolved: Resolved; onClose: () => void; onSaved?: () => void; preset?: SplitPreset;
  /** En lønseddel, der allerede er læst (fx fra siden Lønsedler) – udfylder opdelingen med det samme. */
  initialSlip?: { p: Payslip; file: File };
}) {
  const sign: 1 | -1 = tx.amount < 0 ? -1 : 1;
  const total = Math.abs(tx.amount);
  const initial = resolved.lines;
  const blank = (): Part => ({ cls: { type: sign > 0 ? 'income' : 'expense' }, amt: 0, dir: sign });
  // Et forslag (fx "Opdel kurtage") udfylder delene på forhånd – alt kan rettes.
  const [rest, setRest] = useState<Classification>(() => preset?.rest ?? clsOf(initial[0]));
  const [parts, setParts] = useState<Part[]>(() => preset?.parts.map((p) => ({ cls: p.cls, amt: p.amt, dir: p.dir ?? dirFor(p.cls, sign) })) ??
    (initial.length > 1 ? initial.slice(1).map((l) => ({ cls: clsOf(l), amt: Math.abs(l.amount), dir: (l.amount < 0 ? -1 : 1) as 1 | -1 })) : [blank()]),
  );
  const [remember, setRemember] = useState(false);
  const accounts = useStore((s) => s.data.accounts);
  // Lønseddel (PDF): aflæses lokalt og udfylder delene. gen: tegn delene på ny, når de er udfyldt udefra.
  const [slip, setSlip] = useState<{ p?: Payslip; error?: string; busy?: boolean; name?: string; file?: File }>();
  const [gen, setGen] = useState(0);
  const [showPdf, setShowPdf] = useState(false);
  // Den lønseddel, der allerede er gemt på transaktionen (den nyeste).
  const slipAttachment = [...(tx.attachments ?? [])].reverse().find((a) => a.payslip || /^lønseddel/i.test(a.label ?? ''));
  /**
   * merge (standard): din opdeling/kategori bevares – kun lønsedlens manglende træk tilføjes.
   * replace ("Udfyld igen fra lønsedlen"): delene erstattes af lønsedlens.
   */
  const applySlip = (p: Payslip, file: File, mode: 'merge' | 'replace' = 'merge') => {
    const s = payslipParts(p, categories, accounts);
    setParts((cur) => (mode === 'merge'
      ? mergePayslipParts(cur, s.parts)
      : s.parts.map((x) => ({ cls: x.cls, amt: x.amt, dir: x.dir, label: x.label }))));
    // Har du allerede valgt en lønkategori (eller kategoriseret transaktionen som en indtægt), bevares den.
    setRest((r) => (r.type === 'income' && r.categoryId ? r : s.rest));
    setGen((g) => g + 1);
    setSlip({ p, name: file.name, file });
  };
  useEffect(() => { if (initialSlip) applySlip(initialSlip.p, initialSlip.file); }, []);
  const fromPayslip = async (file?: File) => {
    if (!file) return;
    setSlip({ busy: true, name: file.name });
    try {
      const p = await readPayslip(file);
      if (p.missing.length) { setSlip({ name: file.name, error: `Kunne ikke finde ${p.missing.join(', ')} – er det en lønseddel?` }); return; }
      applySlip(p, file);
    } catch (e) {
      setSlip({ name: file.name, error: `Lønsedlen kunne ikke læses: ${(e as Error).message}` });
    }
  };
  const rulesOn = useStore((s) => s.data.settings.rulesEnabled === true);
  const categories = useStore((s) => s.data.categories);
  const [focusIdx, setFocusIdx] = useState(initial.length > 1 || preset ? -1 : 0);
  const listRef = useRef<HTMLDivElement>(null);
  // Resten med fortegn: transaktionen minus delene. Går en del modsat vej (fx skat på en løn), bliver resten større.
  const restSigned = tx.amount - parts.reduce((s, p) => s + p.dir * p.amt, 0);
  const restAmt = Math.abs(restSigned);
  const restDir: 'income' | 'expense' = (restSigned === 0 ? tx.amount : restSigned) > 0 ? 'income' : 'expense';
  const flipped = restSigned !== 0 && Math.sign(restSigned) !== sign;
  const pick = (i: number, k: PartKind) => setParts((ps) => ps.map((p, j) => (j === i ? withKind(p, k, sign, categories) : p)));
  // Dele uden beløb tæller ikke. Med en lønseddel kan der altid gemmes – også uden træk (fx frikort) eller uden ændringer,
  // så lønsedlen bliver knyttet til transaktionen; så er det hele beløbet "resten" (fx Løn).
  const filled = parts.filter((p) => p.amt > 0);
  const ok = filled.length > 0
    ? filled.every((p) => isComplete(p.cls)) && (restAmt === 0 || isComplete(rest))
    : !!slip?.p && isComplete(rest);

  // Skifter resten retning, skifter dens type med (indtægt ↔ udgift). En kategori, der går begge veje, bevares.
  // Det sidste valg for hver retning huskes, så man ikke mister det, hvis man skriver sig forbi og retter igen.
  const memo = useRef<Partial<Record<'income' | 'expense', Classification>>>({});
  useEffect(() => {
    setRest((r) => {
      if ((r.type !== 'income' && r.type !== 'expense') || r.type === restDir) return r;
      memo.current[r.type] = r;
      const cat = categories.find((c) => c.id === r.categoryId);
      return memo.current[restDir] ?? { type: restDir, categoryId: cat?.kind === 'both' ? cat.id : undefined };
    });
  }, [restDir, categories]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Passer opdelingen (stadig) med lønsedlen? Fx hvis en del er slettet eller et beløb ændret.
  const slipIssues = slip?.p ? payslipIssues(slip.p, parts, { signed: restSigned, type: rest.type }, tx.amount) : [];
  const save = () => {
    if (!ok) return;
    if (slipIssues.length && !confirm(`Opdelingen passer ikke med lønsedlen:\n\n• ${slipIssues.join('\n• ')}\n\nGem alligevel?`)) return;
    if (!filled.length) setManual([tx.id], rest);
    else if (rulesOn && remember) saveSplitRule(tx, rest, filled.map((p) => ({ cls: p.cls, amount: p.dir * p.amt })));
    else if (restAmt === 0 && filled.length === 1) setManual([tx.id], filled[0].cls);
    else setSplits(tx.id, [...(restAmt ? [{ ...rest, amount: restSigned }] : []), ...filled.map((p) => ({ ...p.cls, amount: p.dir * p.amt }))]);
    // Lønsedlen gemmes (krypteret) og knyttes til transaktionen, så den kan findes igen.
    if (slip?.file && slip.p) {
      const period = slip.p.periodFrom ? ` ${slip.p.periodFrom.slice(5, 7)}/${slip.p.periodFrom.slice(0, 4)}` : '';
      const { periodFrom, periodTo, payDate, gross, net, provider } = slip.p;
      void attachToTx(tx.id, slip.file, `Lønseddel${period}`, { periodFrom, periodTo, payDate, gross, net, provider }).catch((e) => alert(`Lønsedlen kunne ikke gemmes: ${(e as Error).message}`));
    }
    onSaved?.();
    onClose();
  };

  return (
    <ModalLayer>
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal card split-modal" role="dialog" aria-label="Opdel transaktion" onMouseDown={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>
        <div className="card-head">
          <h2 className="keep-case">Opdel "{tx.text}"</h2>
          <button className="btn sm ghost" onClick={onClose} aria-label="Luk">✕</button>
        </div>
        <p className="small ink2" style={{ marginBottom: 12 }}>
          {kr(total)} {sign < 0 ? 'ud' : 'ind'} fordelt på flere dele. Skriv beløbet for hver del, og vælg om den er en <b>indtægt</b>, en <b>udgift</b> eller <b>intern</b> –
          uanset om pengene kom ind eller gik ud (fx en løn, hvor en del er betalt skat). <b>Resten</b> regnes automatisk.
        </p>
        {preset?.note && <div className="banner info small" style={{ marginBottom: 12 }}>{preset.note}</div>}
        {tx.amount > 0 && (
          <div className="payslip-bar">
            <label className="btn sm" title="Vælg lønsedlen som PDF – den læses kun her på din computer">
              📄 {slip?.busy ? 'Læser lønsedlen …' : slip?.p ? 'Vælg en anden lønseddel' : 'Udfyld fra lønseddel (PDF)'}
              <input type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { void fromPayslip(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {!slip && <span className="small muted">A-skat, AM-bidrag, ATP, pension og andre træk udfyldes – lønsedlen læses kun lokalt og gemmes krypteret på transaktionen.</span>}
            {(tx.attachments ?? []).map((a) => (
              <span key={a.id} className="attach-chip">
                <button className="linkish" onClick={() => viewAttachment(a)} title={a.name}>📎 {a.label ?? a.name}</button>
                <button className="linkish" aria-label={`Fjern ${a.label ?? a.name}`} title="Fjern vedhæftningen (filen slettes)"
                  onClick={() => { if (confirm(`Fjern ${a.label ?? a.name} fra transaktionen? Filen slettes fra datamappen.`)) void removeAttachment(tx, a); }}>✕</button>
              </span>
            ))}
            {slip?.error && <span className="small" style={{ color: 'var(--critical)' }}>{slip.error}</span>}
            {(slip?.file || slipAttachment) && (
              <button className="btn sm ghost" aria-pressed={showPdf} onClick={() => setShowPdf((v) => !v)}>{showPdf ? 'Skjul lønsedlen' : '👁 Vis lønsedlen'}</button>
            )}
          </div>
        )}
        {showPdf && (slip?.file || slipAttachment) && <PdfPreview source={slip?.file ?? slipAttachment!} />}
        {slip?.p && <PayslipSummary p={slip.p} txAmount={tx.amount} />}
        {slip?.p && (slipIssues.length
          ? <div className="banner warn small slip-issues" role="status" style={{ marginBottom: 12, display: 'block' }}>
              <b>Opdelingen passer ikke med lønsedlen:</b>
              <ul>{slipIssues.map((t) => <li key={t}>{t}</li>)}</ul>
              <button className="btn sm" onClick={() => applySlip(slip.p!, slip.file!, 'replace')}>Udfyld igen fra lønsedlen</button>
            </div>
          : <div className="small" style={{ marginBottom: 12, color: 'var(--accent)' }}>✓ Opdelingen går op med lønsedlen.</div>)}

        <div className="split-list" ref={listRef}>
          <div className="split-line rest">
            <div className="split-amt">
              <span className="small muted">Resten{restAmt ? ` · ${restDir === 'income' ? 'ind' : 'ud'}` : ''}</span>
              <b><Money precise v={Math.abs(restAmt)} /></b>
            </div>
            <ClassEditor key={restDir} value={rest} onChange={setRest} amount={restSigned || sign} accountId={tx.accountId} compact />
            <span />
          </div>
          {parts.map((p, i) => (
            <div key={`${gen}-${i}`} className="split-line">
              <div className="split-amt">
                {p.label && <span className="small muted">{p.label}</span>}
                <AmountInput className="sm" value={p.amt || undefined} placeholder="beløb" ariaLabel={`Beløb for del ${i + 1}`} autoFocus={i === focusIdx}
                  onLive={(v) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, amt: Math.abs(v ?? 0) } : x)))}
                  onCommit={(v) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, amt: Math.abs(v ?? 0) } : x)))} />
              </div>
              <ClassEditor value={p.cls} amount={p.dir * Math.max(p.amt, 1)} accountId={tx.accountId} compact
                typeSlot={<PartTypeSeg part={p} onPick={(k) => pick(i, k)} onFlip={() => setParts((ps) => ps.map((x, j) => (j === i ? flipDir(x) : x)))} />}
                onChange={(c) => setParts((ps) => ps.map((x, j) => (j === i ? withCls(x, c) : x)))} />
              <button className="btn sm ghost" onClick={() => setParts(parts.filter((_, j) => j !== i))} aria-label="Fjern del">✕</button>
            </div>
          ))}
        </div>
        <button className="btn sm ghost" style={{ marginTop: 6 }} onClick={() => { setParts([...parts, blank()]); setFocusIdx(parts.length); }}>+ Tilføj del</button>

        <div className="row" style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
          {rulesOn && <label className="row small ink2" title="De faste beløb huskes for samme tekst; resten følger beløbet. Godt til fx en løn, hvor en fast del går til pension.">
            <input type="checkbox" checked={remember} onChange={(ev) => setRemember(ev.target.checked)} /> Husk opdelingen fremover
          </label>}
          <span className="small ink2">{flipped ? `Delene er ${kr(restAmt)} større end beløbet – resten bliver ${restDir === 'income' ? 'en indtægt' : 'en udgift'}.` : ''}</span>
          <NetLine lines={[{ cls: rest, amount: restSigned }, ...parts.map((p) => ({ cls: p.cls, amount: p.dir * p.amt }))]} />
          <span className="spacer" />
          {(tx.splits?.length ?? 0) > 0 && <button className="btn sm ghost" onClick={() => { setSplits(tx.id, undefined); onClose(); }}>Fjern opdeling</button>}
          <button className="btn sm" onClick={onClose}>Annullér</button>
          <button className="btn sm primary" disabled={!ok} onClick={save}>Gem opdeling</button>
        </div>
      </div>
    </div>
    </ModalLayer>
  );
}

/** Hvad lønsedlen sagde – og om det passer med det, der kom ind på kontoen. */
function PayslipSummary({ p, txAmount }: { p: Payslip; txAmount: number }) {
  const diff = (p.net ?? 0) - txAmount;
  const period = p.periodFrom && p.periodTo ? `${p.periodFrom.split('-').reverse().join('.')}–${p.periodTo.split('-').reverse().join('.')}` : undefined;
  const extra = [
    p.pensionEmployer ? `arbejdsgiverens pension ${kr2f(p.pensionEmployer)} kr.` : '',
    p.holiday ? `ferietillæg/feriepenge optjent ${kr2f(p.holiday)} kr.` : '',
  ].filter(Boolean);
  return (
    <div className={`banner ${diff ? 'warn' : 'info'} small`} style={{ marginBottom: 12, display: 'block' }}>
      <b>Lønseddel{p.provider ? ` fra ${p.provider}` : ''}{period ? ` · ${period}` : ''}:</b> løn før skat {kr2f(p.gross ?? 0)} kr. – til udbetaling {kr2f(p.net ?? 0)} kr.
      {diff
        ? <> Men der kom <b>{kr2f(txAmount)} kr.</b> ind på kontoen ({diff > 0 ? 'mindre' : 'mere'} end lønsedlen) – tjek, at det er den rigtige lønseddel.</>
        : <> ✓ Passer med indbetalingen.</>}
      {p.additions.length > 0 && <div style={{ marginTop: 4 }}>Skattefrit oven i lønnen: {p.additions.map((a) => `${a.label} ${kr2f(a.amount)} kr.`).join(', ')} – lagt ind som en indtægt for sig.</div>}
      {extra.length > 0 && <div className="muted" style={{ marginTop: 4 }}>Til orientering (ikke penge på kontoen): {extra.join(' · ')}</div>}
    </div>
  );
}

/** Netto: hvad der er tilbage, når udgifterne er trukket fra indtægterne (fx løn før skat − skat og ATP). */
function NetLine({ lines }: { lines: { cls: Classification; amount: number }[] }) {
  const sum = (t: string) => lines.filter((l) => l.cls.type === t).reduce((s, l) => s + l.amount, 0);
  const income = sum('income'), expense = -sum('expense'), internal = sum('internal') + sum('outlay');
  if (!income || !expense) return null;
  return (
    <span className="net-line small" title="Indtægterne minus udgifterne i opdelingen – det, der er tilbage">
      Indtægter {kr2f(income)} − udgifter {kr2f(expense)} = <b>netto {kr2f(income - expense)} kr.</b>
      {internal ? <span className="muted"> · {internal < 0 ? `${kr2f(-internal)} kr. til` : `${kr2f(internal)} kr. fra`} en post (intern)</span> : null}
    </span>
  );
}

/** Lønsedlen vist her i dialogen – tegnet lokalt med pdf.js. */
function PdfPreview({ source }: { source: File | Attachment }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const blob = source instanceof Blob ? source : await attachmentBlob(source);
        if (alive && ref.current) await renderPdf(blob, ref.current, Math.min(ref.current.clientWidth || 640, 820));
      } catch (e) { if (alive) setError((e as Error).message); }
    })();
    return () => { alive = false; };
  }, [source]);
  return (
    <div className="pdf-preview">
      {error ? <div className="small" style={{ color: 'var(--critical)' }}>Lønsedlen kunne ikke vises: {error}</div> : <div ref={ref} className="pdf-pages"><span className="small muted">Henter lønsedlen …</span></div>}
    </div>
  );
}
