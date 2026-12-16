import { ModalLayer } from './common';
import { useEffect, useMemo } from 'react';
import { dateShort, kr } from '../../domain/format';
import { monthInsight, type CatMove, type TxLine } from '../../domain/monthInsight';
import type { Period } from '../../domain/types';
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
export function MonthDetail({ period, months, month, onMonth, onClose }: {
  period: Period; months: string[]; month: string; onMonth: (m: string) => void; onClose: () => void;
}) {
  const e = useEngine();
  const m = useMemo(() => monthInsight(e.data.categories, e.ledger, e.txById, period, month), [e, period, month]);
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
  const maxExp = Math.max(1, ...m.expenses.map((c) => -c.month));

  const txList = (list: TxLine[], empty: string) => !list.length ? <p className="small muted">{empty}</p> : (
    <ul className="md-tx">
      {list.map((l) => (
        <li key={l.tx.id}>
          <span className="small muted md-date">{dateShort(l.tx.date)}</span>
          <span className="grow ellipsis" title={l.tx.text}>{l.tx.text}<span className="small muted"> · {l.category}</span></span>
          <b className={`num ${l.amount > 0 ? 'pos' : ''}`}>{sgn(l.amount)}</b>
          <button className="btn sm ghost" onClick={() => show(l)} title="Åbn i Kategorisér">Vis →</button>
        </li>
      ))}
    </ul>
  );
  const moveList = (list: CatMove[], tone: 'pos' | 'neg', empty: string) => !list.length ? <p className="small muted">{empty}</p> : (
    <ul className="md-moves">
      {list.map((c) => (
        <li key={c.id}>
          <span className="grow"><b>{c.label}</b><span className="small muted"> · {why(c)}</span></span>
          <b className={`num ${tone}`}>{sgn(c.effect)}</b>
        </li>
      ))}
    </ul>
  );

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

        <div className="md-tiles">
          <div><span>Indtægter</span><b className="num">{kr(m.income)}</b>{m.avg && <small className={m.income - m.avg.income >= 0 ? 'pos' : 'neg'}>{sgn(m.income - m.avg.income)} mod normalt</small>}</div>
          <div><span>Udgifter</span><b className="num">{kr(m.expense)}</b>{m.avg && <small className={m.expense - m.avg.expense <= 0 ? 'pos' : 'neg'}>{sgn(m.expense - m.avg.expense)} mod normalt</small>}</div>
          <div><span>En gennemsnitsmåned</span><b className="num">{m.avg ? sgn(m.avg.net) : '–'}</b>{m.avg && <small className="muted">de {m.avg.months} andre måneder</small>}</div>
        </div>

        {m.avg && (
          <div className="md-cols">
            <section><h3 className="md-h">Hjalp resultatet</h3>{moveList(m.helped, 'pos', 'Ingen kategorier skilte sig ud positivt.')}</section>
            <section><h3 className="md-h">Trak ned</h3>{moveList(m.hurt, 'neg', 'Ingen kategorier skilte sig ud negativt.')}</section>
          </div>
        )}

        <div className="md-cols">
          <section>
            <h3 className="md-h">Udgifter fordelt</h3>
            {!m.expenses.length ? <p className="small muted">Ingen udgifter.</p> : (
              <ul className="md-bars">
                {m.expenses.slice(0, 8).map((c) => (
                  <li key={c.id}>
                    <span className="ellipsis">{c.label}</span>
                    <span className="md-bar"><i style={{ width: `${(-c.month / maxExp) * 100}%` }} /></span>
                    <b className="num">{kr(-c.month)}</b>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="md-h">Indtægter</h3>
            {!m.incomes.length ? <p className="small muted">Ingen indtægter.</p> : (
              <ul className="md-moves">{m.incomes.map((c) => <li key={c.id}><span className="grow">{c.label}</span><b className="num pos">{sgn(c.month)}</b></li>)}</ul>
            )}
          </section>
        </div>

        <section className="md-sec"><h3 className="md-h">Største udgifter</h3>{txList(m.topExpenses, 'Ingen udgifter.')}</section>
        {m.oneOffs.length > 0 && (
          <section className="md-sec">
            <h3 className="md-h">Engangsudgifter <span className="small muted">– kom ikke igen i periodens andre måneder</span></h3>
            {txList(m.oneOffs, '')}
          </section>
        )}
        {m.topIncomes.length > 0 && <section className="md-sec"><h3 className="md-h">Største indtægter</h3>{txList(m.topIncomes, '')}</section>}
        <p className="small muted" style={{ marginTop: 10 }}>Brug ← → for at skifte måned. Interne overførsler (fx til opsparing) tæller ikke med – de er hverken indtægt eller udgift.</p>
      </div>
    </div>
    </ModalLayer>
  );
}
