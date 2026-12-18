import { isValuationAny } from '../../domain/accountTypes';
import { withSuAuto } from '../../domain/suAuto';
import { useState } from 'react';
import { accountHint, buildTxs, decodeBytes, guessMapping, isBrokerSheet, isCompleteMapping, parseCsv, type ParsedSheet } from '../../domain/csv';
import { suggestCategory, withAccountInPeriods } from '../../domain/accountTypes';
import { normalizeText } from '../../domain/normalize';
import { uid } from '../../domain/util';
import type { Rule } from '../../domain/types';
import { slug } from '../../domain/defaults';
import { kr } from '../../domain/format';
import { orderChain } from '../../domain/reconcile';
import type { ColumnMapping } from '../../domain/types';
import { useEngine } from '../../store/actions';
import { useStore } from '../../store/store';
import { usePeriod } from '../../store/actions';
import { NoPeriod } from '../components/PeriodPrompt';
import { importCoverage } from '../../domain/engine';
import { importFiles, removeImport, setImportRange, type ImportFile } from '../../domain/imports';
import { dateDa } from '../../domain/format';
import { AccountSelect, Empty, Money, SearchCombo, InfoBox } from '../components/common';
import { BankCard } from '../components/BankConnect';
import { newTrades, parseBrokerTrades, tradeTxs, withBrokerTrades, withTradesAsTransfers } from '../../domain/brokerTrades';
import { resolveAll } from '../../domain/classify';
import { syncDepots } from '../depotSync';

interface Pending {
  key: string;
  fileName: string;
  sheet: ParsedSheet;
  mapping: Partial<ColumnMapping>;
  accountId?: string;
  /** Perioden filen dækker (standard: første til sidste transaktion i filen). */
  from?: string;
  to?: string;
}

export function ImportView() {
  return usePeriod() ? <ImportInner /> : <NoPeriod />;
}

/** Dækker de importerede data det aktuelle financial statement – konto for konto? */
/** "1. maj – 1. jul 2024" (og flere huller adskilt af komma). */
const gapText = (gaps: [string, string][]) => gaps.map(([f, t]) => (f === t ? dateDa(f) : `${dateDa(f).replace(/ \d{4}$/, f.slice(0, 4) === t.slice(0, 4) ? '' : ` ${f.slice(0, 4)}`)} – ${dateDa(t)}`)).join(', ');

