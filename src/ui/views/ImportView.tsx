import { withSuAuto } from '../../domain/suAuto';
import { useState } from 'react';
import { accountHint, buildTxs, decodeBytes, guessMapping, isBrokerSheet, isCompleteMapping, parseCsv } from '../../domain/csv';
import { withAccountInPeriods } from '../../domain/accountTypes';
import { uid } from '../../domain/util';
import { slug } from '../../domain/defaults';
import { kr } from '../../domain/format';
import { orderChain } from '../../domain/reconcile';
import type { ColumnMapping } from '../../domain/types';
import { useEngine } from '../../store/actions';
import { useStore } from '../../store/store';
import { usePeriod } from '../../store/actions';
import { NoPeriod } from '../components/PeriodPrompt';
import { importCoverage } from '../../domain/engine';
import { importFiles, removeAccountImports, removeImport, setImportRange, type ImportFile } from '../../domain/imports';
import { dateDa } from '../../domain/format';
import { AccountSelect, Empty, Money, InfoBox } from '../components/common';
import { BankCard } from '../components/BankConnect';
import { BrokerImportCard } from '../components/BrokerImport';
import { ColumnSection, type Pending } from '../components/ImportColumns';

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
        Eksportér transaktioner som CSV fra netbanken for hver konto (typisk under kontoen → Eksportér). Fra Nordnet kan du eksportere alle depoter i én fil – hvert depot får sine egne transaktioner og papirer. Filen læses kun her i browseren.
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
      {pending.map((p) => {
        // En depot-eksport kan rumme flere depoter og har sit eget kort.
        const Card = isBrokerSheet(p.sheet) && isCompleteMapping(p.mapping) ? BrokerImportCard : PendingCard;
        return (
          <Card
            key={p.key}
            p={p}
            onChange={(np) => setPending((all) => all.map((x) => (x.key === p.key ? np : x)))}
            onDone={(m) => { setMsg(m); setPending((all) => all.filter((x) => x.key !== p.key)); }}
            onCancel={() => setPending((all) => all.filter((x) => x.key !== p.key))}
          />
        );
      })}
      <AccountsSummary />
      <ImportedFiles />
    </div>
  );
}

function PendingCard({ p, onChange, onDone, onCancel }: { p: Pending; onChange: (p: Pending) => void; onDone: (msg: string) => void; onCancel: () => void }) {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const periodId = useStore((s) => s.periodId);
  const [newName, setNewName] = useState(() => accountHint(p.sheet, p.mapping) ?? '');
  const complete = isCompleteMapping(p.mapping);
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

  // Nye transaktioner uden for det financial statement, der er åbent – advar, før de lægges ind.
  const offPeriod = period ? fresh.filter((t) => t.date < period.start || t.date > period.end) : [];
  const offSpan = offPeriod.length ? [offPeriod.map((t) => t.date).sort()[0], offPeriod.map((t) => t.date).sort().pop()!] : undefined;

  const doImport = () => {
    if (!preview || !p.accountId) return;
    if (offPeriod.length && period && !confirm(`${offPeriod.length} af de ${fresh.length} nye transaktioner ligger uden for ${period.name}, som du har åbent.\n\nImportér alligevel?`)) return;
    const notes = new Map(noteFills.map((t) => [t.id, t.note!]));
    const tradeById = new Map(tradeFills.map((t) => [t.id, t.trade!]));
    const accountId = p.accountId;
    update((d) => {
      const next: typeof d = {
        ...d,
        txs: [...d.txs.map((t) => (notes.has(t.id) || tradeById.has(t.id)
          ? { ...t, ...(notes.has(t.id) ? { note: notes.get(t.id) } : {}), ...(tradeById.has(t.id) ? { trade: tradeById.get(t.id) } : {}) }
          : t)), ...fresh],
        imports: [...(d.imports ?? []), { id: uid('imp'), fileName: p.fileName, accountId, importedAt: new Date().toISOString(), txIds: preview.txs.map((t) => t.id), from, to }],
        importProfiles: { ...d.importProfiles, [p.sheet.headerSignature]: p.mapping as ColumnMapping },
      };
      // SU + SU-lån i samme betaling: del nye betalinger op og regn lånets renter igen.
      return withSuAuto(next, new Date().toISOString().slice(0, 10)).data;
    });
    const name = data.accounts.find((a) => a.id === p.accountId)?.name;
    const dup = preview.txs.length - fresh.length;
    onDone(
      `${p.fileName}: ${fresh.length} nye transaktioner importeret til ${name}` +
        (from && to ? ` for ${dateDa(from)} – ${dateDa(to)}` : '') +
        (dup ? ` (${dup} fandtes allerede)` : '') +
        (outside ? `, ${outside} uden for perioden sprunget over` : '') +
        (noteFills.length ? `, ${noteFills.length} fik din kommentar tilføjet` : '') +
        (trades ? `, ${trades} handler med kurtage fundet – kurtagen kan opdeles i Kategorisér` : '') +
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

      <ColumnSection step={2} sheet={p.sheet} mapping={p.mapping} onChange={(mapping) => onChange({ ...p, mapping })} />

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
          <button className="btn primary" disabled={rangeBad || (!fresh.length && !noteFills.length && !tradeFills.length)} onClick={doImport}>
            {fresh.length ? `Importér ${fresh.length} transaktioner` : noteFills.length ? `Tilføj ${noteFills.length} kommentarer` : `Tilføj kurtage til ${tradeFills.length} handler`}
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
                          update((d) => removeAccountImports(d, a.id));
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
