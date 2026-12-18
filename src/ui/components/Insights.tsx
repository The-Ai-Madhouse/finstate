import { useMemo, useState, type ReactNode } from 'react';
import { categoryPath } from '../../domain/categories';
import { dateShort, kr } from '../../domain/format';
import { balancesBefore, biggestExpense, categoryTrend, equityExcluding, monthlyRows, topExpenseCategories, valuationResults, withoutValuationResults, type MonthRow } from '../../domain/monthly';
import type { BsRow } from '../../domain/ledger';
import { tracksPrices } from '../../domain/prices';
import { CategoryCombo } from './common';
import { MonthDetail } from './MonthDetail';
import type { Period } from '../../domain/types';
import { elapsedEnd } from '../../domain/periods';
import { useEngine } from '../../store/actions';
import { useStore } from '../../store/store';

const MONTH = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const mLabel = (m: string, withYear: boolean) => `${MONTH[Number(m.slice(5)) - 1]}${withYear ? ` ${m.slice(2, 4)}` : ''}`;
const krs = (v: number) => kr(v).replace(' kr', '');

/** Afrundede aksetrin (1, 2, 5 × 10^n) fra 0 (eller et negativt minimum) til maks. */
function ticks(min: number, max: number, n = 4) {
  const span = Math.max(1, max - min);
  const raw = span / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((f) => f * p).find((s) => s >= raw)!;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

const W = 720, H = 220, PAD = { l: 56, r: 12, t: 12, b: 26 };

type Series = { key: string; label: string; color: string; values: number[] };

/** Søjler pr. måned – side om side (grouped), stablet (stacked) eller op/ned fra 0 (diverging, én serie). */
function MonthBars({ months, series, mode, withYear, tooltip, onSelect }: {
  months: string[]; series: Series[]; mode: 'grouped' | 'stacked' | 'diverging'; withYear: boolean;
  tooltip: (i: number) => ReactNode;
  /** Klik på en måned: vis detaljer for den. */
  onSelect?: (i: number) => void;
}) {
  const [hover, setHover] = useState<number>();
  const totals = months.map((_, i) => series.reduce((s, x) => s + Math.max(0, x.values[i]), 0));
  const all = series.flatMap((s) => s.values);
  const max = mode === 'stacked' ? Math.max(0, ...totals) : Math.max(0, ...all);
  // Søjler side om side og op/ned kan gå under 0 (fx en kategori med både udgifter og refusioner).
  const min = mode === 'stacked' ? 0 : Math.min(0, ...all);
  const tk = ticks(min, max);
  const y0 = tk[0], y1 = tk[tk.length - 1];
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
  const y = (v: number) => PAD.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
  const slot = iw / months.length;
  const groupW = Math.min(slot * 0.7, 56);
  const barW = mode === 'grouped' ? (groupW - 2 * (series.length - 1)) / series.length : groupW;
  const r = Math.min(4, barW / 2);
  /** Søjle med afrundede ender væk fra nul-linjen. */
  const bar = (x: number, from: number, to: number, color: string, round: boolean, key: string) => {
    const top = Math.min(y(from), y(to)), h = Math.abs(y(to) - y(from));
    if (h < 0.5) return null;
    const up = to >= from;
    const rr = round ? Math.min(r, h) : 0;
    const d = up
      ? `M${x},${top + h} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + barW - rr} Q${x + barW},${top} ${x + barW},${top + rr} V${top + h} Z`
      : `M${x},${top} V${top + h - rr} Q${x},${top + h} ${x + rr},${top + h} H${x + barW - rr} Q${x + barW},${top + h} ${x + barW},${top + h - rr} V${top} Z`;
    return <path key={key} d={d} fill={color} />;
  };
  return (
    <div className="viz-wrap" onMouseLeave={() => setHover(undefined)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="viz" role="img" aria-label={series.map((s) => s.label).join(', ')}>
        {tk.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className={v === 0 ? 'viz-zero' : 'viz-grid'} />
            <text x={PAD.l - 6} y={y(v) + 4} className="viz-tick" textAnchor="end">{krs(v)}</text>
          </g>
        ))}
        {months.map((m, i) => {
          const cx = PAD.l + slot * i + slot / 2;
          const x0 = cx - groupW / 2;
          let acc = 0;
          const marks = series.map((s, j) => {
            const v = s.values[i];
            if (mode === 'stacked') {
              const from = acc; acc += Math.max(0, v);
              // 2px mellemrum mellem stablede felter; kun den øverste får afrundet ende.
              const isTop = series.slice(j + 1).every((x) => !(x.values[i] > 0));
              return bar(x0, from, Math.max(from, acc - (isTop ? 0 : (y1 - y0) * (2 / ih))), s.color, isTop, s.key);
            }
            const x = mode === 'grouped' ? x0 + j * (barW + 2) : x0;
            const color = mode === 'diverging' ? (v >= 0 ? 'var(--type-income)' : 'var(--type-expense)') : s.color;
            return bar(x, 0, v, color, true, s.key);
          });
          return (
            <g key={m}>
              {hover === i && <rect x={PAD.l + slot * i} y={PAD.t} width={slot} height={ih} className="viz-hover" />}
              {marks}
              <text x={cx} y={H - 8} className="viz-tick" textAnchor="middle">{mLabel(m, withYear)}</text>
              <rect x={PAD.l + slot * i} y={PAD.t} width={slot} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0}
                aria-label={onSelect ? `${mLabel(m, true)} – vis detaljer` : mLabel(m, true)} className={onSelect ? 'viz-click' : undefined}
                onClick={onSelect ? () => onSelect(i) : undefined} onKeyDown={onSelect ? (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onSelect(i); } } : undefined} />
            </g>
          );
        })}
      </svg>
      {hover !== undefined && (
        <div className="viz-tip" style={{ left: `${((PAD.l + slot * hover + slot / 2) / W) * 100}%` }}>
          <div className="viz-tip-title">{mLabel(months[hover], true)}</div>
          {tooltip(hover)}
          {onSelect && <div className="viz-tip-hint">Klik for detaljer</div>}
        </div>
      )}
    </div>
  );
}