function CoverageCard() {
  const data = useStore((s) => s.data);
  const period = usePeriod()!;
  const cov = importCoverage(data, period);
  const update = useStore((s) => s.update);
  // Manglende data er ikke nødvendigvis en fejl (fx en konto, der er lukket) – brugeren kan acceptere det.
  const setAccepted = (accountId: string, ok: boolean) =>
    update((d) => ({
      ...d,
      periods: d.periods.map((p) => {
        if (p.id !== period.id) return p;
        const rest = (p.coverageOk ?? []).filter((id) => id !== accountId);
        return { ...p, coverageOk: ok ? [...rest, accountId] : rest };
      }),
    }));
  return (
    <div className="card">
      <h2>Data til {period.name}</h2>
      <InfoBox>
        Til dette financial statement skal hver bankkonto have data fra {dateDa(period.start)} til {dateDa(period.end)} (gerne lidt før og efter).
        Kun data inden for {period.name} vises her – og huller på over en måned uden transaktioner regnes som manglende data.
      </InfoBox>
      {!cov.length ? (
        <Empty>Ingen bankkonti endnu – træk din første CSV-fil herind nedenfor, så oprettes kontoen.</Empty>
      ) : (
        <table>
          <thead><tr><th>Konto</th><th>Data i {period.name} fra</th><th>til</th><th>Dækker perioden</th></tr></thead>
          <tbody>
            {cov.map((c) => (
              <tr key={c.accountId} data-focus={`import:cover:${c.accountId}`}>
                <td>{c.name}</td>
                <td>{c.first ? dateDa(c.first) : '–'}</td>
                <td>{c.last ? dateDa(c.last) : '–'}</td>
                <td>
                  {c.coversStart && c.coversEnd ? <span className="chip user">✓ Ja</span>
                    : c.accepted ? (
                      <span className="row" style={{ gap: 6 }}>
                        <span className="chip" title="Du har markeret, at det er i orden">✓ OK ({!c.first ? 'ingen data' : `mangler ${gapText(c.gaps)}`})</span>
                        <button className="btn sm ghost" onClick={() => setAccepted(c.accountId, false)}>Fortryd</button>
                      </span>
                    ) : (
                      <span className="row" style={{ gap: 6 }}>
                        <span className="chip review">{!c.first ? `Ingen data i ${period.name}` : `Mangler ${gapText(c.gaps)}`}</span>
                        <button className="btn sm ghost" data-focus-input title="Fx hvis kontoen er lukket eller ikke har haft bevægelser – advarslen forsvinder for denne periode" onClick={() => setAccepted(c.accountId, true)}>Det er i orden</button>
                      </span>
                    )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ImportInner() {
  const data = useStore((s) => s.data);
  const [pending, setPending] = useState<Pending[]>([]);
  const [over, setOver] = useState(false);
  const [msg, setMsg] = useState<string>();

  const addFiles = async (files: FileList | File[]) => {
    const next: Pending[] = [];
    for (const f of Array.from(files)) {
      try {
        const sheet = parseCsv(decodeBytes(await f.arrayBuffer()));
        const mapping = { ...guessMapping(sheet), ...data.importProfiles[sheet.headerSignature] };
        const hint = accountHint(sheet, mapping)?.toLowerCase();
        const fname = f.name.toLowerCase();
        const banks = data.accounts.filter((a) => a.kind === 'bank' && !a.archived);
        const acc =
          (hint && banks.find((a) => [a.name, ...a.aliases].some((n) => n.toLowerCase() === hint))) ||
          (hint && banks.find((a) => [a.name, ...a.aliases].some((n) => n.length > 2 && hint.includes(n.toLowerCase())))) ||
          banks.find((a) => [a.name, ...a.aliases].some((n) => n.length > 2 && fname.includes(n.toLowerCase().split(' ').pop()!)));
        next.push({ key: `${f.name}-${f.size}-${Math.random()}`, fileName: f.name, sheet, mapping, accountId: acc?.id });
      } catch (e) {
        setMsg(`${f.name}: kunne ikke læses (${(e as Error).message})`);
      }
    }
    setPending((p) => [...p, ...next]);
  };

  return (
    <div className="stack">
      <h1>Importér bankdata</h1>
      <CoverageCard />
      <BankCard />
      <InfoBox label="Sådan henter du filen">
        Eksportér transaktioner som CSV fra netbanken for hver konto (typisk under kontoen → Eksportér). Filen læses kun her i browseren.
        Det er sikkert at importere overlappende perioder – transaktioner, der allerede findes, springes over.
      </InfoBox>
      <label
        className={`drop ${over ? 'over' : ''}`}
        data-focus="import:drop" tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (e.currentTarget.querySelector('input[type=file]') as HTMLInputElement | null)?.click(); } }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}
      >
        <input type="file" accept=".csv,.txt,text/csv" multiple hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
        <b>Træk CSV-filer hertil</b> eller klik for at vælge
        <div className="small muted">Semikolon, komma eller tabulator · UTF-8, UTF-16 (fx fra en netbroker) eller Windows-1252 · danske og engelske talformater – alt genkendes automatisk</div>
      </label>
      {msg && <div className="banner info">{msg} <span className="spacer" /><button className="btn sm ghost" onClick={() => setMsg(undefined)}>Luk</button></div>}
      {pending.map((p) => (
        <PendingCard
          key={p.key}
          p={p}
          onChange={(np) => setPending((all) => all.map((x) => (x.key === p.key ? np : x)))}
          onDone={(m) => { setMsg(m); setPending((all) => all.filter((x) => x.key !== p.key)); }}
          onCancel={() => setPending((all) => all.filter((x) => x.key !== p.key))}
        />
      ))}
      <AccountsSummary />
      <ImportedFiles />
    </div>
  );
}

const FIELDS: { k: keyof ColumnMapping; label: string; required?: boolean; help: string }[] = [
  { k: 'date', label: 'Dato', required: true, help: 'Bogføringsdato' },
  { k: 'amount', label: 'Beløb', required: true, help: 'Negativt = penge ud' },
  { k: 'balance', label: 'Saldo', help: 'Bruges til automatisk afstemning' },
  { k: 'note', label: 'Din kommentar', help: 'Gemmes som note på transaktionen' },
  { k: 'category', label: 'Bankens hovedkategori', help: 'Kun til forslag' },
  { k: 'subcategory', label: 'Bankens underkategori', help: 'Kun til forslag' },
  { k: 'accountName', label: 'Kontonavn', help: 'Vælger kontoen automatisk' },
  { k: 'fee', label: 'Kurtage/gebyr', help: 'Værdipapirhandel: kurtagen skilles fra købsprisen' },
];

function PendingCard({ p, onChange, onDone, onCancel }: { p: Pending; onChange: (p: Pending) => void; onDone: (msg: string) => void; onCancel: () => void }) {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const broker = isBrokerSheet(p.sheet);
  const periodId = useStore((s) => s.periodId);
  // Et depotnummer er et dårligt kontonavn – foreslå "Depot" og brug nummeret som genkendelse.
  const [newName, setNewName] = useState(() => {
    const h = accountHint(p.sheet, p.mapping) ?? '';
    return broker && /^\d+$/.test(h.trim()) ? 'Depot' : h;
  });
  // Opret kun værdipapir-posten og interne flytninger, hvis man selv vælger det.
  const [setupSecurities, setSetupSecurities] = useState(false);
  // Køb/salg med ISIN og antal → depotets beholdning (så depotværdien kan estimeres ud fra kurser).
  const brokerTrades = broker ? parseBrokerTrades(p.sheet) : { trades: [], skipped: [] };
  const [useHoldings, setUseHoldingsState] = useState(() => { try { return localStorage.getItem('finstate:ui:brokerHoldings') === '1'; } catch { return false; } });
  const setUseHoldings = (v: boolean) => { setUseHoldingsState(v); try { localStorage.setItem('finstate:ui:brokerHoldings', v ? '1' : '0'); } catch { /* ingen adgang */ } };
  const valuationAssets = data.accounts.filter((a) => isValuationAny(a) && a.side === 'asset' && !a.archived);
  const cashName = data.accounts.find((a) => a.id === p.accountId)?.name ?? newName;
  const [holdTarget, setHoldTarget] = useState<string | undefined>(() =>
    valuationAssets.find((a) => a.name === `${cashName} – værdipapirer`)?.id ?? (data.holdings ?? [])[0]?.accountId ?? valuationAssets.find((a) => /depot|værdipapir|aktie/i.test(a.name))?.id);
  const newSecName = `${cashName || 'Depot'} – værdipapirer`;
  const target = holdTarget ?? (setupSecurities ? 'new' : undefined);
  const freshTrades = useHoldings && target ? (target === 'new' ? brokerTrades.trades : newTrades(data, target, brokerTrades.trades)) : [];
  const complete = isCompleteMapping(p.mapping);
  const [showCols, setShowCols] = useState(!complete);
  const [showFile, setShowFile] = useState(false);
  const [showTxs, setShowTxs] = useState(true);
  const built = complete && p.accountId ? buildTxs(p.sheet, p.mapping as ColumnMapping, p.accountId) : undefined;
  const fileDates = built?.txs.map((t) => t.date).sort() ?? [];
  const fileFirst = fileDates[0];
  const fileLast = fileDates[fileDates.length - 1];
  const from = p.from ?? fileFirst;
  const to = p.to ?? fileLast;
  const rangeBad = !!from && !!to && from > to;
  // Kun transaktioner i den valgte periode importeres.
  const preview = built && { ...built, txs: built.txs.filter((t) => (!from || t.date >= from) && (!to || t.date <= to)) };
  const outside = built && preview ? built.txs.length - preview.txs.length : 0;
  const period = usePeriod();
  const existingById = new Map(data.txs.map((t) => [t.id, t]));
  const fresh = preview?.txs.filter((t) => !existingById.has(t.id)) ?? [];
  // Allerede importerede transaktioner, som filen kan give en kommentar.
  const noteFills = preview?.txs.filter((t) => t.note && existingById.has(t.id) && !existingById.get(t.id)!.note) ?? [];
  // Allerede importerede handler, hvor filen kan fortælle, hvad kurtagen var.
  const tradeFills = preview?.txs.filter((t) => t.trade && existingById.has(t.id) && !existingById.get(t.id)!.trade) ?? [];
  const trades = preview?.txs.filter((t) => t.trade).length ?? 0;
  const chain = preview ? orderChain(preview.txs) : undefined;
  const hint = accountHint(p.sheet, p.mapping);
  const useBank = data.settings.useBankCategories !== false;
  const hasBankCats = p.mapping.category !== undefined || p.mapping.subcategory !== undefined;
  const colName = (i?: number) => (i === undefined ? undefined : p.sheet.header[i] || `Kolonne ${i + 1}`);

  const setCol = (k: keyof ColumnMapping, v: string) => {
    const m = { ...p.mapping };
    if (k === 'text') m.text = v === '' ? [] : [Number(v)];
    else if (v === '') delete m[k];
    else (m as Record<string, number>)[k] = Number(v);
    onChange({ ...p, mapping: m });
  };
  const colSelect = (k: keyof ColumnMapping, value: number | undefined, optional: boolean) => (
    <SearchCombo className="sm" options={p.sheet.header.map((h, i) => ({ id: String(i), label: h || `Kolonne ${i + 1}`, hint: p.sheet.rows[0]?.[i] ? `· fx ${p.sheet.rows[0][i].slice(0, 24)}` : undefined }))}
      value={value === undefined ? undefined : String(value)} allowClear={optional ? '— bruges ikke —' : undefined} placeholder="— vælg —"
      searchPlaceholder="Søg kolonne…" ariaLabel={`Kolonne: ${k}`} emptyText="Ingen kolonne matcher" onChange={(id) => setCol(k, id ?? '')} />
  );

  // Nye transaktioner uden for det financial statement, der er åbent – advar, før de lægges ind.
  const offPeriod = period ? fresh.filter((t) => t.date < period.start || t.date > period.end) : [];
  const offSpan = offPeriod.length ? [offPeriod.map((t) => t.date).sort()[0], offPeriod.map((t) => t.date).sort().pop()!] : undefined;

  const doImport = () => {
    if (!preview || !p.accountId) return;
    if (offPeriod.length && period && !confirm(`${offPeriod.length} af de ${fresh.length} nye transaktioner ligger uden for ${period.name}, som du har åbent.\n\nImportér alligevel?`)) return;
    const notes = new Map(noteFills.map((t) => [t.id, t.note!]));
    const tradeById = new Map(tradeFills.map((t) => [t.id, t.trade!]));
    const accountId = p.accountId;
    let holdId: string | undefined;
    update((d) => {
      let next: typeof d = {
        ...d,
        txs: [...d.txs.map((t) => (notes.has(t.id) || tradeById.has(t.id)
          ? { ...t, ...(notes.has(t.id) ? { note: notes.get(t.id) } : {}), ...(tradeById.has(t.id) ? { trade: tradeById.get(t.id) } : {}) }
          : t)), ...fresh],
        imports: [...(d.imports ?? []), { id: uid('imp'), fileName: p.fileName, accountId, importedAt: new Date().toISOString(), txIds: preview.txs.map((t) => t.id), from, to }],
        importProfiles: { ...d.importProfiles, [p.sheet.headerSignature]: p.mapping as ColumnMapping },
      };
      // Har du valgt et depot til beholdningen, er det også dét, KØBT/SOLGT flytter penge til.
      if (broker && setupSecurities) next = setupDepot(next, accountId, periodId, useHoldings && target && target !== 'new' ? target : undefined);
      if (freshTrades.length && target) {
        const tid = target === 'new' ? next.accounts.find((a) => a.name === newSecName)?.id : target;
        if (tid) {
          next = withBrokerTrades(next, tid, freshTrades).data;
          holdId = tid;
          // Køb og salg skal være flytninger til depotet – ellers tæller de som afkast. Dine egne valg røres ikke.
          const loose = tradeTxs(next, resolveAll(next), tid).filter((x) => !x.ok && !x.tx.manual && !x.tx.splits?.length);
          next = withTradesAsTransfers(next, tid, loose.map((x) => x.tx.id)).data;
        }
      }
      // SU + SU-lån i samme betaling: del nye betalinger op og regn lånets renter igen.
      return withSuAuto(next, new Date().toISOString().slice(0, 10)).data;
    });
    // Find papirerne (ISIN), hent kurser og estimér depotværdien – i baggrunden, via Finstate på din computer.
    if (holdId) void syncDepots([holdId]).catch(() => {});
    const name = data.accounts.find((a) => a.id === p.accountId)?.name;
    const dup = preview.txs.length - fresh.length;
    onDone(
      `${p.fileName}: ${fresh.length} nye transaktioner importeret til ${name}` +
        (from && to ? ` for ${dateDa(from)} – ${dateDa(to)}` : '') +
        (dup ? ` (${dup} fandtes allerede)` : '') +
        (outside ? `, ${outside} uden for perioden sprunget over` : '') +
        (noteFills.length ? `, ${noteFills.length} fik din kommentar tilføjet` : '') +
        (trades ? `, ${trades} handler med kurtage fundet – kurtagen kan opdeles i Kategorisér` : '') +
        (freshTrades.length ? `, ${freshTrades.length} køb/salg lagt i depotets beholdning (kurserne hentes nu – se Værdipapirer i menuen)` : '') +
        '. Næste trin: Kategorisér.',
    );
  };

  const createAccount = () => {
    if (!newName.trim()) return;
    const id = `acc-${slug(newName)}-${Date.now().toString(36)}`;
    const aliases = hint ? [hint] : [];
    update((d) => withAccountInPeriods({ ...d, accounts: [...d.accounts, { id, name: newName.trim(), kind: 'bank', side: 'asset', aliases }] }, id, periodId));
    onChange({ ...p, accountId: id });
  };

  const detected = [
    ['Dato', colName(p.mapping.date)],
    ['Tekst', p.mapping.text?.map(colName).join(' + ')],
    ['Beløb', colName(p.mapping.amount)],
    ['Saldo', colName(p.mapping.balance)],
    ['Kommentar', colName(p.mapping.note)],
    ['Kurtage', colName(p.mapping.fee)],
  ].filter(([, v]) => v);

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="grow ellipsis keep-case">{p.fileName}</h2>
        <span className="muted small">{p.sheet.rows.length} rækker</span>
        <button className="btn sm ghost" onClick={onCancel}>Fjern</button>
      </div>

      <div className="section-label">1 · Hvilken konto er filen fra?</div>
      <div className="row" style={{ marginBottom: 16 }}>
        <AccountSelect value={p.accountId} filter={(a) => a.kind === 'bank'} onChange={(accountId) => onChange({ ...p, accountId })} />
        {p.accountId && hint && <span className="small muted">Genkendt fra kontonavnet "{hint}" i filen</span>}
        {!p.accountId && (
          <>
            <span className="muted small">eller opret ny:</span>
            <input className="sm" placeholder="Navn på ny konto" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <button className="btn sm primary" onClick={createAccount} disabled={!newName.trim()}>Opret konto</button>
            {hint && <span className="small muted">Navnet er hentet fra filen og bruges også til at genkende overførsler til kontoen</span>}
          </>
        )}
      </div>

      {broker && (
        <div className="banner info" style={{ marginBottom: 16, alignItems: 'flex-start' }}>
          <input type="checkbox" id={`depot-${p.key}`} checked={setupSecurities} style={{ marginTop: 3 }} onChange={(e) => setSetupSecurities(e.target.checked)} />
          <label htmlFor={`depot-${p.key}`} className="small">
            <b>Det ligner en depot-eksport (fx fra en netbroker).</b> Saldoen er depotets <i>kontanter</i>. Et køb af værdipapirer er ikke en udgift – pengene flytter bare til dine værdipapirer.
            <div className="ink2" style={{ marginTop: 4 }}>
              Vil du have det, så sæt kryds – så {useHoldings && target && target !== 'new' ? <>bruger jeg <b>{data.accounts.find((a) => a.id === target)?.name}</b> (depotet til beholdningen herunder)</> : <>opretter jeg aktivposten <b>"{(data.accounts.find((a) => a.id === p.accountId)?.name ?? newName) || 'Depot'} – værdipapirer"</b></>}{data.settings.rulesEnabled ? ' og regler' : ''}, så KØBT/SOLGT bogføres som
              intern flytning dertil og UDBYTTE som indtægt. Skriv depotets værdi pr. periodeslut under Aktiver & passiver – stigningen bliver så til afkast.
            </div>
          </label>
        </div>
      )}

      {broker && brokerTrades.trades.length > 0 && (
        <div className="banner info" style={{ marginBottom: 16, alignItems: 'flex-start' }}>
          <input type="checkbox" id={`hold-${p.key}`} checked={useHoldings} style={{ marginTop: 3 }} onChange={(e) => setUseHoldings(e.target.checked)} />
          <div className="small grow">
            <label htmlFor={`hold-${p.key}`}><b>Læg køb og salg i depotets beholdning</b> – filen har {brokerTrades.trades.length} handler i {new Set(brokerTrades.trades.map((t) => t.isin)).size} papirer med ISIN, antal og kurs.</label>
            <div className="ink2" style={{ marginTop: 4 }}>
              Så slår Finstate papirerne op på ISIN og henter dagskurser (via Finstate på din computer – kun hvilket papir, aldrig antal eller beløb), og depotets værdi
              <i> estimeres</i> måned for måned. De værdier, du selv taster på depotet, tæller altid i regnskabet – estimatet lægges ud imellem dem.
              Alle handler i filen bruges (også uden for perioden), så beholdningen bliver rigtig; handler, der allerede er lagt ind, springes over.
              Beholdning, kurser og grafer finder du bagefter under <button className="link-btn" onClick={() => useStore.getState().goTo({ view: 'securities' })}>Værdipapirer</button>.
            </div>
            {useHoldings && (
              <div className="row" style={{ marginTop: 8, gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span>Depot:</span>
                <SearchCombo className="sm" options={[...valuationAssets.map((a) => ({ id: a.id, label: a.name })), ...(setupSecurities && !valuationAssets.some((a) => a.name === newSecName) ? [{ id: 'new', label: `${newSecName} (oprettes)` }] : [])]}
                  value={target} onChange={(id) => setHoldTarget(id === 'new' ? undefined : id)} placeholder="— vælg værdipost —" ariaLabel="Depot til beholdningen" searchPlaceholder="Søg post…" emptyText="Ingen post matcher" />
                {target ? <span className="chip user">{freshTrades.length} nye køb/salg</span> : <span className="neg">Vælg en værdipost – eller sæt kryds herover, så oprettes den.</span>}
                {brokerTrades.skipped.length > 0 && <span className="muted" title="Rækker med papir og antal, som ikke er køb eller salg – ret beholdningen selv under Kurser, hvis de ændrer antallet (fx split)">
                  Ikke medregnet: {brokerTrades.skipped.map((x) => `${x.count} × ${x.type}`).join(', ')}</span>}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="section-label">2 · Hvad står i filens kolonner?</div>
      {complete && !showCols ? (<>
        <div className="row" style={{ marginBottom: 12 }}>
          <span className="chip user">Genkendt automatisk ✓</span>
          <span className="small ink2">{detected.map(([k, v]) => `${k}: ${v}`).join(' · ')}</span>
          <button className="btn sm ghost" onClick={() => setShowCols(true)}>Ret kolonner</button>
          <button className="btn sm ghost" onClick={() => setShowFile((x) => !x)} aria-expanded={showFile}>{showFile ? 'Skjul filen ▴' : `Vis filens ${p.sheet.rows.length} rækker ▾`}</button>
        </div>
        {showFile && <FileRows sheet={p.sheet} />}
      </>) : (
        <>
          <InfoBox label="Hvad er kolonnevalget?">
            Her fortæller du kun Finstate, <b>hvilken kolonne i filen der indeholder hvad</b> – det har intet med din kategorisering at gøre.
            Det huskes til næste gang, du importerer en fil i samme format.
          </InfoBox>
          <div className="row" style={{ marginBottom: 12, alignItems: 'flex-start' }}>
            <label className="field">Tekst {colSelect('text', p.mapping.text?.[0], false)}<span className="muted">Posteringsteksten</span></label>
            {FIELDS.map((f) => (
              <label key={f.k} className="field">{f.label} {colSelect(f.k, p.mapping[f.k] as number | undefined, !f.required)}<span className="muted">{f.help}</span></label>
            ))}
          </div>
          <FileRows sheet={p.sheet} />
        </>
      )}

      {hasBankCats && (
        <div className="banner info" style={{ marginBottom: 16, alignItems: 'flex-start' }}>
          <input type="checkbox" id={`bank-${p.key}`} checked={useBank} style={{ marginTop: 3 }}
            onChange={(e) => update((d) => ({ ...d, settings: { ...d.settings, useBankCategories: e.target.checked } }))} />
          <label htmlFor={`bank-${p.key}`} className="small">
            <b>Brug bankens kategorier som forslag</b> ({colName(p.mapping.category)}{p.mapping.subcategory !== undefined ? ` › ${colName(p.mapping.subcategory)}` : ''})
            <div className="ink2">
              Du kategoriserer altid selv i <b>dit eget kategoritræ</b> i næste trin. Bankens kategori bruges højst til at foreslå noget, som du godkender eller retter.
              Slå den fra, hvis du hellere vil starte helt fra bunden. Kan ændres når som helst.
            </div>
          </label>
        </div>
      )}

      {built && fileFirst && (
        <>
          <div className="section-label">3 · Hvilken periode dækker filen?</div>
          <div className="row" style={{ marginBottom: 16, alignItems: 'flex-end' }}>
            <label className="field">Fra<input type="date" value={from ?? ''} onChange={(e) => onChange({ ...p, from: e.target.value || undefined })} aria-label="Filen dækker fra" /></label>
            <label className="field">Til<input type="date" value={to ?? ''} onChange={(e) => onChange({ ...p, to: e.target.value || undefined })} aria-label="Filen dækker til" /></label>
            {(p.from || p.to) && <button className="btn sm ghost" onClick={() => onChange({ ...p, from: undefined, to: undefined })}>Hele filen ({dateDa(fileFirst)} – {dateDa(fileLast)})</button>}
            {period && (from !== period.start || to !== period.end) && <button className="btn sm ghost" onClick={() => onChange({ ...p, from: period.start, to: period.end })}>Hele {period.name}</button>}
            <InfoBox label="Hvorfor vælge periode?">
              Vælg den periode, du eksporterede fra netbanken – også selvom der ikke var bevægelser de første eller sidste dage.
              Så ved Finstate, at dine data dækker hele perioden, og advarer ikke om manglende data. Transaktioner uden for perioden importeres ikke.
            </InfoBox>
          </div>
          {rangeBad && <div className="banner warn" style={{ marginBottom: 12 }}>"Fra" skal ligge før "Til".</div>}
        </>
      )}

      <div className="section-label">{built && fileFirst ? 4 : 3} · Importér</div>
      {!complete && <div className="banner warn">Vælg mindst dato-, tekst- og beløbskolonne.</div>}
      {offPeriod.length > 0 && period && offSpan && (
        <div className="banner warn" style={{ marginBottom: 12 }}>
          <span>⚠ <b>{offPeriod.length} af de {fresh.length} nye transaktioner ligger uden for {period.name}</b>, som du har åbent ({dateDa(offSpan[0])} – {dateDa(offSpan[1])}).
            Er det det rigtige financial statement? Skift øverst i menuen – eller importér kun {period.name}.</span>
          <span className="spacer" />
          <button className="btn sm" onClick={() => onChange({ ...p, from: period.start, to: period.end })}>Kun {period.name}</button>
        </div>
      )}
      {complete && !p.accountId && <div className="banner warn">Vælg hvilken konto filen tilhører (trin 1).</div>}
      {preview && (
        <div className="row">
          <span className="chip user">{fresh.length} nye</span>
          {preview.txs.length - fresh.length > 0 && <span className="chip">{preview.txs.length - fresh.length} findes allerede</span>}
          {noteFills.length > 0 && <span className="chip user">{noteFills.length} får din kommentar</span>}
          {trades > 0 && <span className="chip user" title="Købs-/salgspris og kurtage er fundet – i Kategorisér kan du opdele kurtagen for sig">{trades} handler med kurtage</span>}
          {outside > 0 && <span className="chip" title="Uden for den valgte periode – importeres ikke">{outside} uden for perioden</span>}
          {p.mapping.balance === undefined ? (
            <span className="chip review">Ingen saldo – kan ikke afstemmes automatisk</span>
          ) : chain && chain.breaks.length ? (
            <span className="chip review">Saldokæde brudt {chain.breaks.length}× i filen</span>
          ) : (
            <span className="chip user" title="Hver saldo = forrige saldo + beløb, så ingen transaktioner mangler">Saldokæde ✓</span>
          )}
          {preview.errors.length > 0 && <span className="chip review" title={preview.errors.slice(0, 5).map((e) => `Række ${e.row}: ${e.reason}`).join('\n')}>{preview.errors.length} rækker sprunget over</span>}
          <span className="spacer" />
          <button className="btn primary" disabled={rangeBad || (!fresh.length && !noteFills.length && !tradeFills.length && !freshTrades.length)} onClick={doImport}>
            {fresh.length ? `Importér ${fresh.length} transaktioner` : noteFills.length ? `Tilføj ${noteFills.length} kommentarer` : tradeFills.length ? `Tilføj kurtage til ${tradeFills.length} handler` : `Læg ${freshTrades.length} køb/salg i beholdningen`}
          </button>
        </div>
      )}
      {preview && preview.txs.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <button className="btn sm ghost" onClick={() => setShowTxs((x) => !x)} aria-expanded={showTxs}>
            {showTxs ? '▾' : '▸'} De {preview.txs.length} transaktioner i filen{from && to ? ` (${dateDa(from)} – ${dateDa(to)})` : ''}
          </button>
          {showTxs && (
            <div className="table-wrap import-scroll" style={{ marginTop: 6 }}>
              <table className="small">
                <thead><tr><th>Dato</th><th>Tekst</th><th className="num">Beløb</th><th className="num">Saldo</th><th>Kurtage</th><th /></tr></thead>
                <tbody>
                  {preview.txs.map((t) => (
                    <tr key={t.id} className={existingById.has(t.id) ? 'muted' : ''}>
                      <td style={{ whiteSpace: 'nowrap' }}>{dateDa(t.date)}</td>
                      <td className="ellipsis" style={{ maxWidth: 360 }} title={t.text}>{t.text}</td>
                      <td className="num"><Money v={t.amount} decimals colored /></td>
                      <td className="num">{t.balance !== undefined ? <Money v={t.balance} decimals /> : ''}</td>
                      <td className="num">{t.trade ? <Money v={t.trade.fee} decimals /> : ''}</td>
                      <td>{existingById.has(t.id) ? <span className="chip">findes</span> : <span className="chip user">ny</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Hele filen, som den står – alle rækker, med lodret scroll og faste kolonneoverskrifter. */
function FileRows({ sheet }: { sheet: ParsedSheet }) {
  return (
    <div className="table-wrap import-scroll" style={{ marginBottom: 12 }}>
      <table>
        <thead><tr><th className="muted">#</th>{sheet.header.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>
          {sheet.rows.map((r, i) => <tr key={i}><td className="small muted num">{i + 1}</td>{r.map((c, j) => <td key={j} className="small ellipsis" style={{ maxWidth: 220 }}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

function AccountsSummary() {
  const e = useEngine();
  const update = useStore((s) => s.update);
  const period = usePeriod()!;
  const banks = e.data.accounts.filter((a) => a.kind === 'bank' && (period.accountIds ? period.accountIds.includes(a.id) : !a.archived));
  const inP = (d: string) => d >= period.start && d <= period.end;
  return (
    <div className="card">
      <h2>Importerede data i {period.name}</h2>
      {!e.data.txs.length ? <Empty>Ingen transaktioner endnu.</Empty> : (
        <table>
          <thead><tr><th>Konto</th><th className="num">Transaktioner</th><th>Fra</th><th>Til</th><th className="num">Saldo</th><th>Saldokæde</th><th /></tr></thead>
          <tbody>
            {banks.map((a) => {
              const c = e.ledger.chains.get(a.id)!;
              const all = c.ordered;
              const o = all.filter((t) => inP(t.date));
              const breaks = c.breaks.filter((b) => inP(b.date));
              return (
                <tr key={a.id} data-focus={`import:summary:${a.id}`}>
                  <td>{a.name}</td>
                  <td className="num">{o.length}{all.length > o.length && <div className="small muted">{all.length} i alt</div>}</td>
                  <td>{o[0] ? dateDa(o[0].date) : '–'}</td>
                  <td>{o.length ? dateDa(o[o.length - 1].date) : '–'}</td>
                  <td className="num">{o.length && o[o.length - 1].balance !== undefined ? <Money precise v={o[o.length - 1].balance!} /> : '–'}</td>
                  <td>{!o.length ? '–' : breaks.length ? (
                    <div className="col" style={{ gap: 2 }}>
                      <span className="chip review" title="Saldoen i filen passer ikke med transaktionerne: der mangler transaktioner (eller er dubletter) lige før disse">{breaks.length} brud</span>
                      {breaks.slice(0, 5).map((b) => (
                        <button key={b.txId} className="linkish small" style={{ textAlign: 'left' }} title="Vis transaktionen, hvor saldokæden brydes" onClick={() => useStore.getState().showTx(b.txId)}>{dateDa(b.date)}: {kr(b.diff)} →</button>
                      ))}
                      {breaks.length > 5 && <span className="small muted">+ {breaks.length - 5} flere</span>}
                    </div>
                  ) : <span className="chip user">OK</span>}</td>
                  <td className="num">
                    {all.length > 0 && (
                      <button className="btn sm ghost danger" title="Sletter kontoens transaktioner i alle perioder" onClick={() => {
                        if (confirm(`Slet alle ${all.length} transaktioner på ${a.name} – i alle perioder, ikke kun ${period.name}? Dine regler bevares, men manuelle valg på disse transaktioner forsvinder.`))
                          update((d) => ({ ...d, txs: d.txs.filter((t) => t.accountId !== a.id), imports: (d.imports ?? []).filter((r) => r.accountId !== a.id) }));
                      }}>Slet</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * Depot: opret aktivposten for værdipapirerne (hvis den mangler), og lad køb/salg blive interne flytninger
 * og udbytte en indtægt. Med regler slået til oprettes regler; ellers sættes valget direkte på depotkontoens
 * transaktioner, som du ikke selv har afgjort.
 */
function setupDepot(d: import('../../domain/types').AppData, cashAccountId: string, periodId?: string, depotId?: string) {
  const cash = d.accounts.find((a) => a.id === cashAccountId);
  if (!cash) return d;
  const name = `${cash.name} – værdipapirer`;
  let sec = d.accounts.find((a) => (depotId ? a.id === depotId : a.name === name));
  const accounts = [...d.accounts];
  if (!sec) {
    sec = { id: uid('acc'), name, kind: 'valuation', side: 'asset', aliases: [], defaultCategoryId: suggestCategory(d.categories, 'asset') };
    accounts.push(sec);
  }
  const secId = sec.id;
  const want: { pattern: string; then: Rule['then'] }[] = [
    { pattern: 'købt', then: { type: 'internal', targetAccountId: sec.id } },
    { pattern: 'solgt', then: { type: 'internal', targetAccountId: sec.id } },
    { pattern: 'udbytte', then: { type: 'income', categoryId: suggestCategory(d.categories, 'asset') } },
  ];
  if (d.settings.rulesEnabled !== true) {
    const txs = d.txs.map((t) => {
      if (t.accountId !== cashAccountId || t.manual || t.splits?.length) return t;
      const n = normalizeText(t.text);
      const w = want.find((x) => n.includes(x.pattern));
      return w ? { ...t, manual: w.then } : t;
    });
    return withAccountInPeriods({ ...d, accounts, txs }, secId, periodId);
  }
  const rules = [...d.rules];
  for (const w of want) {
    if (rules.some((r) => r.pattern === w.pattern && r.accountId === cashAccountId)) continue;
    rules.push({ id: uid('rule'), pattern: w.pattern, match: 'contains', accountId: cashAccountId, then: w.then, createdAt: new Date().toISOString() });
  }
  return withAccountInPeriods({ ...d, accounts, rules }, secId, periodId);
}

/** De filer, du har importeret – med indhold, og mulighed for at fjerne en fil igen. */
function ImportedFiles() {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const [open, setOpen] = useState<string>();
  const [asking, setAsking] = useState<string>();
  const period = usePeriod()!;
  const [showOther, setShowOther] = useState(false);
  const all = importFiles(data);
  if (!all.length) return null;
  // Kun filer, der dækker noget af det aktuelle financial statement – resten kan vises.
  const relevant = (f: ImportFile) => !!f.from && !!f.to && f.from <= period.end && f.to >= period.start;
  const other = all.filter((f) => !relevant(f));
  const files = showOther ? all : all.filter(relevant);
  const accName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? '(slettet konto)';
  const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleString('da-DK', { dateStyle: 'medium', timeStyle: 'short' }); };
  return (
    <div className="card">
      <div className="card-head">
        <h2 className="grow">Importerede filer til {period.name}</h2>
        {other.length > 0 && (
          <label className="row small ink2"><input type="checkbox" checked={showOther} onChange={(ev) => setShowOther(ev.target.checked)} /> Vis også {other.length} fra andre perioder</label>
        )}
      </div>
      <InfoBox>Klik på en fil for at se indholdet. Fjerner du en fil, slettes dens transaktioner – undtagen dem, som en anden af dine filer også indeholder.</InfoBox>
      {!files.length ? <Empty>Ingen importerede filer dækker {period.name} endnu.</Empty> : (
      <table>
        <thead><tr><th>Periode</th><th>Konto</th><th>Importeret</th><th className="num">Transaktioner</th><th /></tr></thead>
        <tbody>
          {files.map((f) => [
            <tr key={f.id} className={`click ${open === f.id ? 'expanded' : ''}`} onClick={(ev) => { if (!(ev.target as HTMLElement).closest('button')) setOpen(open === f.id ? undefined : f.id); }}>
              <td style={{ maxWidth: 360 }}>
                <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                  <span className={`caret ${open === f.id ? 'open' : ''}`} aria-hidden>›</span>
                  <span className={relevant(f) ? '' : 'muted'}>{f.from ? `${dateDa(f.from)} – ${dateDa(f.to!)}` : '–'}</span>
                </div>
                <div className="small muted ellipsis file-sub" title={f.legacy ? 'Importeret før Finstate huskede filnavne' : f.fileName}>{f.fileName}</div>
              </td>
              <td>{accName(f.accountId)}</td>
              <td className="small">{when(f.importedAt)}</td>
              <td className="num">{f.txs.length}{f.onlyHere < f.txs.length && <div className="small muted">{f.txs.length - f.onlyHere} også i andre filer</div>}</td>
              <td className="num">
                {asking === f.id ? (
                  <span className="row" style={{ gap: 4, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
                    <span className="small">Slet {f.onlyHere} transaktioner{f.onlyHere ? ' og dine valg på dem' : ''}?</span>
                    <button className="btn sm" onClick={() => setAsking(undefined)}>Annullér</button>
                    <button className="btn sm danger-solid" onClick={() => { update((d) => removeImport(d, f.id)); setAsking(undefined); setOpen(undefined); }}>Fjern fil</button>
                  </span>
                ) : <button className="btn sm ghost danger" onClick={() => setAsking(f.id)}>Fjern</button>}
              </td>
            </tr>,
            open === f.id && (
              <tr key={`${f.id}-c`} className="drawer-row">
                <td colSpan={5}>
                  <div className="drawer">
                  {!f.legacy && <FileRange f={f} />}
                  <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
                    <table className="small">
                      <thead><tr><th>Dato</th><th>Tekst</th><th>Bankens kategori</th><th>Kommentar</th><th className="num">Beløb</th><th className="num">Saldo</th></tr></thead>
                      <tbody>
                        {f.txs.map((t) => (
                          <tr key={t.id}>
                            <td style={{ whiteSpace: 'nowrap' }}>{t.date}</td>
                            <td className="ellipsis" style={{ maxWidth: 340 }} title={t.text}>{t.text}</td>
                            <td className="muted">{t.bankCategory}{t.bankSubcategory ? ` › ${t.bankSubcategory}` : ''}</td>
                            <td>{t.note}{t.memo && <div className="muted">✎ {t.memo}</div>}</td>
                            <td className="num"><Money v={t.amount} decimals colored /></td>
                            <td className="num">{t.balance !== undefined ? <Money v={t.balance} decimals /> : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  </div>
                </td>
              </tr>
            ),
          ])}
        </tbody>
      </table>
      )}
    </div>
  );
}

/** Perioden en importeret fil dækker – kan rettes bagefter (bruges til at vurdere, om data dækker regnskabet). */
function FileRange({ f }: { f: ImportFile }) {
  const update = useStore((s) => s.update);
  const set = (from?: string, to?: string) => update((d) => setImportRange(d, f.id, from, to));
  return (
    <div className="row small" style={{ marginBottom: 10, alignItems: 'flex-end' }}>
      <label className="field">Filen dækker fra<input type="date" value={f.from ?? ''} onChange={(e) => set(e.target.value || undefined, f.declared ? f.to : undefined)} aria-label="Filen dækker fra" /></label>
      <label className="field">til<input type="date" value={f.to ?? ''} onChange={(e) => set(f.declared ? f.from : undefined, e.target.value || undefined)} aria-label="Filen dækker til" /></label>
      {f.declared && f.first && (f.from !== f.first || f.to !== f.last) && <button className="btn sm ghost" onClick={() => set(undefined, undefined)}>Brug transaktionernes datoer ({dateDa(f.first)} – {dateDa(f.last!)})</button>}
      <span className="muted">Datoer uden bevægelser tæller også med, når Finstate vurderer, om dine data dækker perioden.</span>
    </div>
  );
}
