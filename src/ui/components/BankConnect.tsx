/**
 * Automatisk bankimport via Enable Banking: opsætning, forbind bank (MitID hos banken) og hent transaktioner.
 * Nøglen og forbindelserne ligger krypteret i datamappen på serveren (din egen computer) – browseren ser aldrig nøglen.
 */
import { useEffect, useState } from 'react';
import { withSuAuto } from '../../domain/suAuto';
import { addBankTxs, type BankTx } from '../../domain/bankImport';
import { autoRange, lastFetchIn } from '../../domain/coverage';
import { slug } from '../../domain/defaults';
import { withAccountInPeriods } from '../../domain/accountTypes';
import { dateDa, dateTimeDa } from '../../domain/format';
import type { Account, FetchStatus, Period } from '../../domain/types';
import { PHONE } from '../../phone';
import { usePeriod } from '../../store/actions';
import { useStore } from '../../store/store';
import { AccountSelect, InfoBox, SearchCombo } from './common';

interface BankAccountInfo { uid: string; name?: string; iban?: string; currency?: string; identificationHash?: string }
interface BankConnection { sessionId: string; aspsp: { name: string; country: string }; validUntil?: string; createdAt: string; accounts: BankAccountInfo[] }
interface BankStatus {
  configured: boolean; callback: string; appId?: string; appName?: string; environment?: 'SANDBOX' | 'PRODUCTION';
  redirectUrls: string[]; connections: BankConnection[];
}
interface Aspsp { name: string; country: string; beta?: boolean }

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const r = await fetch(path, { method: init?.method ?? 'GET', headers: init?.body ? { 'Content-Type': 'application/json' } : undefined, body: init?.body ? JSON.stringify(init.body) : undefined, cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
  return j as T;
}

const linkKey = (a: BankAccountInfo) => a.identificationHash ?? a.uid;

/** Den adresse, banken skal sende dig tilbage til – med "localhost" (pænere og den, de fleste skriver). */
const localCallback = (callback: string) => callback.replace('//127.0.0.1:', '//localhost:');

/** Sender adressen dig direkte tilbage til denne Finstate? (http på localhost/127.0.0.1, samme port.) Https kan Finstate ikke modtage lokalt. */
function reachesUs(u: string, callback: string): boolean {
  try {
    const x = new URL(u), c = new URL(callback);
    return x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname) && x.port === c.port && x.pathname === '/api/bank/callback';
  } catch { return false; }
}
const today = () => new Date().toISOString().slice(0, 10);

export function BankCard() {
  const [st, setSt] = useState<BankStatus | 'unavailable' | undefined>();
  const [msg, setMsg] = useState<{ level: 'info' | 'error'; text: string }>();
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setMsg(undefined);
    try { await f(); } catch (e) { setMsg({ level: 'error', text: (e as Error).message }); } finally { setBusy(false); }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      let s: BankStatus | 'unavailable';
      try { if (PHONE) throw new Error(); s = await api<BankStatus>('/api/bank'); } catch { s = 'unavailable'; }
      if (!alive) return;
      setSt(s);
      // Tilbage fra bankens login: byt koden til en forbindelse.
      const back = new URLSearchParams(location.search).get('bank');
      if (back && s !== 'unavailable') {
        history.replaceState(history.state, '', location.pathname + location.hash);
        if (back === 'expired') { setMsg({ level: 'error', text: 'Bank-login tog for lang tid eller blev startet et andet sted – prøv at forbinde igen.' }); return; }
        await run(async () => {
          const r = await api<BankStatus & { added: BankConnection }>('/api/bank/finish', { method: 'POST', body: { state: back } });
          setSt(r);
          setMsg({ level: 'info', text: `${r.added.aspsp.name} er forbundet – ${r.added.accounts.length} ${r.added.accounts.length === 1 ? 'konto' : 'konti'}. Vælg, hvilken Finstate-konto hver skal hentes til.` });
        });
      }
    })();
    return () => { alive = false; };
  }, []);

  if (st === undefined) return null;
  if (st === 'unavailable') {
    return (
      <div className="card">
        <h2>Automatisk bankimport</h2>
        <div className="small ink2">{PHONE ? 'Hentes på computeren, og transaktionerne kommer med hertil. Her kan du importere en CSV-fil fra banken.' : <>Kræver, at Finstate kører på din egen computer (<code>npm start</code> eller Mac-appen) – ikke i demoen eller med data i browseren.</>}</div>
      </div>
    );
  }
  return (
    <div className="card" data-focus="import:bank">
      <div className="card-head">
        <h2>Automatisk bankimport</h2>
        {st.configured && <span className={`chip ${st.environment === 'PRODUCTION' ? 'user' : 'review'}`} title={`Enable Banking-app: ${st.appName ?? st.appId}`}>
          {st.environment === 'PRODUCTION' ? 'Dine egne konti' : 'Sandkasse (testdata)'}</span>}
      </div>
      {msg && <div className={`banner ${msg.level === 'error' ? 'error' : 'info'}`} style={{ marginBottom: 12 }}>{msg.text}</div>}
      {!st.configured
        ? <BankSetup st={st} busy={busy} run={run} onSaved={setSt} />
        : <BankConnected st={st} busy={busy} run={run} setSt={setSt} setMsg={setMsg} />}
    </div>
  );
}

