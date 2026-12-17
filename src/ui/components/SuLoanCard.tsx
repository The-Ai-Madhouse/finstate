/**
 * SU-lån på SU-siden: gælden som post på balancen, den tilskrevne rente (regnet af Finstate) og automatisk opdeling af
 * SU-betalinger, der indeholder både SU og lån. Ingen login – alt kommer fra dine bankdata og det, du skriver.
 */
import { Fragment, useMemo, useState } from 'react';
import { addAccountType, switchKind } from '../../domain/accountTypes';
import { dateDa, kr } from '../../domain/format';
import { ensureInterestCategory, withSuAuto } from '../../domain/suAuto';
import { AFTER_RATE_DEFAULT, guessMonthlyLoan, loanPoints, loanStale, rateOn, STUDY_RATE, suPayPlan, switchDateOf, withLoanAccountMoved, type SuLoanSettings, type SuPayKind } from '../../domain/suLoan';
import type { AppData } from '../../domain/types';
import { uid } from '../../domain/util';
import { useEngine } from '../../store/actions';
import { useStore } from '../../store/store';
import { CategoryCombo, InfoBox, SearchCombo } from './common';
import { defaultTaxSettings, kapitalIn, taxKindOf, taxKindSource } from '../../domain/tax';
import { applyStudyDebt, checkStudyDebt, matchPayouts, parseStudyDebt, removeStatement, summarizeStudyDebt, type StatementRecord, type StudyDebtStatement } from '../../domain/studyDebt';
import { ensureSuCategory } from '../../domain/suAuto';
import { pdfLines } from '../payslipPdf';

const today = () => new Date().toISOString().slice(0, 10);
const KIND_LABEL: Record<SuPayKind, string> = { su: 'Kun SU', both: 'SU + lån', loan: 'Kun lån' };
const parseKr = (s: string) => Math.round((Number(s.replace(/\s|kr\.?/g, '').replace(/\./g, '').replace(',', '.')) || 0) * 100);
const krIn = (v?: number) => (v ? (v / 100).toLocaleString('da-DK', { maximumFractionDigits: 2 }) : '');