/** Nettoformue ved hver måneds udgang – linje med punkter og hover. */
function EquityLine({ months, values, start, withYear }: { months: string[]; values: number[]; start: number; withYear: boolean }) {
  const [hover, setHover] = useState<number>();
  const all = [start, ...values];
  const tk = ticks(Math.min(...all), Math.max(...all));
  const y0 = tk[0], y1 = tk[tk.length - 1];
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
  const y = (v: number) => PAD.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
  const slot = iw / months.length;
  const x = (i: number) => PAD.l + slot * i + slot / 2;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ');
  return (
    <div className="viz-wrap" onMouseLeave={() => setHover(undefined)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="viz" role="img" aria-label="Nettoformue ved månedens udgang">
        {tk.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className={v === 0 ? 'viz-zero' : 'viz-grid'} />
            <text x={PAD.l - 6} y={y(v) + 4} className="viz-tick" textAnchor="end">{krs(v)}</text>
          </g>
        ))}
        <line x1={PAD.l} x2={W - PAD.r} y1={y(start)} y2={y(start)} className="viz-ref" />
        <text x={W - PAD.r} y={y(start) - 4} className="viz-tick" textAnchor="end">primo</text>
        {hover !== undefined && <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} className="viz-cross" />}
        <path d={d} className="viz-line" />
        {values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 5 : 3.5} className="viz-dot" />)}
        {months.map((m, i) => (
          <g key={m}>
            <text x={x(i)} y={H - 8} className="viz-tick" textAnchor="middle">{mLabel(m, withYear)}</text>
            <rect x={PAD.l + slot * i} y={PAD.t} width={slot} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} tabIndex={0} aria-label={mLabel(m, true)} onFocus={() => setHover(i)} />
          </g>
        ))}
      </svg>
      {hover !== undefined && (
        <div className="viz-tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <div className="viz-tip-title">Ultimo {mLabel(months[hover], true)}</div>
          <div className="viz-tip-row"><span>Nettoformue</span><b>{kr(values[hover])}</b></div>
          <div className="viz-tip-row muted"><span>Siden primo</span><span>{values[hover] - start >= 0 ? '+' : '−'}{kr(Math.abs(values[hover] - start))}</span></div>
        </div>
      )}
    </div>
  );
}

const Legend = ({ items }: { items: { label: string; color: string }[] }) => (
  <div className="viz-legend">{items.map((i) => <span key={i.label}><i style={{ background: i.color }} />{i.label}</span>)}</div>
);

const Tile = ({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) => (
  <div className="viz-tile"><div className="small ink2">{label}</div><div className="viz-tile-v">{value}</div>{sub && <div className="small muted">{sub}</div>}</div>
);

/** Nederst i regnskabet: periodens økonomi måned for måned. */
const EXCL_KEY = 'finstate:ui:netWorthExclude';
const RES_KEY = 'finstate:ui:resultExclude';
const readExcl = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(EXCL_KEY) ?? '[]') as string[]); } catch { return new Set(); } };

/** Vælg hvilke poster (aktiver og gæld), der tæller med i nettoformue-grafen. Huskes på tværs af perioder. */
function PostPicker({ posts, exclude, onToggle, onReset }: { posts: BsRow[]; exclude: Set<string>; onToggle: (ref: string) => void; onReset: () => void }) {
  const group = (side: BsRow['side']) => posts.filter((p) => p.side === side);
  const off = posts.filter((p) => exclude.has(p.ref)).length;
  return (
    <div className="post-pick">
      {(['asset', 'liability'] as const).map((side) => group(side).length > 0 && (
        <div key={side} className="post-pick-row">
          <span className="small ink2">{side === 'asset' ? 'Aktiver' : 'Gæld'}</span>
          {group(side).map((p) => {
            const on = !exclude.has(p.ref);
            return <button key={p.ref} className={`post-chip${on ? ' on' : ''}`} aria-pressed={on} title={on ? 'Tæller med – klik for at fravælge' : 'Fravalgt – klik for at tage med'} onClick={() => onToggle(p.ref)}>{on ? '✓ ' : ''}{p.label}</button>;
          })}
        </div>
      ))}
      {off > 0 && <button className="btn sm ghost" onClick={onReset}>Tag alle med ({off} fravalgt)</button>}
    </div>
  );
}