type Run = (f: () => Promise<void>) => Promise<void>;

function BankSetup({ st, busy, run, onSaved }: { st: BankStatus; busy: boolean; run: Run; onSaved: (s: BankStatus) => void }) {
  const [appId, setAppId] = useState('');
  const [pem, setPem] = useState('');
  const [fileName, setFileName] = useState<string>();
  const readPem = async (f?: File) => {
    if (!f) return;
    setPem(await f.text());
    setFileName(f.name);
    // Enable Banking navngiver nøglefilen efter app-id'et.
    const id = f.name.replace(/\.pem$/i, '');
    if (/^[0-9a-f-]{36}$/i.test(id)) setAppId(id);
  };
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="small ink2">
        Hent transaktioner direkte fra banken i stedet for CSV-filer. Det sker via <b>Enable Banking</b>, der har tilladelse til at læse
        kontodata (PSD2). Du opretter din egen gratis app hos dem til dine egne konti – nøglen gemmes krypteret i din datamappe og
        forlader aldrig din computer.
      </div>
      <InfoBox label="Sådan sætter du det op (5 min.)">
        <ol style={{ margin: 0, paddingLeft: 18 }}>
          <li>Log ind på <b>enablebanking.com</b> → <i>Control Panel</i> → <i>Applications</i> → <i>Add a new application</i>.</li>
          <li>Vælg <b>Production</b> (dine rigtige konti) – eller <i>Sandbox</i> for at prøve med testdata. Behold standardvalget, så browseren laver nøglen; .pem-filen havner i din downloads-mappe.</li>
          <li>Under <i>redirect URLs</i>: skriv <code>{localCallback(st.callback)}</code> (med <b>http</b>, ikke https). Kræver de https, så skriv
            <code>{localCallback(st.callback).replace('http://', 'https://')}</code> – så indsætter du blot adressen, du lander på, efter bank-login.</li>
          <li>Kræves <i>Privacy URL</i> og <i>Terms URL</i>, kan du bruge linket til projektet (fx på GitHub) – de tjekkes ikke, når appen kun bruges til dine egne konti.</li>
          <li>Production: klik <i>Activate by linking accounts</i> og forbind de konti, du vil hente (så er appen aktiv til dine egne konti).</li>
          <li>Vælg .pem-filen herunder – app-id'et udfyldes af sig selv.</li>
        </ol>
      </InfoBox>
      <div className="row" style={{ alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
        <label className="field">Nøglefil (.pem)
          <input type="file" accept=".pem,.key,application/x-pem-file,text/plain" onChange={(e) => void readPem(e.target.files?.[0])} />
        </label>
        <label className="field grow">App-id
          <input value={appId} placeholder="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" onChange={(e) => setAppId(e.target.value)} />
        </label>
        <button className="btn primary" disabled={busy || !appId.trim() || !pem}
          onClick={() => void run(async () => onSaved(await api<BankStatus>('/api/bank/config', { method: 'PUT', body: { appId, privateKey: pem } })))}>
          {busy ? 'Tjekker …' : 'Gem og test'}
        </button>
      </div>
      {fileName && <div className="small muted">Nøgle: {fileName} – sendes kun til Finstate på denne computer og gemmes krypteret.</div>}
    </div>
  );
}

function BankConnected({ st, busy, run, setSt, setMsg }: { st: BankStatus; busy: boolean; run: Run; setSt: (s: BankStatus) => void; setMsg: (m: { level: 'info' | 'error'; text: string }) => void }) {
  const [aspsps, setAspsps] = useState<Aspsp[]>();
  const [bank, setBank] = useState<string>();
  const [psu, setPsu] = useState<'personal' | 'business'>('personal');
  const [manual, setManual] = useState<{ state: string; url: string }>();
  const [returned, setReturned] = useState('');
  // Kan banken sende dig direkte tilbage hertil? Ellers: indsæt adressen, du landede på.
  const directUrl = st.redirectUrls.find((u) => reachesUs(u, st.callback));
  const direct = !!directUrl;
  const redirectUrl = directUrl ?? st.redirectUrls[0];

  // Alle bankkonti, der er koblet til en Finstate-konto, og hvis forbindelse ikke er udløbet.
  const data = useStore((s) => s.data);
  const period = usePeriod();
  const now = new Date().toISOString();
  const linkedAll = st.connections.filter((c) => !c.validUntil || c.validUntil >= now).flatMap((c) => c.accounts
    .map((a) => ({ a, bank: c.aspsp.name, acc: data.accounts.find((x) => x.bankLink === linkKey(a)) }))
    .filter((x): x is { a: BankAccountInfo; bank: string; acc: Account } => !!x.acc));
  const scope = period ?? { start: `${new Date().getFullYear()}-01-01`, end: `${new Date().getFullYear()}-12-31`, name: String(new Date().getFullYear()) };
  const lastIn = linkedAll.map((x) => lastFetchIn(x.acc, scope)?.at).filter(Boolean).sort().pop();
  const missing = linkedAll.filter((x) => !autoRange(data, x.acc.id, scope).complete).length;
  // Automatisk for hver konto: det, der mangler i det åbne financial statement.
  const fetchAll = () => run(async () => {
    const lines: string[] = [];
    let added = 0, failed = 0;
    for (const x of linkedAll) {
      const r0 = autoRange(useStore.getState().data, x.acc.id, scope);
      const r = await fetchToAccount(x.a, x.bank, x.acc.id, r0.from, r0.to);
      lines.push(r.text); added += r.added; if (!r.ok) failed++;
    }
    setMsg({ level: failed ? 'error' : 'info', text: `${lines.join(' ')}${added ? ' Næste trin: Kategorisér.' : ''}` });
  });
  const loadBanks = () => run(async () => setAspsps(await api<Aspsp[]>('/api/bank/aspsps?country=DK')));
  const connect = () => run(async () => {
    const a = aspsps?.find((x) => x.name === bank);
    if (!a) return;
    const r = await api<{ url: string; state: string }>('/api/bank/connect', { method: 'POST', body: { aspsp: { name: a.name, country: a.country }, psuType: psu, redirectUrl } });
    if (direct) { location.href = r.url; return; }
    setManual({ state: r.state, url: r.url });
    window.open(r.url, '_blank', 'noopener');
  });

  return (
    <div className="col" style={{ gap: 14 }}>
      {!st.connections.length && <div className="small ink2">Opsætningen virker. Forbind nu din bank – du logger ind med MitID hos banken selv, og Finstate får kun lov til at læse.</div>}
      {linkedAll.length > 1 && (
        <div className="bank-all">
          <button className="btn primary" disabled={busy} onClick={() => void fetchAll()}>⇣ Hent {scope.name} for alle {linkedAll.length} konti</button>
          <span className="small muted">Automatisk: det, der mangler i {scope.name} ({missing ? `${missing} ${missing === 1 ? 'konto mangler' : 'konti mangler'} data` : 'alt er hentet – henter seneste uge igen'}).{lastIn ? <> Sidst hentet til {scope.name} {dateTimeDa(lastIn)}.</> : ''}</span>
        </div>
      )}
      {st.connections.map((c) => <Connection key={c.sessionId} c={c} busy={busy} run={run} setSt={setSt} setMsg={setMsg} />)}

      <div className="bank-connect">
        {aspsps === undefined
          ? <button className="btn" disabled={busy} onClick={() => void loadBanks()}>＋ Forbind {st.connections.length ? 'en bank mere' : 'bank'}</button>
          : (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <SearchCombo className="grow" options={aspsps.map((a) => ({ id: a.name, label: a.name, hint: a.beta ? '· beta' : undefined }))}
                value={bank} onChange={setBank} placeholder="Vælg din bank …" searchPlaceholder="Søg bank…" ariaLabel="Bank" emptyText="Ingen bank matcher" />
              <div className="seg" role="radiogroup" aria-label="Kontotype">
                {(['personal', 'business'] as const).map((k) => (
                  <button key={k} className={psu === k ? 'on plain' : ''} role="radio" aria-checked={psu === k} onClick={() => setPsu(k)}>{k === 'personal' ? 'Privat' : 'Erhverv'}</button>
                ))}
              </div>
              <button className="btn primary" disabled={busy || !bank} onClick={() => void connect()}>Log ind hos banken →</button>
            </div>
          )}
        {!direct && (
          <div className="small muted" style={{ marginTop: 6 }}>
            {st.redirectUrls.length
              ? <>Efter bank-login sendes du til <code>{redirectUrl}</code>. Viser browseren en fejlside, er det helt fint: kopiér hele adressen fra adresselinjen og indsæt den her. </>
              : <>Appen har ingen redirect URL hos Enable Banking – tilføj en. </>}
            Vil du direkte tilbage, så tilføj <code>{localCallback(st.callback)}</code> (http) som redirect URL på appen.
          </div>
        )}
        {manual && (
          <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label className="field grow">Adressen, du landede på efter bank-login
              <input value={returned} placeholder={`${redirectUrl ?? 'https://…'}?code=…&state=…`} onChange={(e) => setReturned(e.target.value)} />
            </label>
            <button className="btn primary" disabled={busy || !returned.includes('code=')} onClick={() => void run(async () => {
              const r = await api<BankStatus & { added: BankConnection }>('/api/bank/finish', { method: 'POST', body: { state: manual.state, returnedUrl: returned } });
              setSt(r); setManual(undefined); setReturned('');
              setMsg({ level: 'info', text: `${r.added.aspsp.name} er forbundet – ${r.added.accounts.length} konti.` });
            })}>Færdig</button>
            <a className="btn ghost sm" href={manual.url} target="_blank" rel="noopener noreferrer">Åbn bank-login igen</a>
          </div>
        )}
      </div>

      <div className="row" style={{ gap: 8 }}>
        <span className="small muted">App: {st.appName ?? st.appId}</span>
        <span className="spacer" />
        <button className="btn sm ghost" disabled={busy} onClick={() => {
          if (!confirm('Fjern bankforbindelsen? Nøglen og alle forbindelser slettes fra datamappen. Dine importerede transaktioner bliver liggende.')) return;
          void run(async () => setSt(await api<BankStatus>('/api/bank/config', { method: 'DELETE' })));
        }}>Fjern opsætning</button>
      </div>
    </div>
  );
}

function Connection({ c, busy, run, setSt, setMsg }: { c: BankConnection; busy: boolean; run: Run; setSt: (s: BankStatus) => void; setMsg: (m: { level: 'info' | 'error'; text: string }) => void }) {
  const expired = !!c.validUntil && c.validUntil < new Date().toISOString();
  return (
    <div className="bank-conn">
      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
        <b>{c.aspsp.name}</b>
        {expired
          ? <span className="chip review">Udløbet – forbind igen</span>
          : c.validUntil && <span className="chip" title="Banken giver adgang i en begrænset periode – derefter logger du ind igen">adgang til {dateDa(c.validUntil.slice(0, 10))}</span>}
        <span className="spacer" />
        <button className="btn sm ghost" disabled={busy} onClick={() => {
          if (!confirm(`Fjern forbindelsen til ${c.aspsp.name}? Importerede transaktioner bliver liggende.`)) return;
          void run(async () => setSt(await api<BankStatus>(`/api/bank/connections/${encodeURIComponent(c.sessionId)}`, { method: 'DELETE' })));
        }}>Fjern</button>
      </div>
      {!c.accounts.length && <div className="small muted">Ingen konti – er de tilknyttet appen hos Enable Banking (Activate by linking accounts)?</div>}
      {c.accounts.map((a) => <AccountRow key={a.uid} a={a} bank={c.aspsp.name} disabled={busy || expired} run={run} setMsg={setMsg} />)}
    </div>
  );
}

/**
 * Henter bogførte transaktioner fra banken til en Finstate-konto og husker, hvornår der sidst blev hentet (eller forsøgt).
 * Giver en kort tekst til beskeden.
 */
/** Advarsel, hvis datoerne (eller noget af dem) ligger uden for det financial statement, du har åbent. */
export function outsidePeriod(from: string, to: string, period?: Pick<Period, 'start' | 'end' | 'name'>): string | undefined {
  if (!period || !from) return undefined;
  if (to < period.start || from > period.end) return `Hele perioden ${dateDa(from)} – ${dateDa(to)} ligger uden for ${period.name}, som du har åbent. Vælg det rigtige financial statement øverst i menuen – eller ret datoerne.`;
  if (from < period.start || to > period.end) return `Noget af perioden ligger uden for ${period.name} (${dateDa(period.start)} – ${dateDa(period.end)}), som du har åbent.`;
  return undefined;
}

async function fetchToAccount(a: BankAccountInfo, bank: string, accountId: string, from: string, to?: string): Promise<{ text: string; added: number; ok: boolean }> {
  const { update } = useStore.getState();
  const name = useStore.getState().data.accounts.find((x) => x.id === accountId)?.name ?? a.name ?? 'Konto';
  const label = a.name || a.iban || 'Konto';
  // Husk hentningen med dens periode – så "sidst hentet" kan vises pr. financial statement (højst 30 gemmes).
  const range = { from, to: to && to < today() ? to : today() };
  const stamp = (st: FetchStatus) => update((d) => ({ ...d, accounts: d.accounts.map((x) => (x.id === accountId ? { ...x, bankFetch: { ...st, ...range }, bankFetches: [{ ...st, ...range }, ...(x.bankFetches ?? [])].slice(0, 30) } : x)) }));
  try {
    const until = to && to < today() ? to : undefined;
    const r = await api<{ transactions: BankTx[] }>('/api/bank/transactions', { method: 'POST', body: { uid: a.uid, dateFrom: from, ...(until ? { dateTo: until } : {}) } });
    let res = { added: 0, skipped: 0 };
    const span = until ? `${dateDa(from)} – ${dateDa(until)}` : `fra ${dateDa(from)}`;
    update((d) => { const x = addBankTxs(d, accountId, r.transactions, `${bank} · ${label} (bankimport ${dateDa(today())})`, new Date().toISOString(), range); res = x; return withSuAuto(x.data, today()).data; });
    stamp({ at: new Date().toISOString(), ok: true, added: res.added });
    return {
      ok: true, added: res.added,
      text: r.transactions.length && !res.added
        ? `${name}: intet nyt – de ${res.skipped} transaktioner ${span} er allerede hentet.`
        : r.transactions.length
        ? `${name}: ${res.added} ${res.added === 1 ? 'ny transaktion' : 'nye transaktioner'} ${span}${res.skipped ? ` (${res.skipped} fandtes allerede)` : ''}.`
        : `${name}: ingen nye bogførte transaktioner ${span}.`,
    };
  } catch (e) {
    stamp({ at: new Date().toISOString(), ok: false, error: (e as Error).message });
    return { ok: false, added: 0, text: `${name}: kunne ikke hente (${(e as Error).message.replace(/\.$/, "")}).` };
  }
}

/** "Sidst hentet i dag kl. 08.31 · 4 nye" – eller at sidste forsøg fejlede. */
function LastFetch({ st, period }: { st?: FetchStatus; period?: Pick<Period, 'name'> }) {
  if (!st) return <span className="small muted">Ikke hentet {period ? `til ${period.name}` : ''} endnu</span>;
  return st.ok
    ? <span className="small muted" title={`${new Date(st.at).toLocaleString('da-DK')}${st.from && st.to ? ` · hentede ${dateDa(st.from)} – ${dateDa(st.to)}` : ''}`}>{period ? `${period.name}: sidst` : 'Sidst'} hentet {dateTimeDa(st.at)}{st.added !== undefined ? ` · ${st.added} ${st.added === 1 ? 'ny' : 'nye'}` : ''}</span>
    : <span className="small neg" title={st.error}>Sidste forsøg {dateTimeDa(st.at)} fejlede{st.error ? `: ${st.error}` : ''}</span>;
}

function AccountRow({ a, bank, disabled, run, setMsg }: { a: BankAccountInfo; bank: string; disabled: boolean; run: Run; setMsg: (m: { level: 'info' | 'error'; text: string }) => void }) {
  const data = useStore((s) => s.data);
  const update = useStore((s) => s.update);
  const period = usePeriod();
  const key = linkKey(a);
  const linked = data.accounts.find((x) => x.bankLink === key);
  const label = a.name || a.iban || 'Konto';
  // Automatisk (standard): fra der, hvor der mangler data i det åbne financial statement, til dets slut (eller i dag).
  const [mode, setMode] = useState<'auto' | 'manual'>('auto');
  const [from, setFrom] = useState<string>();
  const [to, setTo] = useState<string>();
  const scope = period ?? { start: `${new Date().getFullYear()}-01-01`, end: `${new Date().getFullYear()}-12-31`, name: String(new Date().getFullYear()) };
  const auto = linked ? autoRange(data, linked.id, scope) : undefined;
  const fromValue = mode === 'auto' ? auto?.from ?? '' : from ?? auto?.from ?? '';
  const toValue = mode === 'auto' ? auto?.to ?? today() : to ?? auto?.to ?? today();
  const warn = linked && fromValue && mode === 'manual' ? outsidePeriod(fromValue, toValue, period) : undefined;

  const link = (accountId?: string) => update((d) => ({
    ...d,
    accounts: d.accounts.map((x) => (x.id === accountId ? { ...x, bankLink: key } : x.bankLink === key ? { ...x, bankLink: undefined } : x)),
  }));
  const create = () => {
    const id = `acc-${slug(label)}-${Date.now().toString(36)}`;
    update((d) => withAccountInPeriods({ ...d, accounts: [...d.accounts, { id, name: label, kind: 'bank', side: 'asset', aliases: [label], bankLink: key }] }, id, period?.id));
  };
  const fetchTxs = () => run(async () => {
    if (!linked) return;
    if (warn && !confirm(`${warn}\n\nHent alligevel?`)) return;
    const r = await fetchToAccount(a, bank, linked.id, fromValue, toValue);
    setMsg({ level: r.ok ? 'info' : 'error', text: r.added ? `${r.text} Næste trin: Kategorisér.` : r.text });
  });

  return (
    <div className="bank-acc">
      <div className="bank-acc-name">
        <span>{label}</span>
        {a.iban && a.name && <span className="small muted bank-iban">{a.iban}</span>}
      </div>
      <div className="bank-acc-to">
        <AccountSelect className="sm" value={linked?.id} onChange={link} filter={(x) => x.kind === 'bank'} placeholder="— hent til konto —" />
        {!linked && <button className="btn sm ghost" disabled={disabled} onClick={create} title={`Opret bankkontoen "${label}" i Finstate`}>Opret “{label}”</button>}
      </div>
      <div className="bank-acc-fetch">
        {linked && <>
          <div className="seg sm" role="radiogroup" aria-label={`${label}: periode`}>
            <button role="radio" aria-checked={mode === 'auto'} className={mode === 'auto' ? 'on plain' : ''} onClick={() => setMode('auto')} title={`Hent det, der mangler i ${scope.name}`}>Automatisk</button>
            <button role="radio" aria-checked={mode === 'manual'} className={mode === 'manual' ? 'on plain' : ''} onClick={() => setMode('manual')}>Vælg datoer</button>
          </div>
          {mode === 'auto' ? (
            <span className="small muted bank-auto">{auto?.complete ? `${scope.name} er hentet – henter seneste uge igen` : `${dateDa(fromValue)} – ${dateDa(toValue)}`}</span>
          ) : <>
            <label className="small muted">fra <input type="date" className="sm" value={fromValue} max={toValue} onChange={(e) => setFrom(e.target.value)} aria-label={`${label}: hent fra`} /></label>
            <label className="small muted">til <input type="date" className="sm" value={toValue} min={fromValue} max={today()} onChange={(e) => setTo(e.target.value)} aria-label={`${label}: hent til`} /></label>
          </>}
          <button className="btn sm primary" disabled={disabled || !fromValue || fromValue > toValue} onClick={() => void fetchTxs()}>Hent transaktioner</button>
          {warn && <span className="bank-warn small">⚠ {warn}</span>}
          <span className="bank-last"><LastFetch st={lastFetchIn(linked, scope)} period={period} /></span>
        </>}
      </div>
    </div>
  );
}