/** Brug en eksisterende gældspost som SU-lån (får en rentekategori, hvis den mangler). */
function useExistingLoan(d: AppData, accountId: string): AppData {
  const c = ensureInterestCategory(d);
  const acc = c.data.accounts.find((a) => a.id === accountId);
  // Renten findes ud fra lånets værdier – så posten skal tastes selv (Finstate lægger værdierne ind).
  const sw = acc?.kind === 'tracked' ? switchKind(c.data, accountId, 'valuation') : c.data;
  const next: AppData = { ...sw, accounts: sw.accounts.map((a) => (a.id === accountId ? { ...a, kindByPeriod: undefined, defaultCategoryId: a.defaultCategoryId ?? c.id } : a)) };
  const su = next.su ?? { level: 'videregaaende' as const, children: 0, years: {} };
  return acc ? { ...next, su: { ...su, loan: { accountId, monthlyLoan: guessMonthlyLoan(next) } } } : d;
}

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

  const liabilities = d.accounts.filter((a) => a.side === 'liability' && a.kind !== 'bank' && !a.archived);
  if (!loan) {
    return (
      <div className="card">
        <h2>SU-lån</h2>
        <p className="small ink2" style={{ marginTop: 0 }}>Har du SU-lån, kan Finstate holde styr på gælden: udbetalinger af lån (også når de kommer i samme betaling som SU) bliver til gæld på din balance,
          og renten (4 % om året, mens du læser) regnes ud og lægges til hver måned. Renten tæller som renteudgift under Skat.{guess ? ` I dine SU-betalinger ser det ud til, at du låner ca. ${kr(guess)} om måneden.` : ''}</p>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn primary" onClick={() => update((x) => withSuAuto(withLoanAccount(x), today()).data)}>Opret SU-lån på balancen</button>
          {liabilities.length > 0 && (
            <SearchCombo className="sm" placeholder="… eller brug en eksisterende post" ariaLabel="Brug en eksisterende post som SU-lån" searchPlaceholder="Søg post…" emptyText="Ingen post matcher"
              options={liabilities.map((a) => ({ id: a.id, label: a.name }))} value={undefined}
              onChange={(id) => id && update((x) => withSuAuto(useExistingLoan(x, id), today()).data)} />
          )}
          <StatementImport />
        </div>
      </div>
    );
  }

  const loanAcc = d.accounts.find((a) => a.id === loan.accountId);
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
        <div className="viz-tile"><div className="small ink2">Renter i {year}</div><div className="viz-tile-v">{kr(-(kapitalIn(d, e.ledger, d.tax ?? defaultTaxSettings(), year).items.find((x) => x.accountId === loan.accountId)?.amount ?? 0))}</div><div className="small muted">{rateOn(loan, today()).toLocaleString('da-DK')} % om året nu · tæller som renteudgift</div></div>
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

      <h3 className="md-h" style={{ marginTop: 16 }}>Poster og kategorier</h3>
      <p className="small muted" style={{ marginTop: 2 }}>Hvor SU, lånet og renterne bogføres. Vælg dine egne, hvis du allerede har dem.</p>
      <div className="su-map">
        <label className="field">SU (indtægt)
          <CategoryCombo className="sm" primaryKind="income" ariaLabel="Kategori til SU" value={loan.suCategoryId ?? (() => { const r = ensureSuCategory(d); return r.data === d ? r.id : undefined; })()}
            onChange={(id) => id && set({ suCategoryId: id })} />
        </label>
        <label className="field">SU-lån – hovedstol (gæld)
          <SearchCombo className="sm" ariaLabel="Post til SU-lånets hovedstol" searchPlaceholder="Søg post…" emptyText="Ingen post matcher"
            options={liabilities.map((a) => ({ id: a.id, label: a.name }))} value={loan.accountId}
            onChange={(id) => id && id !== loan.accountId && confirm('Flyt SU-lånet til den valgte post? Udbetalinger, afdrag og restgælder fra kontoudtog flyttes med.') && update((x) => withSuAuto(withLoanAccountMoved(x, loan.accountId, id), today()).data)} />
        </label>
        <label className="field">Renter på SU-lån (udgift)
          <CategoryCombo className="sm" primaryKind="expense" ariaLabel="Kategori til renter på SU-lån" value={loanAcc?.defaultCategoryId}
            onChange={(id) => id && update((x) => ({ ...x, accounts: x.accounts.map((a) => (a.id === loan.accountId ? { ...a, defaultCategoryId: id } : a)) }))} />
        </label>
      </div>
      {loanAcc?.defaultCategoryId && taxKindOf(d, d.tax ?? defaultTaxSettings(), loanAcc.defaultCategoryId) !== 'kapital' && taxKindSource(d, d.tax ?? defaultTaxSettings(), loanAcc.defaultCategoryId) === 'own' && (
        <p className="small neg" style={{ margin: '6px 0 0' }}>Rentekategorien har en anden skattetype end Renter – så giver renten ikke fradrag under Skat.</p>
      )}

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
        {anchors.filter((a) => !/^Kontoudtog/.test(a.note ?? '')).map((a) => <span key={a.id} className="chip">{dateDa(a.date)}: {kr(Math.abs(a.value))}</span>)}
      </div>

      <h3 className="md-h" style={{ marginTop: 16 }}>Kontoudtog fra studiegæld</h3>
      <p className="small muted" style={{ marginTop: 2 }}>Det præcise: hent kontoudtoget på borger.dk (Din studiegæld → Kontoudtog) og gem det som PDF. Finstate læser det her på din computer og bruger restgælden ved hver rentetilskrivning og de præcise lånebeløb.</p>
      <StatementImport />
      {loan.statements?.length ? <StatementList loan={loan} /> : null}

      <InfoBox label="Læs mere om SU-lånet">
        Finstate kan ikke hente data fra minSU eller Udbetaling Danmark (der er ingen adgang uden dit MitID), så lånet bygges op af dine bankdata: hver SU-betaling deles i SU (indtægt) og lån (gæld) ud fra det faste beløb, du låner pr. måned –
        betalinger, der ligner "SU + lån", får lånedelen trukket fra; betalinger på lånebeløbet alene er kun lån. Afdrag til Udbetaling Danmark trækkes fra gælden.
        Renten regnes dag for dag og tilskrives hver måned: {STUDY_RATE} % om året under uddannelsen, og efter uddannelsen diskontoen + højst 1 % (i dag {AFTER_RATE_DEFAULT.toLocaleString('da-DK')} %) – fra 1. januar året efter, du er færdig.
        Renten er en renteudgift (negativ kapitalindkomst) og giver fradrag under Skat. Udbetaling Danmarks årsopgørelse er facit – skriv restgælden her, så retter Finstate sig efter den.
      </InfoBox>
    </div>
  );
}

