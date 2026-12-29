import { ModalLayer } from './common';
import { useEffect, useMemo } from 'react';
import { dateShort, kr } from '../../domain/format';
import { monthInsight, type CatMove, type TxLine } from '../../domain/monthInsight';
import type { Period } from '../../domain/types';
import type { Ledger } from '../../domain/ledger';
import { useEngine } from '../../store/actions';
import { useStore } from '../../store/store';

const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
const monthName = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const sgn = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${kr(Math.abs(v))}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "brugt 800 kr. mindre end normalt" / "2.000 kr. mere ind end normalt" – afhængigt af om kategorien er en udgift eller indtægt. */
function why(c: CatMove): string {
  const expense = c.avg < 0 || (c.avg === 0 && c.month < 0);
  const d = kr(Math.abs(c.effect));
  if (expense) return c.effect > 0 ? `brugt ${d} mindre end normalt` : `brugt ${d} mere end normalt`;
  return c.effect > 0 ? `${d} mere ind end normalt` : `${d} mindre ind end normalt`;
}

/**
 * Detaljer for en måned i indsigterne: resultatet sammenlignet med en gennemsnitsmåned, hvilke kategorier der hjalp
 * eller trak ned, de største udgifter og indtægter og engangsudgifter. Pilene skifter måned.
 */
