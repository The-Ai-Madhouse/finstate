/**
 * SU-lån på SU-siden: gælden som post på balancen og opdeling af SU-betalinger, der indeholder både SU og lån.
 * Finstate regner ALDRIG renter selv – renten kommer kun fra dine kontoudtog og de restgælder, du skriver.
 */
import { Fragment, useMemo, useState } from 'react';
import { addAccountType, kindIn, switchKind } from '../../domain/accountTypes';
import { dateDa, kr } from '../../domain/format';
import { ensureInterestCategory, withSuAuto } from '../../domain/suAuto';
import { guessMonthlyLoan, interestAccountOf, knownDebt, statementBalanceCheck, withLoanInterestAccount, withLoanInterestSetup, suPayPlan, withLoanAccountMoved, withLoanInterestCategory, type SuLoanSettings, type SuPayKind } from '../../domain/suLoan';
import type { AppData } from '../../domain/types';
import { uid } from '../../domain/util';
import { useEngine } from '../../store/actions';
import { useStore } from '../../store/store';
import { CategoryCombo, InfoBox, SearchCombo } from './common';
import { defaultTaxSettings, kapitalIn, taxKindOf, taxKindSource } from '../../domain/tax';
import { applyStudyDebt, checkStudyDebt, matchPayouts, parseStudyDebt, removeStatement, summarizeStudyDebt, withInterestTxs, withoutInterestTxs, type StatementRecord, type StudyDebtStatement } from '../../domain/studyDebt';
import { ensureSuCategory } from '../../domain/suAuto';
import { pdfLines } from '../payslipPdf';
import { deleteFile, previewAttachment, saveFile } from '../../store/attachments';
import { viewAttachment } from './AttachmentViewer';

const today = () => new Date().toISOString().slice(0, 10);
const KIND_LABEL: Record<SuPayKind, string> = { su: 'Kun SU', both: 'SU + lån', loan: 'Kun lån' };
const parseKr = (s: string) => Math.round((Number(s.replace(/\s|kr\.?/g, '').replace(/\./g, '').replace(',', '.')) || 0) * 100);
const krIn = (v?: number) => (v ? (v / 100).toLocaleString('da-DK', { maximumFractionDigits: 2 }) : '');

/** Brug en eksisterende gældspost som SU-lån (får en rentekategori, hvis den mangler). */
function useExistingLoan(d: AppData, accountId: string): AppData {
  const c = ensureInterestCategory(d);
  const acc = c.data.accounts.find((a) => a.id === accountId);
  // Renten findes ud fra dine restgælder (kontoudtog) – så posten skal tastes selv.
  const sw = acc?.kind === 'tracked' ? switchKind(c.data, accountId, 'valuation') : c.data;
  const next: AppData = { ...sw, accounts: sw.accounts.map((a) => (a.id === accountId ? { ...a, kindByPeriod: undefined, defaultCategoryId: undefined } : a)) };
  const su = next.su ?? { level: 'videregaaende' as const, children: 0, years: {} };
  return acc ? { ...next, su: { ...su, loan: { accountId, interestCategoryId: acc.defaultCategoryId ?? c.id } } } : d;
}