export function Insights({ period, equityOpen, result, incomeTotal, expenseTotal, posts = [] }: { period: Period; equityOpen: number; result: number; incomeTotal: number; expenseTotal: number; posts?: BsRow[] }) {
  const e = useEngine();
  const showTx = useStore((s) => s.showTx);
  const [asTable, setAsTable] = useState(false);
  const [detail, setDetail] = useState<string>();
  // Poster med værdi (depot, bil, lån …) og deres gevinst/tab i perioden – kan fravælges i månedsoversigterne.
  const valRes = useMemo(() => valuationResults(e.ledger, e.data.valuations, period), [e, period]);
  const [resExcl, setResExclState] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(RES_KEY) ?? '[]') as string[]); } catch { return new Set(); } });
  const setResExcl = (x: Set<string>) => { setResExclState(x); try { localStorage.setItem(RES_KEY, JSON.stringify([...x])); } catch { /* ingen adgang */ } };
  const resActive = useMemo(() => new Set([...resExcl].filter((id) => valRes.has(id))), [resExcl, valRes]);
  const ledger = useMemo(() => withoutValuationResults(e.ledger, e.data.valuations, resActive), [e, resActive]);
  const rows: MonthRow[] = useMemo(() => monthlyRows(e.data.categories, ledger, period), [e, ledger, period]);
  const [exclude, setExcludeState] = useState(readExcl);
  const [pickOpen, setPickOpen] = useState(false);
  const setExclude = (x: Set<string>) => { setExcludeState(x); try { localStorage.setItem(EXCL_KEY, JSON.stringify([...x])); } catch { /* ingen adgang */ } };
  const toggleExcl = (ref: string) => { const x = new Set(exclude); if (x.has(ref)) x.delete(ref); else x.add(ref); setExclude(x); };
  // Kun fravalg af poster, der findes i perioden, tæller (et fravalg huskes, men gemmer sig, når posten ikke er med).
  const active = new Set(posts.filter((p) => exclude.has(p.ref)).map((p) => p.ref));
  const primo = useMemo(() => balancesBefore(e.ledger, period), [e, period]);
  if (rows.length < 2) return null;
  const eqValues = active.size ? rows.map((r) => equityExcluding(r.balances, active)) : rows.map((r) => r.equity);
  const eqStart = active.size ? equityExcluding(primo, active) : equityOpen;
  const months = rows.map((r) => r.month);
  const withYear = months[0].slice(0, 4) !== months[months.length - 1].slice(0, 4);
  const top = topExpenseCategories(rows, 5);
  const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];
  const catName = (id: string) => (id === 'uncat' ? 'Ukategoriseret' : categoryPath(e.data.categories, id) || id);
  const stacked: Series[] = [
    ...top.map((id, i) => ({ key: id, label: catName(id), color: SERIES[i], values: rows.map((r) => r.byCategory.get(id) ?? 0) })),
    { key: 'other', label: 'Andet', color: 'var(--series-other)', values: rows.map((r) => [...r.byCategory].filter(([k]) => !top.includes(k)).reduce((s, [, v]) => s + v, 0)) },
  ].filter((s) => s.values.some((v) => v > 0));

  // Dage, der er gået i perioden (et igangværende år tæller kun til i dag).
  const spentDays = Math.max(1, Math.round((Date.parse(elapsedEnd(period)) - Date.parse(period.start)) / 86400000) + 1);
  const dearest = rows.reduce((a, b) => (b.expense > a.expense ? b : a));
  const cheapest = rows.reduce((a, b) => (b.expense < a.expense ? b : a));
  const big = biggestExpense(e.data.txs, period, (t) => !!e.resolved.get(t.id)?.lines.some((l) => l.type === 'expense'));
  // Med fravalgte gevinster/tab regnes nøgletallene ud fra månederne (ellers ud fra regnskabet).
  const incSum = resActive.size ? rows.reduce((a, r) => a + r.income, 0) : incomeTotal;
  const expSum = resActive.size ? rows.reduce((a, r) => a + r.expense, 0) : expenseTotal;
  const resSum = resActive.size ? incSum - expSum : result;
  const savings = incSum > 0 ? resSum / incSum : undefined;
  const plusMonths = rows.filter((r) => r.net >= 0).length;

  return (
    <section className="fs-card viz-root">
      <h2 className="fs-title">Indsigter</h2>
      {detail && <MonthDetail period={period} ledger={ledger} months={months} month={detail} onMonth={setDetail} onClose={() => setDetail(undefined)} />}
      <p className="small muted viz-hint">Klik på en måned i graferne for at se, hvorfor den gik, som den gik.</p>
      {valRes.size > 0 && (
        <div className="res-pick">
          <span className="small ink2">Gevinst og tab på værdier med i månederne:</span>
          {[...valRes].map(([id, v]) => {
            const acc = e.data.accounts.find((a) => a.id === id);
            const on = !resActive.has(id);
            return (
              <button key={id} className={`post-chip${on ? ' on' : ''}`} aria-pressed={on}
                title={`${acc?.name}: ${v >= 0 ? 'gevinst' : 'tab'} ${kr(Math.abs(v))} i perioden. ${on ? 'Klik for at se månederne uden.' : 'Fravalgt – klik for at tage med.'}`}
                onClick={() => { const x = new Set(resExcl); if (x.has(id)) x.delete(id); else x.add(id); setResExcl(x); }}>
                {on ? '✓ ' : ''}{acc?.name ?? id} <span className="res-v">{v >= 0 ? '+' : '−'}{krs(Math.abs(v))}</span>
              </button>
            );
          })}
          {resActive.size > 0 && <span className="small muted res-note">Månederne viser nu dine indtægter og udgifter uden {[...resActive].map((id) => e.data.accounts.find((a) => a.id === id)?.name).join(', ')}s gevinst/tab. Overførsler dertil er stadig ikke udgifter, og regnskabet er uændret.</span>}
        </div>
      )}
      <div className="viz-tiles">
        <Tile label="Opsparingsrate" value={savings === undefined ? '–' : `${Math.round(savings * 100)} %`} sub="af indtægterne blev til overskud" />
        <Tile label="Forbrug pr. dag" value={kr(Math.round(expSum / spentDays))} sub={`gennemsnit over ${spentDays} dage`} />
        <Tile label="Dyreste måned" value={mLabel(dearest.month, true)} sub={`${kr(dearest.expense)} · billigst: ${mLabel(cheapest.month, false)} ${kr(cheapest.expense)}`} />
        <Tile label="Måneder med overskud" value={`${plusMonths} af ${rows.length}`} />
        {big && <Tile label="Største enkeltudgift" value={kr(-big.amount)} sub={<button className="linkish" onClick={() => showTx(big.id)}>{dateShort(big.date)} {big.text}</button>} />}
      </div>

      <div className="viz-grid2">
        <div>
          <h3 className="viz-title">Indtægter og udgifter pr. måned</h3>
          <Legend items={[{ label: 'Indtægter', color: 'var(--type-income)' }, { label: 'Udgifter', color: 'var(--type-expense)' }]} />
          <MonthBars onSelect={(i) => setDetail(months[i])} months={months} withYear={withYear} mode="grouped"
            series={[{ key: 'inc', label: 'Indtægter', color: 'var(--type-income)', values: rows.map((r) => r.income) }, { key: 'exp', label: 'Udgifter', color: 'var(--type-expense)', values: rows.map((r) => r.expense) }]}
            tooltip={(i) => (
              <>
                <div className="viz-tip-row"><span><i style={{ background: 'var(--type-income)' }} />Indtægter</span><b>{kr(rows[i].income)}</b></div>
                <div className="viz-tip-row"><span><i style={{ background: 'var(--type-expense)' }} />Udgifter</span><b>{kr(rows[i].expense)}</b></div>
                <div className="viz-tip-row sep"><span>Resultat</span><b>{rows[i].net >= 0 ? '+' : '−'}{kr(Math.abs(rows[i].net))}</b></div>
              </>
            )} />
        </div>
        <div>
          <h3 className="viz-title">Månedens resultat</h3>
          <Legend items={[{ label: 'Overskud', color: 'var(--type-income)' }, { label: 'Underskud', color: 'var(--type-expense)' }]} />
          <MonthBars onSelect={(i) => setDetail(months[i])} months={months} withYear={withYear} mode="diverging"
            series={[{ key: 'net', label: 'Resultat', color: 'var(--type-income)', values: rows.map((r) => r.net) }]}
            tooltip={(i) => <div className="viz-tip-row"><span>{rows[i].net >= 0 ? 'Overskud' : 'Underskud'}</span><b>{kr(Math.abs(rows[i].net))}</b></div>} />
        </div>
        <div>
          <div className="row" style={{ alignItems: 'baseline' }}>
            <h3 className="viz-title grow">Nettoformue gennem perioden{active.size ? ' – udvalgte poster' : ''}</h3>
            {posts.length > 1 && <button className="btn sm ghost" aria-expanded={pickOpen} onClick={() => setPickOpen(!pickOpen)}>{pickOpen ? 'Luk' : active.size ? `Vælg poster (${active.size} fravalgt)` : 'Vælg poster'}</button>}
          </div>
          {!pickOpen && active.size > 0 && <div className="small muted">Uden {posts.filter((p) => active.has(p.ref)).map((p) => p.label).join(', ')}</div>}
          {pickOpen && posts.length > 1 && <PostPicker posts={posts} exclude={active} onToggle={toggleExcl} onReset={() => setExclude(new Set([...exclude].filter((r) => !active.has(r))))} />}
          <div className="viz-legend"><span className="muted">Primo {kr(eqStart)} · ultimo {kr(eqValues[eqValues.length - 1])}{active.size ? ` · hele nettoformuen ultimo ${kr(rows[rows.length - 1].equity)}` : ''}</span></div>
          <EquityLine months={months} withYear={withYear} values={eqValues} start={eqStart} />
          {(() => {
            const tracked = posts.filter((p) => p.kind === 'valuation' && !active.has(p.ref) && tracksPrices(e.data, p.ref.slice(4)));
            return tracked.length > 0 && (
              <div className="small muted est-note"><span className="est-chip">≈ følger kurser</span> {tracked.map((p) => p.label).join(', ')}: værdien mellem dine egne tastede værdier er et vejledende estimat ud fra kurser.{' '}
                <button className="link-btn" onClick={() => useStore.getState().goTo({ view: 'securities' })}>Se Værdipapirer</button></div>
            );
          })()}
        </div>
        <div>
          <div className="row" style={{ alignItems: 'baseline' }}>
            <h3 className="viz-title grow">Udgifter pr. kategori pr. måned</h3>
            <button className="btn sm ghost" onClick={() => setAsTable(!asTable)}>{asTable ? 'Vis som graf' : 'Vis som tabel'}</button>
          </div>
          <Legend items={stacked.map((s) => ({ label: s.label, color: s.color }))} />
          {asTable ? (
            <div className="table-wrap">
              <table className="small viz-table">
                <thead><tr><th>Kategori</th>{months.map((m) => <th key={m} className="num">{mLabel(m, withYear)}</th>)}<th className="num">I alt</th></tr></thead>
                <tbody>
                  {stacked.map((s) => (
                    <tr key={s.key}><td><i className="viz-swatch" style={{ background: s.color }} />{s.label}</td>{s.values.map((v, i) => <td key={i} className="num">{v ? krs(v) : '–'}</td>)}<td className="num"><b>{krs(s.values.reduce((a, b) => a + b, 0))}</b></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <MonthBars onSelect={(i) => setDetail(months[i])} months={months} withYear={withYear} mode="stacked" series={stacked}
              tooltip={(i) => (
                <>
                  {[...stacked].reverse().filter((s) => s.values[i] > 0).map((s) => (
                    <div key={s.key} className="viz-tip-row"><span><i style={{ background: s.color }} />{s.label}</span><b>{kr(s.values[i])}</b></div>
                  ))}
                  <div className="viz-tip-row sep"><span>Udgifter i alt</span><b>{kr(rows[i].expense)}</b></div>
                </>
              )} />
          )}
        </div>
      </div>
      <AssetStack posts={posts} primo={primo} rows={rows} months={months} withYear={withYear} />
      <CategoryTrend period={period} months={months} withYear={withYear} defaultIds={top.filter((id) => id !== 'uncat').slice(0, 1)} onSelect={setDetail} />
    </section>
  );
}

const ASSET_KEY = 'finstate:ui:assetStack';
const STACK_MAX = 6;

/**
 * Fordelingen af aktiverne gennem perioden: ét lag pr. post (de største hver for sig, resten som "Andre"), stablet oven
 * på hinanden ved primo og hver måneds udgang. Beløb eller andel (100 %). Negative saldi (fx et overtrukket kort) tæller
 * som 0 i stakken og nævnes i tooltippen.
 */
function AssetStack({ posts, primo, rows, months, withYear }: { posts: BsRow[]; primo: Map<string, number>; rows: MonthRow[]; months: string[]; withYear: boolean }) {
  const [state, setState] = useState<{ share?: boolean; table?: boolean }>(() => { try { return JSON.parse(localStorage.getItem(ASSET_KEY) ?? '{}'); } catch { return {}; } });
  const set = (p: Partial<typeof state>) => { const n = { ...state, ...p }; setState(n); try { localStorage.setItem(ASSET_KEY, JSON.stringify(n)); } catch { /* ok */ } };
  const [hover, setHover] = useState<number>();
  const points = [primo, ...rows.map((r) => r.balances)];
  const labels = ['Primo', ...months.map((m) => mLabel(m, withYear))];
  const full = ['primo', ...months.map((m) => `ultimo ${mLabel(m, true)}`)];
  const assets = posts.filter((p) => p.side === 'asset' || points.some((b) => (b.get(p.ref) ?? 0) > 0));
  const peak = (ref: string) => Math.max(0, ...points.map((b) => b.get(ref) ?? 0));
  const sorted = assets.filter((p) => peak(p.ref) > 0).sort((a, b) => peak(b.ref) - peak(a.ref));
  if (sorted.length === 0) return null;
  const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)'];
  const own = sorted.length > STACK_MAX ? sorted.slice(0, STACK_MAX - 1) : sorted;
  const rest = sorted.slice(own.length);
  const val = (b: Map<string, number>, ref: string) => Math.max(0, b.get(ref) ?? 0);
  const layers = [
    ...own.map((p, i) => ({ key: p.ref, label: p.label, color: COLORS[i], values: points.map((b) => val(b, p.ref)) })),
    ...(rest.length ? [{ key: 'rest', label: `Andre (${rest.length})`, color: 'var(--series-other)', values: points.map((b) => rest.reduce((a, p) => a + val(b, p.ref), 0)) }] : []),
  ];
  const totals = points.map((_, i) => layers.reduce((a, l) => a + l.values[i], 0));
  const shown = (l: (typeof layers)[number], i: number) => (state.share ? (totals[i] ? l.values[i] / totals[i] : 0) : l.values[i]);
  // Kun poster, der er aktiver i perioden (fx et overtrukket kort) – ikke lån.
  const negatives = (i: number) => sorted.filter((p) => (points[i].get(p.ref) ?? 0) < 0);

  const tk = state.share ? [0, 0.25, 0.5, 0.75, 1] : ticks(0, Math.max(1, ...totals));
  const y1 = tk[tk.length - 1];
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
  const y = (v: number) => PAD.t + ih - (v / (y1 || 1)) * ih;
  const n = points.length;
  const x = (i: number) => PAD.l + (n === 1 ? iw / 2 : (iw * i) / (n - 1));
  // Lagene stables nedefra: den største post nederst.
  const acc = points.map(() => 0);
  const areas = layers.map((l) => {
    const lo = acc.slice();
    points.forEach((_, i) => { acc[i] += shown(l, i); });
    const top = points.map((_, i) => `${x(i)},${y(acc[i])}`);
    const bottom = points.map((_, i) => `${x(i)},${y(lo[i])}`).reverse();
    return { ...l, d: `M${top.join(' L')} L${bottom.join(' L')} Z` };
  });
  const fmt = (v: number) => (state.share ? `${Math.round(v * 100)} %` : krs(v));
  const pct = (v: number, i: number) => (totals[i] ? `${Math.round((v / totals[i]) * 100)} %` : '–');
  const tipLeft = hover === undefined ? 0 : Math.min(85, Math.max(15, (x(hover) / W) * 100));
  return (
    <div className="asset-stack">
      <div className="row" style={{ alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
        <h3 className="viz-title grow asset-stack-title">Fordelingen af dine aktiver gennem perioden</h3>
        <div className="seg" role="radiogroup" aria-label="Vis som">
          <button role="radio" aria-checked={!state.share} className={!state.share ? 'on plain' : ''} onClick={() => set({ share: false })}>Beløb</button>
          <button role="radio" aria-checked={!!state.share} className={state.share ? 'on plain' : ''} onClick={() => set({ share: true })}>Andel</button>
        </div>
        <button className="btn sm ghost" onClick={() => set({ table: !state.table })}>{state.table ? 'Vis som graf' : 'Vis som tabel'}</button>
      </div>
      <div className="viz-legend">{layers.slice().reverse().map((l) => <span key={l.key}><i style={{ background: l.color }} />{l.label}</span>)}<span className="muted">· aktiver i alt ultimo {kr(totals[n - 1])}</span></div>
      {state.table ? (
        <div className="table-wrap">
          <table className="small viz-table">
            <thead><tr><th>Post</th>{labels.map((m) => <th key={m} className="num">{m}</th>)}</tr></thead>
            <tbody>
              {layers.map((l) => <tr key={l.key}><td><i className="viz-swatch" style={{ background: l.color }} />{l.label}</td>{l.values.map((v, i) => <td key={i} className="num">{state.share ? pct(v, i) : v ? krs(v) : '–'}</td>)}</tr>)}
              <tr><td><b>I alt</b></td>{totals.map((v, i) => <td key={i} className="num"><b>{krs(v)}</b></td>)}</tr>
            </tbody>
          </table>
        </div>
      ) : (
        <div className="viz-wrap" onMouseLeave={() => setHover(undefined)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="viz" role="img" aria-label={`Aktiver fordelt på ${layers.map((l) => l.label).join(', ')}`}>
            {tk.map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className={v === 0 ? 'viz-zero' : 'viz-grid'} />
                <text x={PAD.l - 6} y={y(v) + 4} className="viz-tick" textAnchor="end">{fmt(v)}</text>
              </g>
            ))}
            {areas.map((a) => <path key={a.key} d={a.d} fill={a.color} className="viz-area" />)}
            {hover !== undefined && <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} className="viz-cross strong" />}
            {labels.map((m, i) => {
              const every = Math.ceil(n / 13);
              const w = n === 1 ? iw : iw / (n - 1);
              return (
                <g key={m}>
                  {(i % every === 0 || i === n - 1) && <text x={x(i)} y={H - 8} className="viz-tick" textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{m}</text>}
                  <rect x={x(i) - w / 2} y={PAD.t} width={w} height={ih} fill="transparent" tabIndex={0} aria-label={full[i]} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} />
                </g>
              );
            })}
          </svg>
          {hover !== undefined && (
            <div className="viz-tip" style={{ left: `${tipLeft}%` }}>
              <div className="viz-tip-title">{full[hover][0].toUpperCase() + full[hover].slice(1)}</div>
              {layers.slice().reverse().filter((l) => l.values[hover] > 0).map((l) => (
                <div key={l.key} className="viz-tip-row"><span><i style={{ background: l.color }} />{l.label}</span><b>{kr(l.values[hover])}</b><span className="muted">{pct(l.values[hover], hover)}</span></div>
              ))}
              <div className="viz-tip-row sep"><span>Aktiver i alt</span><b>{kr(totals[hover])}</b></div>
              {negatives(hover).length > 0 && <div className="viz-tip-hint">Negativ saldo tæller som 0: {negatives(hover).map((p) => p.label).join(', ')}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const TREND_KEY = 'finstate:ui:trend';
const MAX_SERIES = 6;
const TREND_COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)'];
const sgn = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${kr(Math.abs(v))}`;

/**
 * Følg en eller flere kategorier måned for måned: + = penge ind, − = penge ud. Underkategorierne kan vises hver for sig.
 * Valget huskes i browseren.
 */
function CategoryTrend({ period, months, withYear, defaultIds, onSelect }: { period: Period; months: string[]; withYear: boolean; defaultIds: string[]; onSelect: (month: string) => void }) {
  const setDetail = onSelect;
  const e = useEngine();
  const cats = e.data.categories;
  const [state, setState] = useState<{ ids: string[]; split: boolean; table: boolean; combined: boolean }>(() => {
    try { const v = JSON.parse(localStorage.getItem(TREND_KEY) ?? ''); if (Array.isArray(v.ids)) return { table: false, split: false, combined: false, ...v }; } catch { /* intet gemt */ }
    return { ids: defaultIds, split: false, table: false, combined: false };
  });
  const set = (patch: Partial<typeof state>) => setState((s) => {
    const n = { ...s, ...patch };
    try { localStorage.setItem(TREND_KEY, JSON.stringify(n)); } catch { /* ok */ }
    return n;
  });
  const ids = state.ids.filter((id) => cats.some((c) => c.id === id));
  const hasKids = ids.some((id) => cats.some((c) => c.parentId === id));
  const all = useMemo(() => categoryTrend(cats, e.ledger, period, ids, state.split).series, [cats, e.ledger, period, ids.join(','), state.split]); // eslint-disable-line react-hooks/exhaustive-deps
  // Mange serier (fx en kategori med mange underkategorier): de største hver for sig, resten som "Øvrige".
  const sorted = all.length > MAX_SERIES ? [...all].sort((a, b) => Math.abs(b.total) - Math.abs(a.total)) : all;
  const head = sorted.slice(0, all.length > MAX_SERIES ? MAX_SERIES - 1 : MAX_SERIES);
  const rest = sorted.slice(head.length);
  const series: Series[] = [
    ...head.map((x, i) => ({ key: x.id, label: x.label, color: TREND_COLORS[i], values: x.values })),
    ...(rest.length ? [{ key: 'rest', label: `Øvrige (${rest.length})`, color: 'var(--series-other)', values: months.map((_, i) => rest.reduce((s, x) => s + x.values[i], 0)) }] : []),
  ];
  const sum = months.map((_, i) => series.reduce((s, x) => s + x.values[i], 0));
  const total = sum.reduce((a, b) => a + b, 0);
  const n = Math.max(1, months.length);
  // Lagt sammen: hvad der er tilbage (+) eller for lidt (−) hver måned – og hvad det løber op i hen over perioden.
  const combined = state.combined;
  const cum = sum.reduce<number[]>((acc, v) => [...acc, (acc[acc.length - 1] ?? 0) + v], []);
  const plusMonths = sum.filter((v) => v > 0).length;
  const worst = sum.reduce((w, v, i) => (v < sum[w] ? i : w), 0);
  const leftWord = (v: number) => (v >= 0 ? 'tilbage' : 'for lidt');

  return (
    <div className="trend">
      <div className="row" style={{ alignItems: 'baseline' }}>
        <h3 className="viz-title grow">Følg kategorier måned for måned</h3>
        {ids.length > 0 && (
          <div className="seg" role="radiogroup" aria-label="Visning">
            <button role="radio" aria-checked={!combined} className={!combined ? 'on plain' : ''} onClick={() => set({ combined: false })}>Hver for sig</button>
            <button role="radio" aria-checked={combined} className={combined ? 'on plain' : ''} onClick={() => set({ combined: true })} title="Læg kategorierne sammen – fx indtægter og udgifter – og se, hvad der er tilbage eller for lidt hver måned">Lagt sammen</button>
          </div>
        )}
        {ids.length > 0 && <button className="btn sm ghost" onClick={() => set({ table: !state.table })}>{state.table ? 'Vis som graf' : 'Vis som tabel'}</button>}
      </div>
      <div className="row trend-controls">
        {ids.map((id) => (
          <span key={id} className="link-chip">{categoryPath(cats, id)}<button aria-label={`Fjern ${categoryPath(cats, id)}`} onClick={() => set({ ids: ids.filter((x) => x !== id) })}>✕</button></span>
        ))}
        <CategoryCombo className="sm" value={undefined} onChange={(id) => { if (id && !ids.includes(id)) set({ ids: [...ids, id] }); }}
          placeholder={ids.length ? '＋ Tilføj kategori …' : 'Vælg en kategori …'} ariaLabel="Tilføj kategori at følge" />
        {hasKids && (
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={state.split} onChange={(ev) => set({ split: ev.target.checked })} /> Vis underkategorier hver for sig
          </label>
        )}
      </div>

      {!ids.length ? (
        <p className="small muted">Vælg en eller flere kategorier – fx Dagligvarer og Spisesteder – og se, hvor meget plus eller minus de giver hver måned.
          Vælg "Lagt sammen" med fx din løn og dine faste udgifter for at se, hvad der er tilbage at spare op hver måned.</p>
      ) : (<>
        {combined ? (<>
          <div className="trend-stats">
            <div className={total >= 0 ? 'ok' : 'bad'}><span>{total >= 0 ? 'Tilbage i alt' : 'For lidt i alt'}</span><b className="num">{sgn(total)}</b></div>
            <div><span>I snit pr. måned</span><b className="num">{sgn(Math.round(total / n))}</b></div>
            <div><span>Måneder med noget tilbage</span><b className="num">{plusMonths} af {months.length}</b></div>
            <div><span>{sum[worst] >= 0 ? 'Mindst tilbage' : 'Sværeste måned'}</span><b className="num">{mLabel(months[worst], withYear)} {sgn(sum[worst])}</b></div>
          </div>
          <div className="viz-legend">
            <span><i style={{ background: 'var(--type-income)' }} />Tilbage</span><span><i style={{ background: 'var(--type-expense)' }} />For lidt</span>
            <span className="muted">{series.map((x) => x.label).join(' + ')}</span>
          </div>
        </>) : (
          <div className="viz-legend">
            {series.map((x) => <span key={x.key}><i style={{ background: x.color }} />{x.label}</span>)}
            <span className="muted">I alt {sgn(total)} · i snit {sgn(Math.round(total / n))}/md.</span>
          </div>
        )}
        {state.table ? (
          <div className="table-wrap">
            <table className="small viz-table">
              <thead><tr><th>Kategori</th>{months.map((m) => <th key={m} className="num">{mLabel(m, withYear)}</th>)}<th className="num">I alt</th><th className="num">Gns./md.</th></tr></thead>
              <tbody>
                {series.map((x) => {
                  const t = x.values.reduce((a, b) => a + b, 0);
                  return (
                    <tr key={x.key}><td><i className="viz-swatch" style={{ background: x.color }} />{x.label}</td>
                      {x.values.map((v, i) => <td key={i} className={`num ${v > 0 ? 'pos' : ''}`}>{v ? sgn(v).replace(' kr', '') : '–'}</td>)}
                      <td className="num"><b>{sgn(t).replace(' kr', '')}</b></td><td className="num">{sgn(Math.round(t / n)).replace(' kr', '')}</td></tr>
                  );
                })}
                {(series.length > 1 || combined) && (
                  <tr className="sum"><td>{combined ? 'Tilbage / for lidt' : 'I alt'}</td>{sum.map((v, i) => <td key={i} className={`num ${combined ? (v >= 0 ? 'pos' : 'neg') : ''}`}>{v ? sgn(v).replace(' kr', '') : '–'}</td>)}<td className="num"><b>{sgn(total).replace(' kr', '')}</b></td><td className="num">{sgn(Math.round(total / n)).replace(' kr', '')}</td></tr>
                )}
                {combined && (
                  <tr><td className="ink2">Hidtil i perioden</td>{cum.map((v, i) => <td key={i} className={`num ${v >= 0 ? 'pos' : 'neg'}`}>{sgn(v).replace(' kr', '')}</td>)}<td /><td /></tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          combined ? (
            <MonthBars onSelect={(i) => setDetail(months[i])} months={months} withYear={withYear} mode="diverging" series={[{ key: 'sum', label: 'Tilbage eller for lidt', color: 'var(--type-income)', values: sum }]}
              tooltip={(i) => (
                <>
                  {series.map((x) => <div key={x.key} className="viz-tip-row"><span><i style={{ background: x.color }} />{x.label}</span><b>{sgn(x.values[i])}</b></div>)}
                  <div className="viz-tip-row sep"><span>{sum[i] >= 0 ? 'Tilbage' : 'For lidt'}</span><b>{sgn(sum[i])}</b></div>
                  <div className="viz-tip-row muted"><span>Hidtil i perioden</span><span>{sgn(cum[i])} {leftWord(cum[i])}</span></div>
                </>
              )} />
          ) : (
          <MonthBars onSelect={(i) => setDetail(months[i])} months={months} withYear={withYear} mode="grouped" series={series}
            tooltip={(i) => (
              <>
                {series.map((x) => <div key={x.key} className="viz-tip-row"><span><i style={{ background: x.color }} />{x.label}</span><b>{sgn(x.values[i])}</b></div>)}
                {series.length > 1 && <div className="viz-tip-row sep"><span>I alt</span><b>{sgn(sum[i])}</b></div>}
              </>
            )} />
          )
        )}
      </>)}
    </div>
  );
}
