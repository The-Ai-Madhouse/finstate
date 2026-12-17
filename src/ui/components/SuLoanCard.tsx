/**
 * SU-lån på SU-siden: gælden som post på balancen, den tilskrevne rente (regnet af Finstate) og automatisk opdeling af
 * SU-betalinger, der indeholder både SU og lån. Ingen login – alt kommer fra dine bankdata og det, du skriver.
 */
import { useMemo, useState } from 'react';
import { addAccountType } from '../../domain/accountTypes';
import { dateDa, kr } from '../../domain/format';
import { ensureInterestCategory, withSuAuto } from '../../domain/suAuto';
import { AFTER_RATE_DEFAULT, guessMonthlyLoan, interestInYear, loanPoints, loanStale, rateOn, STUDY_RATE, suPayPlan, switchDateOf, type SuLoanSettings, type SuPayKind } from '../../domain/suLoan';
import type { AppData } from '../../domain/types';
import { uid } from '../../domain/util';
import { useEngine } from '../../store/actions';
import { useStore } from '../../store/store';
import { InfoBox } from './common';

const today = () => new Date().toISOString().slice(0, 10);
const KIND_LABEL: Record<SuPayKind, string> = { su: 'Kun SU', both: 'SU + lån', loan: 'Kun lån' };
const parseKr = (s: string) => Math.round((Number(s.replace(/\s|kr\.?/g, '').replace(/\./g, '').replace(',', '.')) || 0) * 100);
const krIn = (v?: number) => (v ? (v / 100).toLocaleString('da-DK', { maximumFractionDigits: 2 }) : '');

/** Opret SU-lånet som gældspost (med rentekategori) og slå det til. */
function withLoanAccount(d: AppData): AppData {
  const t = addAccountType(d, 'Lån');
  const c = ensureInterestCategory(t.data);
  const id = uid('acc');
  const next: AppData = {
    ...c.data,
    accounts: [...c.data.accounts, { id, name: 'SU-lån', kind: 'valuation', side: 'liability', typeId: t.id, aliases: ['SU-lån'], defaultCategoryId: c.id }],
    periods: c.data.periods.map((p) => (p.accountIds && !p.accountIds.includes(id) ? { ...p, accountIds: [...p.accountIds, id] } : p)),
  };
  const su = next.su ?? { level: 'videregaaende' as const, children: 0, years: {} };
  return { ...next, su: { ...su, loan: { accountId: id, monthlyLoan: guessMonthlyLoan(next) } } };
}

