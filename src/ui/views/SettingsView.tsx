import { clientBackend, forgetChoice } from '../../store/clientStore';
import { CategoriesSettings } from './CategoriesSettings';
import { compareOptions } from '../../domain/periods';
import { deleteStatement, withNewPeriod } from '../components/PeriodPrompt';
import { useEffect, useMemo, useState } from 'react';
import { applyBackup, parseBackup } from '../../domain/backup';
import { ruleMatches } from '../../domain/classify';
import { showcaseData } from '../../domain/showcase';
import { emptyData } from '../../domain/defaults';
import { normalizeText } from '../../domain/normalize';
import { TX_TYPE_LABEL, bankKey, type Account, type Rule, type TxType } from '../../domain/types';
import { uid } from '../../domain/util';
import { deleteRule, setBankMap, upsertRule, useEngine } from '../../store/actions';
import { flushSave, useStore } from '../../store/store';
import { exportBackup } from '../backup';
import { authStatus, logout, newRecoveryCodes, type AuthStatus } from '../components/AuthGate';
import { AccountSelect, AmountInput, CategoryCombo, ClassEditor, Empty, SearchCombo, TypeSelect, InfoBox } from '../components/common';
import { KIND_LABEL, NO_TYPE, addAccountType } from '../../domain/accountTypes';

type Tab = 'accounts' | 'categories' | 'rules' | 'bank' | 'periods' | 'data';
const TABS: [Tab, string][] = [['accounts', 'Poster & typer'], ['categories', 'Kategorier'], ['rules', 'Regler'], ['bank', 'Bankkategorier'], ['periods', 'Perioder'], ['data', 'Backup & data']];

export function SettingsView() {
  const hasCategories = useStore((s) => s.data.categories.length > 0);
  // Fanen står i adresselinjen (#/settings/kategorier …), så frem/tilbage og direkte links virker.
  const linked = useStore((s) => s.settingsTab) as Tab | undefined;
  // Standardfanen vælges, når Indstillinger åbnes – og bliver stående (fx når man lige har lavet sin første kategori).
  const [fallback] = useState<Tab>(() => (hasCategories ? 'accounts' : 'categories'));
  const tab: Tab = linked ?? fallback;
  const setTab = (t: Tab) => {
    // Samme fane som den viste: ingen ny post i historikken (højst skriv fanen i adressen).
    if (t === tab) { if (!linked) useStore.getState().goTo({ view: 'settings', tab: t }, { replace: true }); return; }
    useStore.getState().setView('settings', t);
  };
  return (
    <div className="stack">
      <h1>Indstillinger</h1>
      <div className="tabs" role="tablist">
        {TABS.map(([t, l]) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{l}</button>)}
      </div>
      {tab === 'accounts' && <Accounts />}
      {tab === 'categories' && <CategoriesSettings />}
      {tab === 'rules' && <Rules />}
      {tab === 'bank' && <BankMapping />}
      {tab === 'periods' && <Periods />}
      {tab === 'data' && <DataTab />}
    </div>
  );
}

// ------------------------------------------------------------------ Konti