/** Opret SU-lånet som gældspost (med rentekategori) og slå det til. */
function withLoanAccount(d: AppData): AppData {
  const t = addAccountType(d, 'Lån');
  const c = ensureInterestCategory(t.data);
  const id = uid('acc');
  const next: AppData = {
    ...c.data,
    accounts: [...c.data.accounts, { id, name: 'SU-lån', kind: 'valuation', side: 'liability', typeId: t.id, aliases: ['SU-lån'] }],
    periods: c.data.periods.map((p) => (p.accountIds && !p.accountIds.includes(id) ? { ...p, accountIds: [...p.accountIds, id] } : p)),
  };
  const su = next.su ?? { level: 'videregaaende' as const, children: 0, years: {} };
  return { ...next, su: { ...su, loan: { accountId: id, interestCategoryId: c.id } } };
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
        <p className="small ink2" style={{ marginTop: 0 }}>Har du SU-lån, kan Finstate holde styr på gælden: udbetalinger af lån (også når de kommer i samme betaling som SU) bliver til gæld på din balance.
          Renterne kommer fra dit kontoudtog for studiegæld (eller den restgæld, du selv skriver) – Finstate regner aldrig renter selv. Renten tæller som renteudgift under Skat.</p>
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
  const interestCat = loan.interestCategoryId ?? loanAcc?.defaultCategoryId;
  // Forskelle, Finstate ikke kan forklare med kontoudtogets renter og bankens flytninger: står uden kategori, til du afgør dem.
  const unexplained = e.ledger.postings.filter((p) => p.ref.startsWith('uncat:') && p.valuationId && d.valuations.some((v) => v.id === p.valuationId && v.accountId === loan.accountId) && p.date.startsWith(String(year))).reduce((a, p) => a + p.amount, 0);
  const set = (patch: Partial<SuLoanSettings>) => update((x) => withSuAuto({ ...x, su: { ...x.su!, loan: { ...x.su!.loan!, ...patch } } }, today()).data);
  const known = knownDebt(d, e.ledger, loan.accountId);
  const plan = suPayPlan(d, loan);
  const todo = plan.filter((p) => !p.done && !p.own);
  const ownDiff = plan.filter((p) => p.own);
  const yearPays = plan.filter((p) => p.tx.date.startsWith(String(year)));
  const loanYear = yearPays.reduce((a, p) => a + p.loanPart, 0);
  const anchors = d.valuations.filter((v) => v.accountId === loan.accountId && !v.auto).sort((a, b) => (a.date < b.date ? -1 : 1));
  const interestAcc = interestAccountOf(loan);
  const separate = interestAcc !== loan.accountId;
  const kapItems = kapitalIn(d, e.ledger, d.tax ?? defaultTaxSettings(), year).items;
  const interestYear = -kapItems.filter((x) => x.accountId === loan.accountId || x.accountId === interestAcc).reduce((a, x) => a + x.amount, 0);
  // To poster: saldoen er det, der er bogført (udbetalinger, afdrag, godkendte renter) – ingen skøn.
  const balOf = (id: string) => e.ledger.postings.reduce((a, p) => (p.ref === `acc:${id}` && p.date <= today() ? a + p.amount : a), 0);
  const lastStmtPayout = loan.statements?.length ? loan.statements[loan.statements.length - 1].lastPayout : undefined;

  return (
    <div className="card su-loan">
      <div className="card-head"><h2>SU-lån</h2><span className="chip">Kun dine egne tal – ingen beregnede renter</span></div>
      <div className="viz-tiles">
        {separate ? (
          <div className="viz-tile"><div className="small ink2">Gæld i dag (bogført)</div><div className="viz-tile-v neg">{kr(Math.abs(balOf(loan.accountId) + balOf(interestAcc)))}</div>
            <div className="small muted">hovedstol {kr(Math.abs(balOf(loan.accountId)))} + renter {kr(Math.abs(balOf(interestAcc)))}</div></div>
        ) : (
          <div className="viz-tile"><div className="small ink2">Restgæld{known.last ? ` pr. ${dateDa(known.last.date)}` : ''}</div><div className="viz-tile-v neg">{known.last ? kr(Math.abs(known.last.value)) : '–'}</div>
            <div className="small muted">{known.last ? (/kontoudtog/i.test(known.last.note ?? '') ? 'fra dit kontoudtog' : 'skrevet af dig') : 'indlæs et kontoudtog eller skriv restgælden'}{known.movedSince ? ` · ${known.movedSince < 0 ? `${kr(-known.movedSince)} udbetalt` : `${kr(known.movedSince)} afdraget`} siden` : ''}</div></div>
        )}
        <div className="viz-tile"><div className="small ink2">Renter i {year}</div><div className="viz-tile-v">{kr(interestYear)}</div><div className="small muted">fra dine kontoudtog/restgælder · tæller som renteudgift</div></div>
        <div className="viz-tile"><div className="small ink2">Lånt i {year}</div><div className="viz-tile-v">{kr(loanYear)}</div><div className="small muted">{yearPays.filter((p) => p.loanPart).length} udbetalinger med lån</div></div>
      </div>
      {unexplained !== 0 && (
        <div className="banner warn small tax-advice" style={{ marginTop: 10 }}>
          <div><b>{kr(Math.abs(unexplained))} på SU-lånet i {year} kan ikke forklares</b> af kontoudtogets renter og flytningerne i banken – typisk udbetalinger, der mangler i dine bankdata{loan.statements?.some((r) => r.interestLines?.length && !r.interestTxIds?.length) ? ', eller kontoudtogets renter, som du ikke har tilføjet endnu (se oversigten nedenfor)' : ''}. Det står uden kategori, til du selv afgør det (importér banken for perioden, eller vælg hvad det er under Aktiver &amp; passiver).</div>
          <button className="btn sm" onClick={() => useStore.getState().goTo({ view: 'balance', key: `post:${loan.accountId}:category`, ctx: { open: loan.accountId } })}>Se posten →</button>
        </div>
      )}
      {!separate && known.last && known.movedSince !== 0 && (
        <div className="banner warn small" style={{ marginTop: 10 }}>
          Renterne efter {dateDa(known.last.date)} kendes ikke endnu – Finstate regner dem ikke selv. Indlæs det næste kontoudtog (eller skriv restgælden), så kommer de med.
        </div>
      )}
      {!separate && !known.last && (
        <div className="banner info small" style={{ marginTop: 10 }}>Ingen renter endnu: indlæs dit kontoudtog for studiegæld nedenfor, eller skriv restgælden. Finstate regner aldrig renter selv.</div>
      )}

      {todo.length > 0 && loan.monthlyLoan && (
        <div className="banner info small tax-advice" style={{ marginTop: 10 }}>
          <div><b>{todo.length} SU-betalinger er ikke delt op endnu</b> efter dit lånebeløb ({kr(loan.monthlyLoan)}). Nye betalinger deles op ved import.</div>
          <button className="btn sm" onClick={() => update((x) => withSuAuto(x, today()).data)}>Del {todo.length} op</button>
        </div>
      )}

      <div className="row" style={{ gap: 14, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }}>
        <label className="field">Du låner pr. måned (kr.)
          <input className="sm num-in" inputMode="decimal" defaultValue={krIn(loan.monthlyLoan)} key={loan.monthlyLoan ?? 0} placeholder="fx 3.500" onBlur={(ev) => set({ monthlyLoan: parseKr(ev.target.value) || undefined })} aria-label="Lån pr. måned" />
        </label>
        {lastStmtPayout && lastStmtPayout !== loan.monthlyLoan && <button className="btn sm ghost" onClick={() => set({ monthlyLoan: lastStmtPayout })}>Brug beløbet fra kontoudtoget: {kr(lastStmtPayout)}</button>}
        {!lastStmtPayout && guess && guess !== loan.monthlyLoan && <button className="btn sm ghost" title="Et forslag ud fra forskellen mellem dine SU-betalinger – Finstate bruger det ikke, før du vælger det" onClick={() => set({ monthlyLoan: guess })}>Forslag ud fra dine betalinger: {kr(guess)} – brug det?</button>}
        <label className="row small" style={{ gap: 6, paddingBottom: 8 }}><input type="checkbox" checked={!!loan.alwaysBoth} onChange={(ev) => set({ alwaysBoth: ev.target.checked || undefined })} /> Alle mine SU-betalinger indeholder lån</label>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>{loan.monthlyLoan ? 'SU-betalinger deles op efter dit lånebeløb – du kan rette hver enkelt under "Vis SU-betalinger".' : 'Intet deles op, før du har valgt dit lånebeløb (eller indlæst et kontoudtog med de præcise beløb).'}</p>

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
        <label className="field">Renter bogføres på posten (gæld)
          <SearchCombo className="sm" ariaLabel="Post til renterne" searchPlaceholder="Søg post…" emptyText="Ingen post matcher"
            options={[{ id: loan.accountId, label: `Samme som hovedstolen (${loanAcc?.name ?? 'SU-lån'})` }, ...liabilities.filter((a) => a.id !== loan.accountId).map((a) => ({ id: a.id, label: a.name }))]}
            value={interestAcc}
            onChange={(id) => id && id !== interestAcc && update((x) => withSuAuto(withLoanInterestAccount(x, id), today()).data)} />
        </label>
        <label className="field">Renteudgift – kategori (til Skat)
          <CategoryCombo className="sm" primaryKind="expense" ariaLabel="Kategori til renter på SU-lån" value={interestCat}
            onChange={(id) => id && update((x) => withLoanInterestCategory(x, id))} />
        </label>
      </div>
      {separate && (() => {
        const p = d.periods.find((x) => x.start.slice(0, 4) === String(year));
        const bad = [loanAcc, d.accounts.find((a) => a.id === interestAcc)].filter((a): a is NonNullable<typeof a> => !!a && kindIn(a, p) === 'valuation');
        if (!bad.length) return null;
        return (
          <div className="banner warn small tax-advice" style={{ marginTop: 8 }}>
            <div>{bad.map((a) => a.name).join(' og ')} {bad.length > 1 ? 'tastes' : 'tastes'} selv. Med renter på en egen post skal begge poster <b>følge overførsler</b> – ellers bliver de tilføjede renter og udbetalingerne opvejet af postens egne værdier og tæller ikke.</div>
            <button className="btn sm" onClick={() => update((x) => bad.reduce((acc, a) => switchKind(acc, a.id, 'tracked'), x))}>Sæt {bad.length > 1 ? 'dem' : 'den'} til "Følger overførsler"</button>
          </div>
        );
      })()}
      <p className="small muted" style={{ margin: '6px 0 0' }}>
        {separate
          ? <>Hver rentetilskrivning lægges på <b>{d.accounts.find((a) => a.id === interestAcc)?.name}</b> (gælden stiger) og tæller som renteudgift – det giver fradrag under Skat. Kontoudtogets samlede restgæld bruges til at tjekke, at hovedstol + renter stemmer.</>
          : <>Rentetilskrivningerne lægges på hovedstolens post og tæller som renteudgift. Har du en egen post til renterne (fx "SU renter"), så vælg den.</>}
      </p>
      {interestCat && taxKindOf(d, d.tax ?? defaultTaxSettings(), interestCat) !== 'kapital' && taxKindSource(d, d.tax ?? defaultTaxSettings(), interestCat) === 'own' && (
        <p className="small neg" style={{ margin: '6px 0 0' }}>Rentekategorien har en anden skattetype end Renter – så giver renten ikke fradrag under Skat.</p>
      )}

      <h3 className="md-h" style={{ marginTop: 16 }}>Restgæld fra årsopgørelsen (facit)</h3>
      <p className="small muted" style={{ marginTop: 2 }}>Skriv restgælden fra din årsopgørelse for studiegæld (borger.dk). Forskellen mellem dine restgælder (ud over udbetalinger og afdrag) står uden kategori, til du selv vælger, hvad den er – kontoudtoget giver renterne præcist.</p>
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
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 8 }}>
        <label className="field" style={{ flex: '1 1 320px' }}>Link til siden, hvor du henter kontoudtoget
          <input className="sm" type="url" placeholder="fx https://selvbetjening.studielaan.dk/…" defaultValue={loan.statementUrl ?? ''} key={loan.statementUrl ?? ''}
            onBlur={(ev) => { const v = ev.target.value.trim(); if (v !== (loan.statementUrl ?? '')) set({ statementUrl: /^https?:\/\//i.test(v) ? v : v ? `https://${v}` : undefined }); }} aria-label="Link til kontoudtog" />
        </label>
        <a className="btn sm" href={loan.statementUrl ?? 'https://www.borger.dk/oekonomi-skat-su/SU-og-oekonomi-under-uddannelse/Studiegaeld-oversigt'} target="_blank" rel="noreferrer noopener">
          {loan.statementUrl ? 'Åbn siden ↗' : 'Studiegæld på borger.dk ↗'}
        </a>
      </div>
      <StatementImport />
      {loan.statements?.length ? <StatementList loan={loan} /> : null}

      <InfoBox label="Læs mere om SU-lånet">
        Finstate kan ikke hente data fra minSU eller Udbetaling Danmark (der er ingen adgang uden dit MitID), så lånet bygges op af dine bankdata og dine kontoudtog.
        Hver SU-betaling deles i SU (indtægt) og lån (gæld) ud fra det lånebeløb, du har valgt – eller de præcise beløb fra kontoudtoget. Afdrag til Udbetaling Danmark trækkes fra gælden.
        <b>Finstate regner aldrig renter selv.</b> Renten bogføres kun med kontoudtogets egne rentetilskrivninger. En ændring, der ikke kan forklares af dem og flytningerne i banken (fx udbetalinger, der mangler i bankdata, eller en restgæld, du selv har skrevet), står uden kategori, til du afgør den.
        Efter den seneste restgæld står der ingen renter, før du indlæser mere. Renten er en renteudgift (negativ kapitalindkomst) og giver fradrag under Skat.
      </InfoBox>
    </div>
  );
}

/** Vælg kontoudtoget (PDF) → forhåndsvisning → brug det. Opretter SU-lånet, hvis det ikke findes. */
function StatementImport() {
  const update = useStore((s) => s.update);
  const data = useStore((s) => s.data);
  const [st, setSt] = useState<{ name: string; file?: File; parsed?: StudyDebtStatement; error?: string; busy?: boolean; done?: string; recId?: string }>();
  const pick = async (f?: File) => {
    if (!f) return;
    setSt({ name: f.name, busy: true });
    try {
      const parsed = parseStudyDebt(await pdfLines(f, 20));
      if (!parsed.loans.length) setSt({ name: f.name, error: 'Kunne ikke finde posteringer – er det kontoudtoget for studiegæld (PDF)?' });
      else setSt({ name: f.name, file: f, parsed });
    } catch (e) { setSt({ name: f.name, error: `PDF'en kunne ikke læses: ${(e as Error).message}` }); }
  };
  const sum = st?.parsed ? summarizeStudyDebt(st.parsed) : undefined;
  const matched = sum ? matchPayouts(data, sum.payouts) : [];
  const apply = () => {
    if (!st?.parsed) return;
    let res: ReturnType<typeof applyStudyDebt> | undefined;
    const oldFiles: { id: string }[] = [];
    update((x) => {
      let d = x.su?.loan && x.accounts.some((a) => a.id === x.su!.loan!.accountId) ? x : withLoanAccount(x);
      const c = ensureSuCategory(d);
      d = c.data;
      const loan = d.su!.loan!;
      // Samme år importeret før: fjern den gamle import først (så erstattes den).
      const old = (loan.statements ?? []).filter((x) => x.year === st.parsed!.year && x.valuationIds);
      for (const o of old) { d = removeStatement(d, loan.accountId, o); if (o.attachment) oldFiles.push(o.attachment); }
      const ic = withLoanInterestSetup(d);
      d = ic;
      res = applyStudyDebt(d, loan.accountId, st.parsed!, c.id, st.name, d.su!.loan!.interestCategoryId, { writeAnchors: interestAccountOf(d.su!.loan!) === loan.accountId });
      const stmts = [...(loan.statements ?? []).filter((x) => x.year !== st.parsed!.year), res.record].sort((a, b) => a.year - b.year);
      // Lånebeløbet til nye betalinger vælger du selv (kontoudtogets seneste beløb vises som forslag).
      const next = { ...res.data, su: { ...res.data.su!, loan: { ...loan, statements: stmts } } };
      return withSuAuto(next, today()).data;
    });
    for (const f of oldFiles) void deleteFile(f);
    // Gem PDF'en (krypteret i datamappen), så den kan ses igen fra oversigten.
    if (res && st.file) {
      const recId = res.record.id;
      void saveFile(st.file, `Kontoudtog studiegæld ${st.parsed.year ?? ''}`.trim()).then((a) => update((x) => {
        const l = x.su?.loan;
        return l ? { ...x, su: { ...x.su!, loan: { ...l, statements: (l.statements ?? []).map((r) => (r.id === recId ? { ...r, attachment: a } : r)) } } } : x;
      })).catch((e) => alert(`PDF'en kunne ikke gemmes: ${(e as Error).message}`));
    }
    if (res) setSt({ name: st.name, recId: res.record.id, done: `Kontoudtoget er brugt: ${res.record.valuationIds.length ? `${res.record.valuationIds.length} restgælder som facit` : 'restgælden bruges til at tjekke hovedstol + renter'}, ${res.split} SU-betalinger delt op med det præcise lån.${res.unmatched.length ? ` ${res.unmatched.length} udbetalinger fandt ingen bankbetaling – ${res.record.valuationIds.length ? 'de står uden kategori (ikke som renter), til du importerer banken for perioden eller selv afgør dem' : 'så stemmer hovedstolen ikke med kontoudtoget, før du importerer banken for perioden'}.` : ''}` });
  };
  return (
    <div className="stmt-import">
      <label className="btn sm">{st?.busy ? 'Læser …' : '📄 Vælg kontoudtog (PDF)'}<input type="file" accept="application/pdf,.pdf" hidden onChange={(ev) => void pick(ev.target.files?.[0])} /></label>
      {st?.error && <div className="banner error small" style={{ marginTop: 8 }}>{st.error}</div>}
      {st?.done && <div className="banner ok small" style={{ marginTop: 8 }}>{st.done}</div>}
      {st?.recId && <InterestConfirm recId={st.recId} />}
      {sum && st?.parsed && !st.done && (
        <div className="stmt-preview">
          <div className="row small" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span><b>{st.name}</b> · kontoudtog {st.parsed.year} · {st.parsed.loans.map((l) => `${l.name} (${l.entries.length} posteringer)`).join(', ')}</span>
            {st.file && <button className="btn sm ghost" onClick={() => viewAttachment(previewAttachment(st.file!, st.name))}>📄 Vis PDF</button>}
          </div>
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
  const ledger = useEngine().ledger;
  const [open, setOpen] = useState<string>();
  const remove = (r: StatementRecord) => {
    if (!confirm(`Fjern kontoudtoget ${r.file} (${r.year})? Restgælderne fra det fjernes, og SU-betalinger, det delte op, sættes tilbage, som de var.`)) return;
    update((x) => {
      const l = x.su!.loan!;
      const d = r.valuationIds ? removeStatement(x, l.accountId, r) : x;
      return withSuAuto({ ...d, su: { ...d.su!, loan: { ...l, statements: (l.statements ?? []).filter((s) => s !== r && s.id !== r.id) } } }, today()).data;
    });
    if (r.attachment) void deleteFile(r.attachment);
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
                <td>{r.valuationIds ? <>{r.valuationIds.length ? `${r.valuationIds.length} restgælder som facit` : 'restgæld bruges til tjek'} · {r.split} SU-betalinger delt op{r.unmatched ? <span className="neg"> · {r.unmatched} udbetalinger ikke i banken</span> : ''}</> : <span className="muted">ældre import</span>}</td>
                <td>{r.checks ? (r.checks.every((c) => c.ok) ? <span className="pos">✓ Ja</span> : <button className="linkish neg" onClick={() => setOpen(open === r.id ? undefined : r.id)}>⚠ Nej – se hvorfor</button>) : '–'}
                  <div>{r.interestTxIds?.length ? <span className="muted">{r.interestTxIds.length} renter tilføjet · <button className="linkish" onClick={() => confirm(`Fjern de ${r.interestTxIds!.length} tilføjede rentetilskrivninger fra ${r.year}? Kontoudtoget bliver.`) && update((x) => removeInterestFromRecord(x, r.id))}>fjern</button></span> : r.interestLines?.length ? <button className="linkish" onClick={() => setOpen(open === `i-${r.id}` ? undefined : `i-${r.id}`)}>Tilføj renter ({r.interestLines.length})</button> : null}</div></td>
                <td className="num">
                  {r.attachment && <button className="btn sm ghost" onClick={() => viewAttachment(r.attachment!)} title="Se kontoudtoget">📄 Vis</button>}
                  <button className="btn sm ghost" onClick={() => remove(r)}>Fjern</button>
                </td>
              </tr>
              {open === r.id && r.checks && <tr><td colSpan={6}><CheckList checks={r.checks} /></td></tr>}
              {(() => {
                const c = statementBalanceCheck(ledger, loan, r.anchors);
                if (!c) return null;
                const ok = Math.abs(c.diff) <= 100;
                return <tr><td colSpan={6} className={`small ${ok ? 'pos' : 'muted'}`}>{ok ? '✓' : '•'} Din saldo pr. {dateDa(c.date)}{interestAccountOf(loan) !== loan.accountId ? ' (hovedstol + renter)' : ''}: {kr(Math.abs(c.finstate))} – kontoudtoget: {kr(Math.abs(c.statement))}{ok ? ' – stemmer' : ` – forskel ${kr(Math.abs(c.diff))}${!r.interestTxIds?.length ? ' (renterne er ikke tilføjet endnu)' : ''}`}</td></tr>;
              })()}
              {open === `i-${r.id}` && <tr><td colSpan={6}><InterestConfirm recId={r.id} /></td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Fjern de rentetilskrivninger, der er tilføjet fra kontoudtoget (kontoudtoget bliver). */
function removeInterestFromRecord(x: AppData, recId: string): AppData {
  const l = x.su!.loan!;
  const rec = l.statements?.find((s) => s.id === recId);
  if (!rec?.interestTxIds?.length) return x;
  const d = withoutInterestTxs(x, rec.interestTxIds);
  return { ...d, su: { ...d.su!, loan: { ...l, statements: (l.statements ?? []).map((s) => (s.id === recId ? { ...s, interestTxIds: undefined } : s)) } } };
}

/**
 * Efter importen: vis kontoudtogets rentetilskrivninger og spørg, om det ser rigtigt ud. Først når du godkender, bliver
 * de til transaktioner på lånet (og dermed renteudgift i regnskabet og under Skat).
 */
function InterestConfirm({ recId }: { recId: string }) {
  const update = useStore((s) => s.update);
  const loan = useStore((s) => s.data.su?.loan);
  const rec = loan?.statements?.find((x) => x.id === recId);
  if (!loan || !rec?.interestLines?.length) return null;
  const lines = rec.interestLines;
  const total = lines.reduce((a, l) => a + l.amount, 0);
  const matches = rec.totals?.interest === undefined ? undefined : Math.abs(rec.totals.interest - total) <= 1;
  const target = useStore.getState().data.accounts.find((a) => a.id === interestAccountOf(loan))?.name ?? 'SU-lånet';
  if (rec.interestTxIds?.length) return (
    <div className="banner ok small tax-advice" style={{ marginTop: 8 }}>
      <div>{rec.interestTxIds.length} rentetilskrivninger ({kr(total)}) er tilføjet som transaktioner på {target}.</div>
      <button className="btn sm ghost" onClick={() => confirm(`Fjern de ${rec.interestTxIds!.length} tilføjede rentetilskrivninger? Kontoudtoget bliver.`) && update((x) => removeInterestFromRecord(x, recId))}>Fjern renterne igen</button>
    </div>
  );
  const add = () => update((x) => {
    const l = x.su!.loan!;
    const r = withInterestTxs(x, interestAccountOf(l), lines, l.interestCategoryId);
    return { ...r.data, su: { ...r.data.su!, loan: { ...l, statements: (l.statements ?? []).map((s) => (s.id === recId ? { ...s, interestTxIds: r.ids } : s)) } } };
  });
  return (
    <div className="stmt-preview interest-confirm">
      <div className="small"><b>Rentetilskrivninger i kontoudtoget {rec.year}</b> – ser det rigtigt ud?</div>
      <table className="small stmt-table" style={{ marginTop: 6 }}>
        <tbody>
          {lines.map((l) => <tr key={l.id}><td>{dateDa(l.date)}</td><td>Rentetilskrivning {l.loan}</td><td className="num">{kr(l.amount)}</td></tr>)}
          <tr className="sum"><td colSpan={2}>I alt{matches === true ? <span className="pos"> · stemmer med "Tilskrevne renter i alt"</span> : matches === false ? <span className="neg"> · stemmer IKKE med opsummeringen ({kr(rec.totals!.interest!)})</span> : ''}</td><td className="num">{kr(total)}</td></tr>
        </tbody>
      </table>
      <p className="small muted" style={{ margin: '6px 0' }}>Tilføjer du dem, bliver hver rentetilskrivning en transaktion på {target} i rentekategorien – så kan du se dem i Kategorisér og under posten, og de tæller som renteudgift under Skat. Fjernes kontoudtoget, fjernes de igen.</p>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm primary" onClick={add}>Ja, tilføj {lines.length} rentetilskrivninger</button>
        <span className="small muted">eller lad være – så står renterne uden kategori, til du afgør dem.</span>
      </div>
    </div>
  );
}