export function SuLoanCard({ year }: { year: number }) {
  const e = useEngine();
  const d = e.data;
  const update = useStore((s) => s.update);
  const showTx = useStore((s) => s.showTx);
  const loan = d.su?.loan && d.accounts.some((a) => a.id === d.su!.loan!.accountId) ? d.su.loan : undefined;
  const guess = useMemo(() => guessMonthlyLoan(d), [d]);
  const [showPays, setShowPays] = useState(false);
  const [anchor, setAnchor] = useState({ date: `${year - 1}-12-31`, value: '' });

  if (!loan) {
    return (
      <div className="card">
        <h2>SU-lån</h2>
        <p className="small ink2" style={{ marginTop: 0 }}>Har du SU-lån, kan Finstate holde styr på gælden: udbetalinger af lån (også når de kommer i samme betaling som SU) bliver til gæld på din balance,
          og renten (4 % om året, mens du læser) regnes ud og lægges til hver måned. Renten tæller som renteudgift under Skat.{guess ? ` I dine SU-betalinger ser det ud til, at du låner ca. ${kr(guess)} om måneden.` : ''}</p>
        <button className="btn primary" onClick={() => update((x) => withSuAuto(withLoanAccount(x), today()).data)}>Opret SU-lån på balancen</button>
      </div>
    );
  }

  const set = (patch: Partial<SuLoanSettings>) => update((x) => withSuAuto({ ...x, su: { ...x.su!, loan: { ...x.su!.loan!, ...patch } } }, today()).data);
  const points = loanPoints(d, e.ledger, loan, today());
  const now = points[points.length - 1];
  const stale = loanStale(d, e.ledger, loan, today());
  const plan = suPayPlan(d, loan);
  const todo = plan.filter((p) => !p.done && !p.own);
  const ownDiff = plan.filter((p) => p.own);
  const yearPays = plan.filter((p) => p.tx.date.startsWith(String(year)));
  const loanYear = yearPays.reduce((a, p) => a + p.loanPart, 0);
  const sw = switchDateOf(loan);
  const anchors = d.valuations.filter((v) => v.accountId === loan.accountId && !v.auto).sort((a, b) => (a.date < b.date ? -1 : 1));

  return (
    <div className="card su-loan">
      <div className="card-head"><h2>SU-lån</h2><span className="chip">≈ beregnet af Finstate</span></div>
      <div className="viz-tiles">
        <div className="viz-tile"><div className="small ink2">Gæld {now ? `pr. ${dateDa(now.date)}` : ''}</div><div className="viz-tile-v neg">{kr(Math.abs(now?.value ?? 0))}</div><div className="small muted">{anchors.length ? `regnet videre fra din værdi pr. ${dateDa(anchors[anchors.length - 1].date)}` : 'ud fra udbetalinger og renter'}</div></div>
        <div className="viz-tile"><div className="small ink2">Renter i {year}</div><div className="viz-tile-v">{kr(interestInYear(points, year))}</div><div className="small muted">{rateOn(loan, today()).toLocaleString('da-DK')} % om året nu · tæller som renteudgift</div></div>
        <div className="viz-tile"><div className="small ink2">Lånt i {year}</div><div className="viz-tile-v">{kr(loanYear)}</div><div className="small muted">{yearPays.filter((p) => p.loanPart).length} udbetalinger med lån</div></div>
      </div>

      {(stale || todo.length > 0) && (
        <div className="banner info small tax-advice" style={{ marginTop: 10 }}>
          <div>{todo.length > 0 && <><b>{todo.length} SU-betalinger er ikke delt op endnu.</b> </>}{stale && <>Renterne er ikke regnet til og med {now ? dateDa(now.date) : 'i dag'}. </>}Nye betalinger deles op automatisk, når du importerer.</div>
          <button className="btn sm" onClick={() => update((x) => withSuAuto(x, today()).data)}>{todo.length ? `Del ${todo.length} op og regn renterne` : 'Regn renterne'}</button>
        </div>
      )}

      <div className="row" style={{ gap: 14, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }}>
        <label className="field">Du låner pr. måned (kr.)
          <input className="sm num-in" inputMode="decimal" defaultValue={krIn(loan.monthlyLoan)} placeholder={guess ? krIn(guess) : 'fx 3.500'} onBlur={(ev) => set({ monthlyLoan: parseKr(ev.target.value) || undefined })} aria-label="Lån pr. måned" />
        </label>
        {guess && guess !== loan.monthlyLoan && <button className="btn sm ghost" onClick={() => set({ monthlyLoan: guess })}>Brug forslaget: {kr(guess)}</button>}
        <label className="row small" style={{ gap: 6, paddingBottom: 8 }}><input type="checkbox" checked={!!loan.alwaysBoth} onChange={(ev) => set({ alwaysBoth: ev.target.checked || undefined })} /> Alle mine SU-betalinger indeholder lån</label>
        <label className="field">Sidste måned på uddannelsen
          <input type="month" className="sm" value={loan.studyEnd ?? ''} onChange={(ev) => set({ studyEnd: ev.target.value || undefined })} />
        </label>
        <label className="field">Rente efter uddannelsen (%)
          <input className="sm" style={{ width: 90 }} inputMode="decimal" defaultValue={String(loan.afterRate ?? AFTER_RATE_DEFAULT).replace('.', ',')} onBlur={(ev) => set({ afterRate: Number(ev.target.value.replace(',', '.')) || undefined })} />
        </label>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>
        Renten er {STUDY_RATE} % om året, mens du læser{sw ? `, og ${(loan.afterRate ?? AFTER_RATE_DEFAULT).toLocaleString('da-DK')} % fra ${dateDa(sw)}` : ''}. Den løber dag for dag og lægges til gælden hver måned (rente af renten).
      </p>

      <div style={{ marginTop: 10 }}>
        <button className="linkish small" onClick={() => setShowPays(!showPays)}>{showPays ? 'Skjul' : 'Vis'} SU-betalinger ({plan.length}){ownDiff.length ? ` · ${ownDiff.length} har du selv kategoriseret` : ''}</button>
        {showPays && (
          <table className="small su-pay-table">
            <tbody>
              {[...plan].reverse().map((p) => (
                <tr key={p.tx.id}>
                  <td>{dateDa(p.tx.date)}</td>
                  <td><button className="linkish" onClick={() => showTx(p.tx.id)}>{p.tx.text}</button></td>
                  <td className="num">{kr(p.tx.amount)}</td>
                  <td><span className={`chip ${p.kind === 'su' ? '' : 'ded-status auto'}`}>{KIND_LABEL[p.kind]}{p.loanPart && p.kind === 'both' ? ` · lån ${kr(p.loanPart)}` : ''}</span></td>
                  <td>{p.done ? <span className="pos">✓</span> : p.own
                    ? <button className="linkish" title="Du har selv kategoriseret den – tryk for at dele den op som foreslået" onClick={() => update((x) => withSuAuto(x, today(), new Set([p.tx.id])).data)}>Brug forslaget</button>
                    : <span className="muted">venter</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <h3 className="md-h" style={{ marginTop: 16 }}>Restgæld fra årsopgørelsen (facit)</h3>
      <p className="small muted" style={{ marginTop: 2 }}>Skriv restgælden fra din årsopgørelse for studiegæld (borger.dk) – så regner Finstate videre fra den, og forskellen til skønnet forsvinder.</p>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="field">Dato<input type="date" className="sm" value={anchor.date} onChange={(ev) => setAnchor({ ...anchor, date: ev.target.value })} /></label>
        <label className="field">Restgæld (kr.)<input className="sm num-in" inputMode="decimal" value={anchor.value} placeholder="fx 48.210" onChange={(ev) => setAnchor({ ...anchor, value: ev.target.value })} /></label>
        <button className="btn sm" disabled={!anchor.date || !parseKr(anchor.value)} onClick={() => {
          const value = -Math.abs(parseKr(anchor.value));
          update((x) => withSuAuto({ ...x, valuations: [...x.valuations.filter((v) => !(v.accountId === loan.accountId && v.date === anchor.date)), { id: uid('val'), accountId: loan.accountId, date: anchor.date, value, adjustments: [], note: 'Årsopgørelse for studiegæld' }] }, today()).data);
          setAnchor({ ...anchor, value: '' });
        }}>Gem</button>
        {anchors.map((a) => <span key={a.id} className="chip">{dateDa(a.date)}: {kr(Math.abs(a.value))}</span>)}
      </div>

      <InfoBox label="Læs mere om SU-lånet">
        Finstate kan ikke hente data fra minSU eller Udbetaling Danmark (der er ingen adgang uden dit MitID), så lånet bygges op af dine bankdata: hver SU-betaling deles i SU (indtægt) og lån (gæld) ud fra det faste beløb, du låner pr. måned –
        betalinger, der ligner "SU + lån", får lånedelen trukket fra; betalinger på lånebeløbet alene er kun lån. Afdrag til Udbetaling Danmark trækkes fra gælden.
        Renten regnes dag for dag og tilskrives hver måned: {STUDY_RATE} % om året under uddannelsen, og efter uddannelsen diskontoen + højst 1 % (i dag {AFTER_RATE_DEFAULT.toLocaleString('da-DK')} %) – fra 1. januar året efter, du er færdig.
        Renten er en renteudgift (negativ kapitalindkomst) og giver fradrag under Skat. Udbetaling Danmarks årsopgørelse er facit – skriv restgælden her, så retter Finstate sig efter den.
      </InfoBox>
    </div>
  );
}