function Accounts() {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const setView = useStore((s) => s.setView);
  const set = (id: string, patch: Partial<Account>) => update((d) => ({ ...d, accounts: d.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
  return (
    <div className="stack">
    <AccountTypes />
    <div className="card">
      <h2>Poster – aktiver og passiver</h2>
      <div className="card-head">
        <InfoBox>
          Alle dine poster. Det er nemmest at tilføje og udfylde dem direkte i balancen – her kan du rette navne, typer og hvordan de genkendes i overførselstekster
          (fx "Min opsparing" i "Overførsel til Min opsparing").
        </InfoBox>
        <button className="btn primary" onClick={() => setView('balance')}>Åbn Aktiver & passiver →</button>
      </div>
      {!data.accounts.length ? <Empty>Ingen konti endnu. Bankkonti oprettes, når du importerer; andre poster tilføjer du i Aktiver & passiver.</Empty> : (
        <table>
          <thead><tr><th>Navn</th><th>Type</th><th>Saldo</th><th>Genkendes i overførsler som</th><th>Uforklaret ændring → / Åbningssaldo</th><th /></tr></thead>
          <tbody>
            {data.accounts.map((a) => {
              const used = data.txs.some((t) => t.accountId === a.id) || data.valuations.some((v) => v.accountId === a.id);
              return (
                <tr key={a.id} style={a.archived ? { opacity: 0.5 } : undefined}>
                  <td><input value={a.name} onChange={(ev) => set(a.id, { name: ev.target.value })} /></td>
                  <td><TypeSelect value={a.typeId} onChange={(typeId) => set(a.id, { typeId })} /></td>
                  <td className="small ink2">{KIND_LABEL[a.kind]}</td>
                  <td><AliasInput value={a.aliases} onChange={(aliases) => set(a.id, { aliases })} /></td>
                  <td>
                    {a.kind === 'tracked' ? <span className="small muted">Følger dine overførsler</span>
                      : a.kind === 'valuation'
                      ? <CategoryCombo className="sm" value={a.defaultCategoryId} allowClear="Ukategoriseret" onChange={(defaultCategoryId) => set(a.id, { defaultCategoryId })} />
                      : <AmountInput className="sm" value={a.openingBalance} placeholder="auto fra saldo" onCommit={(openingBalance) => set(a.id, { openingBalance })} ariaLabel="Åbningssaldo" />}
                  </td>
                  <td className="num" style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn sm ghost" onClick={() => set(a.id, { archived: !a.archived })}>{a.archived ? 'Genåbn' : 'Arkivér'}</button>
                    {!used && <button className="btn sm ghost danger" onClick={() => update((d) => ({ ...d, accounts: d.accounts.filter((x) => x.id !== a.id) }))}>Slet</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
    </div>
  );
}

/** Brugerens egne posttyper – ingen er foruddefinerede, og "Ingen type" findes altid. */
function AccountTypes() {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const [name, setName] = useState('');
  const used = (id: string) => data.accounts.filter((a) => a.typeId === id).length;
  const add = () => { if (name.trim()) { update((d) => addAccountType(d, name).data); setName(''); } };
  const remove = (id: string) => {
    const n = used(id);
    if (n && !confirm(`Typen bruges af ${n} poster. De får "${NO_TYPE}". Slet alligevel?`)) return;
    update((d) => ({ ...d, accountTypes: d.accountTypes.filter((t) => t.id !== id), accounts: d.accounts.map((a) => (a.typeId === id ? { ...a, typeId: undefined } : a)) }));
  };
  return (
    <div className="card">
      <h2>Posttyper</h2>
      <InfoBox>
        Dine egne labels til poster i balancen, fx "Opsparing", "Investeringer", "Lån" eller "Personer". Typen er kun et label – om saldoen følger dine overførsler
        eller tastes selv, vælger du pr. post. "{NO_TYPE}" er altid en mulighed.
      </InfoBox>
      {data.accountTypes.map((t) => (
        <div key={t.id} className="row" style={{ marginBottom: 4 }}>
          <input className="sm" value={t.name} aria-label="Typens navn"
            onChange={(ev) => update((d) => ({ ...d, accountTypes: d.accountTypes.map((x) => (x.id === t.id ? { ...x, name: ev.target.value } : x)) }))} />
          <span className="small muted">{used(t.id)} poster</span>
          <button className="btn sm ghost danger" onClick={() => remove(t.id)} aria-label={`Slet ${t.name}`}>✕</button>
        </div>
      ))}
      <div className="row" onKeyDown={(ev) => ev.key === 'Enter' && add()}>
        <input className="sm" placeholder="Ny type, fx Opsparing" value={name} onChange={(ev) => setName(ev.target.value)} aria-label="Ny type" />
        <button className="btn sm" disabled={!name.trim()} onClick={add}>+ Tilføj type</button>
      </div>
    </div>
  );
}

function AliasInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [txt, setTxt] = useState(value.join(', '));
  return <input style={{ width: '100%' }} value={txt} onChange={(ev) => setTxt(ev.target.value)} onBlur={() => onChange(txt.split(',').map((s) => s.trim()).filter(Boolean))} />;
}


// ------------------------------------------------------------------ Regler

function Rules() {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const enabled = data.settings.rulesEnabled === true;
  const [q, setQ] = useState('');
  const [test, setTest] = useState('');
  const [newRule, setNewRule] = useState<string>();
  const hits = useMemo(() => {
    const m = new Map<string, number>();
    const norm = data.txs.map((t) => [t, normalizeText(t.text)] as const);
    for (const r of data.rules) m.set(r.id, norm.filter(([t, n]) => ruleMatches(r, t, n)).length);
    return m;
  }, [data.txs, data.rules]);
  const rules = data.rules.filter((r) => !q || r.pattern.includes(q.toLowerCase())).sort((a, b) => a.pattern.localeCompare(b.pattern, 'da'));
  return (
    <div className="stack">
    <BuiltInSuggestions />
    <div className="card">
      <h2>Regler (avanceret)</h2>
      <label className="check" style={{ cursor: 'pointer' }}>
        <input type="checkbox" checked={enabled} onChange={(ev) => update((d) => ({ ...d, settings: { ...d.settings, rulesEnabled: ev.target.checked } }))} style={{ marginTop: 3 }} />
        <div className="grow">
          <div><b>Brug regler</b>{data.rules.length > 0 && <span className="chip" style={{ marginLeft: 6 }}>{data.rules.length} regler{enabled ? '' : ' (slået fra)'}</span>}</div>
          <div className="small muted">
            En regel kategoriserer automatisk alle transaktioner med en bestemt tekst – også fremtidige. Uden regler afgør du selv hver transaktion
            (med "Lignende" kan du stadig give mange den samme kategori på én gang).
          </div>
        </div>
      </label>
    </div>
    {enabled && (
    <div className="card">
      <h2>Dine regler</h2>
      <div className="card-head">
        <InfoBox>Regler matcher den <i>normaliserede</i> tekst (små bogstaver, uden datoer, numre og "Dankort-nota"). "Præcis" er sikrest; "indeholder" fanger varianter. Dine manuelle valg på enkelte transaktioner har altid forrang.</InfoBox>
        <input placeholder="Søg i regler" value={q} onChange={(ev) => setQ(ev.target.value)} />
        <button className="btn" onClick={() => { const id = uid('rule'); setNewRule(id); setQ(''); upsertRule({ id, pattern: '', match: 'contains', then: { type: 'expense' }, createdAt: new Date().toISOString() }); }}>+ Regel</button>
      </div>
      <div className="row small" style={{ marginBottom: 10 }}>
        <span className="ink2">Test normalisering:</span>
        <input className="sm" style={{ width: 280 }} placeholder="Dankort-nota Købmand Hansen 1234 13.05" value={test} onChange={(ev) => setTest(ev.target.value)} />
        {test && <code>→ "{normalizeText(test)}"</code>}
      </div>
      {!rules.length ? <Empty>Ingen regler.</Empty> : (
        <table>
          <thead><tr><th>Tekst</th><th>Match</th><th>Retning</th><th>Konto</th><th style={{ minWidth: 380 }}>Bliver til</th><th className="num">Træffere</th><th /></tr></thead>
          <tbody>{rules.map((r) => <RuleRow key={r.id} r={r} hits={hits.get(r.id) ?? 0} autoFocus={r.id === newRule} />)}</tbody>
        </table>
      )}
    </div>
    )}
  </div>
  );
}

/**
 * Alt det, Finstate selv foreslår – synligt og til/fra. Dine egne regler og valg har altid forrang,
 * og forslag skal godkendes i Kategorisér (undtagen interne overførsler, som kun flytter penge).
 */
function BuiltInSuggestions() {
  const e = useEngine();
  const update = useStore((s) => s.update);
  const st = e.data.settings;
  const count = (src: string) => [...e.resolved.values()].filter((r) => r.source === src).length;
  const set = (patch: Partial<typeof st>) => update((d) => ({ ...d, settings: { ...d.settings, ...patch } }));
  const items: { key: 'autoAlias' | 'autoPair' | 'useBankCategories'; title: string; text: string; src: string[] }[] = [
    { key: 'autoAlias', title: 'Kontonavn i teksten → Intern overførsel', text: 'Står en af dine kontis navne/genkendelsestekster i posteringen (fx "Overførsel til Min opsparing"), foreslås den som intern overførsel til den konto.', src: ['alias'] },
    { key: 'autoPair', title: 'Samme beløb ud og ind på to af dine konti → Intern overførsel', text: 'Ligner teksten en overførsel, og står samme beløb modsat på en anden af dine konti inden for få dage, parres de som én intern overførsel.', src: ['pair'] },
    { key: 'useBankCategories', title: 'Bankens kategori → forslag til din kategori', text: 'Bankens egen kategori (fx "Dagligvarer") bruges som første gæt. Det står altid som forslag, du skal godkende.', src: ['bankmap', 'bankguess'] },
  ];
  return (
    <div className="card">
      <h2>Automatiske forslag (indbygget)</h2>
      <InfoBox>
        Finstate kan selv foreslå noget. Her er <b>alt</b>, den gør automatisk – slå det fra, du ikke vil have.
        Dine egne valg og regler vinder altid.
      </InfoBox>
      {items.map((it) => {
        const on = st[it.key] !== false;
        const n = it.src.reduce((s, x) => s + count(x), 0);
        return (
          <label key={it.key} className="check" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={on} onChange={(ev) => set({ [it.key]: ev.target.checked })} style={{ marginTop: 3 }} />
            <div className="grow">
              <div><b>{it.title}</b> {on && n > 0 && <span className="chip">{n} transaktioner lige nu</span>}</div>
              <div className="small muted">{it.text}</div>
            </div>
          </label>
        );
      })}
    </div>
  );
}

function RuleRow({ r, hits, autoFocus }: { r: Rule; hits: number; autoFocus?: boolean }) {
  const [pattern, setPattern] = useState(r.pattern);
  const set = (patch: Partial<Rule>) => upsertRule({ ...r, ...patch });
  return (
    <tr>
      <td><input autoFocus={autoFocus} placeholder="tekst i posteringen" value={pattern} onChange={(ev) => setPattern(ev.target.value)} onBlur={() => set({ pattern: normalizeText(pattern) || pattern.toLowerCase() })} /></td>
      <td><select className="sm" value={r.match} onChange={(ev) => set({ match: ev.target.value as Rule['match'] })}><option value="exact">Præcis</option><option value="contains">Indeholder</option></select></td>
      <td><select className="sm" value={r.sign ?? ''} onChange={(ev) => set({ sign: (ev.target.value || undefined) as Rule['sign'] })}><option value="">Begge</option><option value="in">Ind</option><option value="out">Ud</option></select></td>
      <td><AccountSelect className="sm" value={r.accountId} onChange={(accountId) => set({ accountId })} placeholder="Alle" filter={(a) => a.kind === 'bank'} /></td>
      <td><ClassEditor compact value={r.then} amount={r.sign === 'in' ? 1 : r.sign === 'out' ? -1 : 0} onChange={(then) => set({ then })} /></td>
      <td className="num">{hits}</td>
      <td><button className="btn sm ghost danger" onClick={() => deleteRule(r.id)} aria-label="Slet regel">✕</button></td>
    </tr>
  );
}

// ------------------------------------------------------------------ Bankkategorier

function BankMapping() {
  const data = useStore((s) => s.data);
  const pairs = useMemo(() => {
    const m = new Map<string, { cat?: string; sub?: string; n: number; sample: string }>();
    for (const t of data.txs) {
      if (!t.bankCategory && !t.bankSubcategory) continue;
      const k = bankKey(t.bankCategory, t.bankSubcategory);
      const cur = m.get(k);
      if (cur) cur.n++;
      else m.set(k, { cat: t.bankCategory, sub: t.bankSubcategory, n: 1, sample: t.text });
    }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [data.txs]);
  return (
    <div className="card">
      <h2>Bankens kategorier</h2>
      <label className="row" style={{ marginBottom: 10 }}>
        <input type="checkbox" checked={data.settings.useBankCategories !== false} onChange={(ev) => useStore.getState().update((d) => ({ ...d, settings: { ...d.settings, useBankCategories: ev.target.checked } }))} />
        <b>Brug bankens kategorier som forslag</b>
        <span className="small muted">– slå fra for at kategorisere helt fra bunden (dine regler og valg påvirkes ikke)</span>
      </label>
      <InfoBox>
        Bankens egne kategorier bruges som første gæt. Map dem til dit træ én gang – resultatet vises stadig som et <i>forslag</i>, du godkender i Kategorisér.
        Kategorier der dækker over mange slags poster (fx "Overførsler") er bedst at lade stå tomme.
      </InfoBox>
      {!pairs.length ? <Empty>Ingen bankkategorier fundet i de importerede data.</Empty> : (
        <table>
          <thead><tr><th>Bankens kategori</th><th className="num">Antal</th><th>Eksempel</th><th style={{ minWidth: 400 }}>Mit gæt</th><th /></tr></thead>
          <tbody>
            {pairs.map(([k, p]) => {
              const m = data.bankMap[k];
              return (
                <tr key={k}>
                  <td>{p.cat}{p.sub ? <span className="muted"> › {p.sub}</span> : ''}</td>
                  <td className="num">{p.n}</td>
                  <td className="small muted ellipsis" style={{ maxWidth: 200 }}>{p.sample}</td>
                  <td>
                    {m ? <ClassEditor compact value={m} amount={0} onChange={(c) => setBankMap(k, { type: c.type, categoryId: c.categoryId })} />
                      : <div className="row">{(['expense', 'income', 'internal'] as TxType[]).map((t) => <button key={t} className="btn sm" onClick={() => setBankMap(k, { type: t })}>{TX_TYPE_LABEL[t]}</button>)}</div>}
                  </td>
                  <td>{m && <button className="btn sm ghost" onClick={() => setBankMap(k, undefined)}>Ryd</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Perioder

function Periods() {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const [newPeriod, setNewPeriod] = useState<string>();
  const set = (id: string, patch: Partial<(typeof data.periods)[number]>) => update((d) => ({ ...d, periods: d.periods.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  return (
    <div className="card">
      <h2>Perioder</h2>
      <InfoBox>Et financial statement er et år. Halvår vælges under Regnskab (hele året, 1. eller 2. halvår) – det er blot et udsnit af samme år. Datoerne kan rettes her, fx hvis dit regnskabsår ikke følger kalenderåret.</InfoBox>
      <table>
        <thead><tr><th>Navn</th><th>Start</th><th>Slut</th><th>Sammenlign med</th><th /></tr></thead>
        <tbody>
          {[...data.periods].sort((a, b) => (a.start < b.start ? -1 : 1)).map((p) => (
            <tr key={p.id}>
              <td><input autoFocus={p.id === newPeriod} placeholder="Navn, fx 2025" value={p.name} onChange={(ev) => set(p.id, { name: ev.target.value })} /></td>
              <td><input type="date" value={p.start} onChange={(ev) => set(p.id, { start: ev.target.value })} /></td>
              <td><input type="date" value={p.end} onChange={(ev) => set(p.id, { end: ev.target.value })} /></td>
              <td>
                <SearchCombo options={compareOptions(data, p, 'year')} value={p.compareToId}
                  allowClear="Automatisk" searchPlaceholder="Søg år eller halvår…" ariaLabel="Sammenlign med periode" onChange={(compareToId) => set(p.id, { compareToId })} />
              </td>
              <td><button className="btn sm ghost danger" onClick={() => confirm(`Er du helt sikker på, at du vil slette ${p.name}?\n\nDet fjerner perioden, dens slideshow-tekster og bekræftelsen af balancen. Det kan ikke fortrydes uden backup.\n\nDine transaktioner, kategorier, regler og værdier bevares.`) && deleteStatement(p.id)}>Slet</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn" style={{ marginTop: 12 }} onClick={() => {
        const y = new Date().getFullYear();
        const id = uid('p'); setNewPeriod(id);
        update((d) => withNewPeriod(d, { id, name: '', start: `${y}-01-01`, end: `${y}-12-31` }));
      }}>+ Periode</button>
    </div>
  );
}

// ------------------------------------------------------------------ Backup & data

function DataTab() {
  const data = useStore((s) => s.data);
  const replaceAll = useStore((s) => s.replaceAll);
  const setPeriod = useStore((s) => s.setPeriod);
  const [msg, setMsg] = useState<{ level: 'info' | 'error'; text: string }>();

  const onFile = async (f: File, mode: 'replace' | 'merge') => {
    try {
      const b = parseBackup(await f.text());
      if (mode === 'replace' && b.kind === 'full' && !confirm(`Erstat ALLE nuværende data med backuppen fra ${b.exportedAt.slice(0, 10)}?`)) return;
      replaceAll(applyBackup(data, b, mode));
      setMsg({ level: 'info', text: `${b.kind === 'full' ? 'Backup' : 'Regelpakke'} fra ${b.exportedAt.slice(0, 10)} indlæst (${mode === 'merge' ? 'flettet' : 'erstattet'}).` });
    } catch (e) {
      setMsg({ level: 'error', text: (e as Error).message });
    }
  };
  const fileBtn = (label: string, mode: 'replace' | 'merge', primary = false) => (
    <label className={`btn ${primary ? 'primary' : ''}`}>
      {label}
      <input type="file" accept=".json,application/json" hidden onChange={(ev) => { const f = ev.target.files?.[0]; if (f) onFile(f, mode); ev.target.value = ''; }} />
    </label>
  );

  return (
    <div className="stack">
      {msg && <div className={`banner ${msg.level}`}>{msg.text}</div>}
      <SecurityCard />
      <div className="grid2">
        <div className="card">
          <h2>Eksportér (ukrypteret)</h2>
          <div className="banner warn small" style={{ marginBottom: 10 }}>
            Denne fil er <b>ikke krypteret</b> og indeholder dine bankdata i klartekst. Brug hellere den krypterede backup ovenfor – og del aldrig filen.
          </div>
          <div className="row">
            <button className="btn" onClick={() => exportBackup('full')}>Fuld backup (.json)</button>
            <button className="btn" onClick={() => exportBackup('rules')}>Kun regler, kategorier & konti</button>
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>Regelpakken indeholder ingen transaktioner og kan bruges til at starte forfra eller flytte til en anden computer.</p>
        </div>
        <div className="card">
          <h2>Importér</h2>
          <p className="ink2 small" style={{ marginBottom: 12 }}><b>Flet</b> tilføjer og opdaterer på id (backuppens version vinder). <b>Erstat</b> overskriver alt med backuppen.</p>
          <div className="row">
            {fileBtn('Flet backup/regler…', 'merge', true)}
            {fileBtn('Erstat med backup…', 'replace')}
          </div>
        </div>
      </div>
      <div className="card">
        <h2>Demo & nulstilling</h2>
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn" onClick={() => {
            if (data.txs.length && !confirm('Demodata erstatter dine nuværende data. Har du taget backup?')) return;
            replaceAll(showcaseData()); setPeriod('p-2026', { replace: true }); setMsg({ level: 'info', text: 'Fiktive demodata indlæst.' });
          }}>Indlæs fiktive demodata</button>
          <button className="btn danger" onClick={() => {
            if (!confirm('Slet ALLE data i denne browser? Det kan ikke fortrydes uden backup.')) return;
            replaceAll(emptyData()); setPeriod(undefined, { replace: true }); setMsg({ level: 'info', text: 'Alle data er slettet.' });
          }}>Slet alle data</button>
          <button className="btn" onClick={() => {
            if (!confirm('Slet transaktioner, værdier og perioder, men behold konti, kategorier, regler og bankmapping?')) return;
            replaceAll({ ...emptyData(), accounts: data.accounts, categories: data.categories, rules: data.rules, bankMap: data.bankMap, importProfiles: data.importProfiles });
            setPeriod(undefined);
          }}>Start forfra – behold regler</button>
        </div>
      </div>
    </div>
  );
}

/** Sikkerhed: login, gendannelseskoder og krypteret backup. */
function SecurityCard() {
  const save = useStore((s) => s.saveStatus);
  const [st, setSt] = useState<AuthStatus>();
  const [codes, setCodes] = useState<string[]>();
  const [asking, setAsking] = useState<'all' | 'codes'>();
  useEffect(() => { authStatus().then(setSt).catch(() => {}); }, []);
  const out = async (everywhere: boolean) => { flushSave(); await logout(everywhere); location.reload(); };
  if (save.client === 'demo') {
    return (
      <div className="card">
        <h2>Sikkerhed</h2>
        <div className="small ink2">
          Dette er <b>demoen</b> (<code>npm run demo</code>): alle tal og navne er opdigtede, og de ligger kun i hukommelsen i denne fane.
          Intet gemmes, intet sendes nogen steder hen, og dine rigtige data i datamappen bliver ikke læst eller ændret. Genindlæs siden for at starte forfra.
        </div>
      </div>
    );
  }
  if (save.client) {
    const backup = async () => {
      flushSave();
      const files = await clientBackend()!.backupFiles();
      const stamp = new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify({ format: 'finstate-encrypted-backup', version: 1, createdAt: new Date().toISOString(), files })], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `finstate-${save.client === 'folder' ? 'krypteret-' : ''}backup-${stamp}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    return (
      <div className="card">
        <h2>Sikkerhed og placering</h2>
        <div className="col" style={{ gap: 10 }}>
          <div className="small ink2">
            {save.client === 'folder'
              ? <>🔒 Dine data ligger i mappen <code>{save.dir}</code> på denne computer – krypteret (AES-256) med nøglen i <code>local.key</code> i samme mappe.
                  Serveren viser kun appen og gemmer intet. Samme mappe kan åbnes med <code>npm start</code> direkte på computeren.</>
              : <>Dine data ligger i <b>browserens eget lager</b> på denne computer (ikke krypteret, kun i denne browser). Serveren gemmer intet.
                  Ryddes browserens data, forsvinder de – tag jævnligt en backup.</>}
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary" onClick={backup}>Download backup</button>
            <button className="btn" onClick={async () => { flushSave(); await forgetChoice(); location.reload(); }}>Skift placering …</button>
          </div>
          <InfoBox label="Backup og andre computere">
            Backuppen kan pakkes ud med <code>node scripts/unpack-backup.mjs fil.json ~/Documents/Finstate</code> og derefter vælges som mappe her –
            eller åbnes med <code>npm start</code>. Hver computer har sine egne data; flyt dem med en backup.
          </InfoBox>
        </div>
      </div>
    );
  }
  if (st?.local || save.local) {
    return (
      <div className="card">
        <h2>Sikkerhed</h2>
        <div className="col" style={{ gap: 10 }}>
          <div className="small ink2">
            🔒 Finstate kører kun på din computer, så der er intet login. Dine data er krypteret (AES-256) i <code>{save.dir ?? '…'}</code>,
            og nøglen ligger i <code>local.key</code> i samme mappe – kun din bruger på computeren kan læse den.
            Kører du Finstate på netværket (fx en Raspberry Pi med <code>npm run serve</code>), kræves login med adgangskode og 2FA.
          </div>
          <div className="row" style={{ gap: 8 }}>
            <a className="btn primary" href="/api/backup" download>Download backup</a>
          </div>
          <InfoBox label="Backup til din computer">
            Backuppen indeholder dine krypterede data <b>og nøglen</b> – opbevar den lige så sikkert som dine kontoudtog.
            Pak den ud med <code>node scripts/unpack-backup.mjs fil.json ~/Documents/FinstateBackup</code> og åbn den med <code>FINSTATE_DIR=~/Documents/FinstateBackup npm start</code>.
          </InfoBox>
        </div>
      </div>
    );
  }
  return (
    <div className="card">
      <h2>Sikkerhed</h2>
      <div className="col" style={{ gap: 10 }}>
        <div className="small ink2">
          🔒 Dine data er krypteret (AES-256) i <code>{save.dir ?? '…'}</code> og kan kun låses op med din adgangskode og 2FA.
          {st?.expiresAt && <> Du er logget ind på denne enhed til <b>{new Date(st.expiresAt).toLocaleDateString('da-DK', { day: 'numeric', month: 'long' })}</b>{st.sessions && st.sessions > 1 ? ` · ${st.sessions} enheder er logget ind` : ''}.</>}
          {st?.recoveryLeft !== undefined && <> {st.recoveryLeft} gendannelseskoder tilbage.</>}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <a className="btn primary" href="/api/backup" download>Download krypteret backup</a>
          <button className="btn" onClick={() => out(false)}>Log ud</button>
          {asking === 'all'
            ? <><span className="small">Log ud på alle enheder?</span><button className="btn sm danger-solid" onClick={() => out(true)}>Ja</button><button className="btn sm" onClick={() => setAsking(undefined)}>Annullér</button></>
            : <button className="btn ghost" onClick={() => setAsking('all')}>Log ud på alle enheder</button>}
          {asking === 'codes'
            ? <><span className="small">De gamle koder holder op med at virke.</span><button className="btn sm primary" onClick={async () => { setCodes((await newRecoveryCodes()).recovery); setAsking(undefined); }}>Lav nye</button><button className="btn sm" onClick={() => setAsking(undefined)}>Annullér</button></>
            : <button className="btn ghost" onClick={() => setAsking('codes')}>Nye gendannelseskoder</button>}
        </div>
        {codes && (
          <div className="col" style={{ gap: 6 }}>
            <div className="small"><b>Dine nye gendannelseskoder</b> – gem dem nu, de vises kun denne ene gang:</div>
            <div className="auth-codes">{codes.map((c) => <code key={c}>{c}</code>)}</div>
          </div>
        )}
        <InfoBox label="Backup til din computer">
          Den krypterede backup kan kun åbnes med din adgangskode og 2FA. Pak den ud med <code>node scripts/unpack-backup.mjs fil.json ~/Documents/FinstateBackup</code>
          og åbn den med <code>FINSTATE_DIR=~/Documents/FinstateBackup npm start</code>. Kører Finstate på en Raspberry Pi, kan du også hente hele den krypterede mappe
          med <code>scripts/backup-from-pi.sh</code> (se <code>deploy/RASPBERRY-PI.md</code>).
        </InfoBox>
      </div>
    </div>
  );
}
