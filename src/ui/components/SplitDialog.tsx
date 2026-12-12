import { useEffect, useRef, useState } from 'react';
import { clsOfLine, type Resolved } from '../../domain/classify';
import { kr } from '../../domain/format';
import type { Classification, Split, Tx } from '../../domain/types';
import { saveSplitRule, setManual, setSplits } from '../../store/actions';
import { useStore } from '../../store/store';
import { AmountInput, ClassEditor, Money, isComplete } from './common';

/** En del: beløb uden fortegn + retning (penge ind = +1, ud = −1). Indtægt er altid ind, udgift altid ud. */
interface Part { cls: Classification; amt: number; dir: 1 | -1 }
const clsOf = (l: Split): Classification => clsOfLine(l);
type PartKind = 'income' | 'expense' | 'internal';
const kindOf = (c: Classification): PartKind => (c.type === 'income' ? 'income' : c.type === 'expense' ? 'expense' : 'internal');
/** Retningen for en del ud fra typen: indtægt ind, udgift ud – en intern del følger transaktionen, medmindre den er vendt. */
const dirFor = (c: Classification, sign: 1 | -1): 1 | -1 => (c.type === 'income' ? 1 : c.type === 'expense' ? -1 : sign);

/**
 * Typevalget for en del: Indtægt, Udgift eller Intern – uanset om transaktionen er en ind- eller udbetaling.
 * Fx en løn, hvor en del er betalt skat (en udgift), eller et køb, hvor en del er en refusion.
 */
function PartTypeSeg({ part, onPick, onFlip }: { part: Part; onPick: (k: PartKind) => void; onFlip: () => void }) {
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

export function SplitDialog({ tx, resolved, onClose, onSaved, preset }: { tx: Tx; resolved: Resolved; onClose: () => void; onSaved?: () => void; preset?: SplitPreset }) {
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
  const rulesOn = useStore((s) => s.data.settings.rulesEnabled === true);
  const categories = useStore((s) => s.data.categories);
  const [focusIdx, setFocusIdx] = useState(initial.length > 1 || preset ? -1 : 0);
  const listRef = useRef<HTMLDivElement>(null);
  // Resten med fortegn: transaktionen minus delene. Går en del modsat vej (fx skat på en løn), bliver resten større.
  const restSigned = tx.amount - parts.reduce((s, p) => s + p.dir * p.amt, 0);
  const restAmt = Math.abs(restSigned);
  const restDir: 'income' | 'expense' = (restSigned === 0 ? tx.amount : restSigned) > 0 ? 'income' : 'expense';
  const flipped = restSigned !== 0 && Math.sign(restSigned) !== sign;
  const pick = (i: number, k: PartKind) => setParts((ps) => ps.map((p, j) => {
    if (j !== i || kindOf(p.cls) === k) return p;
    const cat = categories.find((c) => c.id === p.cls.categoryId);
    if (k === 'internal') return { ...p, cls: { type: 'internal', targetAccountId: p.cls.targetAccountId }, dir: p.cls.type === 'internal' ? p.dir : sign };
    // Kategorien bevares, hvis den passer til den nye type (eller går begge veje).
    return { ...p, cls: { type: k, categoryId: cat && (cat.kind === k || cat.kind === 'both') ? cat.id : undefined }, dir: k === 'income' ? 1 : -1 };
  }));
  const ok = parts.length > 0 && parts.every((p) => p.amt > 0 && isComplete(p.cls)) && (restAmt === 0 || isComplete(rest));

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

  const save = () => {
    if (!ok) return;
    if (rulesOn && remember) saveSplitRule(tx, rest, parts.map((p) => ({ cls: p.cls, amount: p.dir * p.amt })));
    else if (restAmt === 0 && parts.length === 1) setManual([tx.id], parts[0].cls);
    else setSplits(tx.id, [...(restAmt ? [{ ...rest, amount: restSigned }] : []), ...parts.map((p) => ({ ...p.cls, amount: p.dir * p.amt }))]);
    onSaved?.();
    onClose();
  };

  return (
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
            <div key={i} className="split-line">
              <div className="split-amt">
                <AmountInput className="sm" value={p.amt || undefined} placeholder="beløb" ariaLabel={`Beløb for del ${i + 1}`} autoFocus={i === focusIdx}
                  onLive={(v) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, amt: Math.abs(v ?? 0) } : x)))}
                  onCommit={(v) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, amt: Math.abs(v ?? 0) } : x)))} />
              </div>
              <ClassEditor value={p.cls} amount={p.dir * Math.max(p.amt, 1)} accountId={tx.accountId} compact
                typeSlot={<PartTypeSeg part={p} onPick={(k) => pick(i, k)} onFlip={() => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, dir: (x.dir * -1) as 1 | -1 } : x)))} />}
                onChange={(c) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, cls: c, dir: c.type === 'income' ? 1 : c.type === 'expense' ? -1 : x.dir } : x)))} />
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
          <span className="spacer" />
          {(tx.splits?.length ?? 0) > 0 && <button className="btn sm ghost" onClick={() => { setSplits(tx.id, undefined); onClose(); }}>Fjern opdeling</button>}
          <button className="btn sm" onClick={onClose}>Annullér</button>
          <button className="btn sm primary" disabled={!ok} onClick={save}>Gem opdeling</button>
        </div>
      </div>
    </div>
  );
}