export function MonthDetail({ period, months, month, onMonth, onClose, ledger }: {
  period: Period; months: string[]; month: string; onMonth: (m: string) => void; onClose: () => void;
  /** Hovedbogen, månederne vises ud fra (fx uden et depots gevinst/tab). */
  ledger?: Ledger;
}) {
  const e = useEngine();
  const l = ledger ?? e.ledger;
  const m = useMemo(() => monthInsight(e.data.categories, l, e.txById, period, month), [e, l, period, month]);
  const i = months.indexOf(month);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
      else if (ev.key === 'ArrowLeft' && i > 0) onMonth(months[i - 1]);
      else if (ev.key === 'ArrowRight' && i < months.length - 1) onMonth(months[i + 1]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [i, months, onMonth, onClose]);
  if (!m) return null;
  const show = (t: TxLine) => { onClose(); useStore.getState().showTx(t.tx.id); };
  const diff = m.avg ? m.net - m.avg.net : 0;
  const main = [...m.helped, ...m.hurt].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))[0];
  const avgDiff = (v: number, avg: number | undefined, goodWhenUp: boolean) => avg === undefined ? null
    : <small className={(v - avg >= 0) === goodWhenUp ? 'pos' : 'neg'}>{sgn(v - avg)} mod normalt</small>;

  const txList = (list: TxLine[]) => (
    <ul className="md-tx">
      {list.map((l) => (
        <li key={l.tx.id}>
          <span className="small muted md-date">{dateShort(l.tx.date)}</span>
          <span className="grow ellipsis" title={`${l.tx.text} · ${l.category}`}>{l.tx.text}<span className="small muted"> · {l.category}</span></span>
          <b className={`num ${l.amount > 0 ? 'pos' : ''}`}>{sgn(l.amount)}</b>
          <button className="btn sm ghost md-show" onClick={() => show(l)} title="Åbn i Kategorisér" aria-label={`Vis ${l.tx.text}`}>→</button>
        </li>
      ))}
    </ul>
  );

  /** Kategorier som barer – samme opbygning for indtægter (grøn) og udgifter (rød). */
  const catBars = (list: CatMove[], kind: 'in' | 'out') => {
    const vals = list.map((c) => Math.abs(c.month));
    const max = Math.max(1, ...vals);
    return (
      <ul className="md-bars">
        {list.slice(0, 7).map((c) => (
          <li key={c.id}>
            <span className="ellipsis" title={c.label}>{c.label}</span>
            <span className="md-bar"><i className={kind} style={{ width: `${(Math.abs(c.month) / max) * 100}%` }} /></span>
            <b className="num">{kr(Math.abs(c.month))}</b>
          </li>
        ))}
        {list.length > 7 && <li className="md-more"><span className="small muted">+ {list.length - 7} andre · {kr(list.slice(7).reduce((s, c) => s + Math.abs(c.month), 0))}</span></li>}
      </ul>
    );
  };

  const moves = m.avg ? [...m.helped, ...m.hurt].sort((a, b) => b.effect - a.effect) : [];
  const maxMove = Math.max(1, ...moves.map((c) => Math.abs(c.effect)));
  const flowMax = Math.max(1, m.income, m.expense, m.avg?.income ?? 0, m.avg?.expense ?? 0);

  return (
    <ModalLayer>
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal card md" role="dialog" aria-label={`Detaljer for ${monthName(month)}`} onMouseDown={(ev) => ev.stopPropagation()}>
        <div className="card-head">
          <button className="btn sm ghost" disabled={i <= 0} onClick={() => onMonth(months[i - 1])} aria-label="Forrige måned">‹</button>
          <h2 className="grow md-title">{cap(monthName(month))}</h2>
          <button className="btn sm ghost" disabled={i >= months.length - 1} onClick={() => onMonth(months[i + 1])} aria-label="Næste måned">›</button>
          <button className="btn sm ghost" onClick={onClose} aria-label="Luk">✕</button>
        </div>

        <div className={`md-hero ${m.net >= 0 ? 'ok' : 'bad'}`}>
          <div className="md-big num">{sgn(m.net)}</div>
          <div>
            {m.net >= 0 ? 'i overskud' : 'i underskud'}
            {m.avg && Math.abs(diff) >= 100_00 && <> – <b>{kr(Math.abs(diff))} {diff > 0 ? 'bedre' : 'dårligere'}</b> end en gennemsnitsmåned ({sgn(m.avg.net)})</>}
            {m.avg && Math.abs(diff) < 100_00 && <> – omtrent som en gennemsnitsmåned ({sgn(m.avg.net)})</>}
            {main && m.avg && Math.abs(diff) >= 100_00 && <> – mest på grund af <b>{main.label}</b> ({why(main)})</>}.
          </div>
        </div>

        {/* Ind og ud – to barer på samme skala, med en gennemsnitsmåned som streg */}
        <div className="md-flow">
          {([['Indtægter', m.income, m.avg?.income, 'in', true], ['Udgifter', m.expense, m.avg?.expense, 'out', false]] as const).map(([label, v, avg, kind, up]) => (
            <div key={label} className="md-flow-row">
              <span className="md-flow-label">{label}</span>
              <span className="md-flow-bar">
                <i className={kind} style={{ width: `${(v / flowMax) * 100}%` }} />
                {avg !== undefined && <em style={{ left: `${(avg / flowMax) * 100}%` }} title={`Gennemsnitsmåned: ${kr(avg)}`} />}
              </span>
              <span className="md-flow-v"><b className="num">{kr(v)}</b>{avgDiff(v, avg, up)}</span>
            </div>
          ))}
          {m.avg && <div className="small muted">Den lodrette streg er en gennemsnitsmåned (de {m.avg.months} andre måneder i perioden).</div>}
        </div>

        <div className="md-cols">
          <section className="md-card">
            <div className="md-card-head"><h3 className="md-h">Indtægter</h3><b className="num pos">{kr(m.income)}</b></div>
            {m.incomes.length ? catBars(m.incomes, 'in') : <p className="small muted">Ingen indtægter.</p>}
            {m.topIncomes.length > 0 && <><div className="md-sub">Største indbetalinger</div>{txList(m.topIncomes.slice(0, 4))}</>}
          </section>
          <section className="md-card">
            <div className="md-card-head"><h3 className="md-h">Udgifter</h3><b className="num">{kr(m.expense)}</b></div>
            {m.expenses.length ? catBars(m.expenses, 'out') : <p className="small muted">Ingen udgifter.</p>}
            {m.topExpenses.length > 0 && <><div className="md-sub">Største udgifter</div>{txList(m.topExpenses.slice(0, 4))}</>}
          </section>
        </div>

        {moves.length > 0 && (
          <section className="md-card">
            <div className="md-card-head"><h3 className="md-h">Mod en gennemsnitsmåned</h3><span className="small muted">hvad gjorde forskellen</span></div>
            <ul className="md-div">
              {moves.map((c) => (
                <li key={c.id}>
                  <span className="ellipsis" title={why(c)}><b>{c.label}</b><span className="small muted"> · {why(c)}</span></span>
                  <span className="md-div-bar">
                    <span className="neg-side">{c.effect < 0 && <i style={{ width: `${(-c.effect / maxMove) * 100}%` }} />}</span>
                    <span className="pos-side">{c.effect > 0 && <i style={{ width: `${(c.effect / maxMove) * 100}%` }} />}</span>
                  </span>
                  <b className={`num ${c.effect >= 0 ? 'pos' : 'neg'}`}>{sgn(c.effect)}</b>
                </li>
              ))}
            </ul>
          </section>
        )}

        {m.oneOffs.length > 0 && (
          <section className="md-card">
            <div className="md-card-head"><h3 className="md-h">Engangsudgifter</h3><span className="small muted">kom ikke igen i periodens andre måneder</span></div>
            {txList(m.oneOffs)}
          </section>
        )}
        <p className="small muted" style={{ marginTop: 10 }}>Brug ← → for at skifte måned. Interne overførsler (fx til opsparing) tæller ikke med – de er hverken indtægt eller udgift.</p>
      </div>
    </div>
    </ModalLayer>
  );
}