/** Vælg kontoudtoget (PDF) → forhåndsvisning → brug det. Opretter SU-lånet, hvis det ikke findes. */
function StatementImport() {
  const update = useStore((s) => s.update);
  const data = useStore((s) => s.data);
  const [st, setSt] = useState<{ name: string; parsed?: StudyDebtStatement; error?: string; busy?: boolean; done?: string }>();
  const pick = async (f?: File) => {
    if (!f) return;
    setSt({ name: f.name, busy: true });
    try {
      const parsed = parseStudyDebt(await pdfLines(f, 20));
      if (!parsed.loans.length) setSt({ name: f.name, error: 'Kunne ikke finde posteringer – er det kontoudtoget for studiegæld (PDF)?' });
      else setSt({ name: f.name, parsed });
    } catch (e) { setSt({ name: f.name, error: `PDF'en kunne ikke læses: ${(e as Error).message}` }); }
  };
  const sum = st?.parsed ? summarizeStudyDebt(st.parsed) : undefined;
  const matched = sum ? matchPayouts(data, sum.payouts) : [];
  const apply = () => {
    if (!st?.parsed) return;
    let res: ReturnType<typeof applyStudyDebt> | undefined;
    update((x) => {
      let d = x.su?.loan && x.accounts.some((a) => a.id === x.su!.loan!.accountId) ? x : withLoanAccount(x);
      const c = ensureSuCategory(d);
      d = c.data;
      const loan = d.su!.loan!;
      // Samme år importeret før: fjern den gamle import først (så erstattes den).
      const old = (loan.statements ?? []).filter((x) => x.year === st.parsed!.year && x.valuationIds);
      for (const o of old) d = removeStatement(d, loan.accountId, o);
      res = applyStudyDebt(d, loan.accountId, st.parsed!, c.id, st.name);
      const stmts = [...(loan.statements ?? []).filter((x) => x.year !== st.parsed!.year), res.record].sort((a, b) => a.year - b.year);
      // Lånebeløbet pr. måned (til betalinger efter kontoudtoget): det seneste fra udtoget.
      const lastPayout = summarizeStudyDebt(st.parsed!).payouts.slice(-1)[0];
      const next = { ...res.data, su: { ...res.data.su!, loan: { ...loan, statements: stmts, monthlyLoan: lastPayout?.amount ?? loan.monthlyLoan } } };
      return withSuAuto(next, today()).data;
    });
    if (res) setSt({ name: st.name, done: `Kontoudtoget er brugt: ${res.anchors} restgælder som facit, ${res.split} SU-betalinger delt op med det præcise lån.${res.unmatched.length ? ` ${res.unmatched.length} udbetalinger fandt ingen bankbetaling – importér banken for perioden, så stemmer renten.` : ''}` });
  };
  return (
    <div className="stmt-import">
      <label className="btn sm">{st?.busy ? 'Læser …' : '📄 Vælg kontoudtog (PDF)'}<input type="file" accept="application/pdf,.pdf" hidden onChange={(ev) => void pick(ev.target.files?.[0])} /></label>
      {st?.error && <div className="banner error small" style={{ marginTop: 8 }}>{st.error}</div>}
      {st?.done && <div className="banner ok small" style={{ marginTop: 8 }}>{st.done}</div>}
      {sum && st?.parsed && !st.done && (
        <div className="stmt-preview">
          <div className="small"><b>{st.name}</b> · kontoudtog {st.parsed.year} · {st.parsed.loans.map((l) => `${l.name} (${l.entries.length} posteringer)`).join(', ')}</div>
          <div className="viz-tiles" style={{ marginTop: 8 }}>
            <div className="viz-tile"><div className="small ink2">Renter tilskrevet</div><div className="viz-tile-v">{kr(sum.interest)}</div><div className="small muted">{st.parsed.loans.flatMap((l) => l.entries).filter((e) => e.kind === 'interest').length} rentetilskrivninger{st.parsed.totals?.interestDeductible !== undefined ? ` · heraf fradragsberettiget ${kr(st.parsed.totals.interestDeductible)}` : ''}</div></div>
            <div className="viz-tile"><div className="small ink2">Udbetalt lån</div><div className="viz-tile-v">{kr(sum.payouts.reduce((a, p) => a + p.amount, 0))}</div><div className="small muted">{matched.filter((m) => m.tx).length} af {matched.length} fundet i banken</div></div>
            <div className="viz-tile"><div className="small ink2">Restgæld</div><div className="viz-tile-v neg">{kr(Math.abs(sum.last?.value ?? 0))}</div><div className="small muted">{sum.last ? `pr. ${dateDa(sum.last.date)}` : ''}</div></div>
          </div>
          <CheckList checks={checkStudyDebt(st.parsed)} />
          {st.parsed.totals?.interest !== undefined && Math.abs(st.parsed.totals.interest - sum.interest) > 100 && (
            <div className="banner warn small" style={{ marginTop: 8 }}>Opsummeringen siger {kr(st.parsed.totals.interest)} i renter, men Finstate fandt {kr(sum.interest)} i posteringerne – mangler der en side af PDF'en?</div>
          )}
          {matched.some((m) => !m.tx) && (
            <div className="banner warn small" style={{ marginTop: 8 }}>
              {matched.filter((m) => !m.tx).length} udbetalinger af lån ({matched.filter((m) => !m.tx).map((m) => dateDa(m.date)).join(', ')}) findes ikke i dine bankdata. Importér banken for perioden først –
              ellers kan Finstate ikke se, at pengene kom ind på din konto, og forskellen tæller som renter på lånet.
            </div>
          )}
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="btn sm primary" onClick={apply}>Brug kontoudtoget</button>
            <button className="btn sm ghost" onClick={() => setSt(undefined)}>Annullér</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Går udregningerne op? En linje pr. lån – med detaljer, hvis noget ikke stemmer. */
function CheckList({ checks }: { checks: StatementRecord['checks'] }) {
  return (
    <div className="stmt-checks">
      {checks.map((c) => (
        <div key={c.loan} className={`small ${c.ok ? 'pos' : 'neg'}`}>
          {c.ok ? '✓' : '⚠'} {c.loan}: {c.ok ? (c.loan === 'Opsummering' ? 'renter, nyt lån og afdrag stemmer med posteringerne' : 'restgælden går op linje for linje') : 'går ikke op'}
          {!c.ok && <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>{c.issues.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        </div>
      ))}
    </div>
  );
}

/** Oversigt over importerede kontoudtog: hvad de indeholdt, hvad Finstate gjorde – og fjern. */
function StatementList({ loan }: { loan: SuLoanSettings }) {
  const update = useStore((s) => s.update);
  const [open, setOpen] = useState<string>();
  const remove = (r: StatementRecord) => {
    if (!confirm(`Fjern kontoudtoget ${r.file} (${r.year})? Restgælderne fra det fjernes, og SU-betalinger, det delte op, sættes tilbage, som de var.`)) return;
    update((x) => {
      const l = x.su!.loan!;
      const d = r.valuationIds ? removeStatement(x, l.accountId, r) : x;
      return withSuAuto({ ...d, su: { ...d.su!, loan: { ...l, statements: (l.statements ?? []).filter((s) => s !== r && s.id !== r.id) } } }, today()).data;
    });
  };
  return (
    <div className="table-wrap" style={{ marginTop: 10 }}>
      <table className="small stmt-table">
        <thead><tr><th>Kontoudtog</th><th>Periode</th><th className="num">Renter</th><th>Det gjorde Finstate</th><th>Går op?</th><th /></tr></thead>
        <tbody>
          {(loan.statements ?? []).map((r) => (
            <Fragment key={r.id ?? `${r.year}-${r.at}`}>
              <tr>
                <td><b>{r.year}</b><div className="muted">{r.file} · {dateDa(r.at.slice(0, 10))}</div></td>
                <td>{r.from && r.to ? `${dateDa(r.from)} – ${dateDa(r.to)}` : '–'}{r.loans?.length ? <div className="muted">{r.loans.join(', ')}</div> : null}</td>
                <td className="num">{r.interest !== undefined ? kr(r.interest) : '–'}{r.interestDeductible !== undefined && <div className="muted">fradrag {kr(r.interestDeductible)}</div>}</td>
                <td>{r.valuationIds ? <>{r.valuationIds.length} restgælder som facit · {r.split} SU-betalinger delt op{r.unmatched ? <span className="neg"> · {r.unmatched} udbetalinger ikke i banken</span> : ''}</> : <span className="muted">ældre import</span>}</td>
                <td>{r.checks ? (r.checks.every((c) => c.ok) ? <span className="pos">✓ Ja</span> : <button className="linkish neg" onClick={() => setOpen(open === r.id ? undefined : r.id)}>⚠ Nej – se hvorfor</button>) : '–'}</td>
                <td className="num"><button className="btn sm ghost" onClick={() => remove(r)}>Fjern</button></td>
              </tr>
              {open === r.id && r.checks && <tr><td colSpan={6}><CheckList checks={r.checks} /></td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
