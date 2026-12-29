import { useEffect, useRef, useState, type FormEvent } from 'react';
import { initHistory, useStore } from '../store/store';
import { findCode } from './pairing';
import { App } from '../ui/App';
import { PhoneApp } from './PhoneApp';
import { lock, newCode, saveCode, savedCode, savedKey, unlock } from './source';

/** Åbnet fra hjemmeskærmen (eget vindue) og ikke i browseren? */
const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const WIDE = matchMedia('(min-width: 900px)');
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent);

/** Kun én fane ad gangen: to ville skrive oven i hinandens kopi på telefonen. */
const onlyTab = () => new Promise<boolean>((ok) => {
  if (!navigator.locks) return ok(true);
  // Efter en genindlæsning kan den gamle side holde låsen et øjeblik.
  navigator.locks.request('finstate-phone', { signal: AbortSignal.timeout(3000) }, () => { ok(true); return new Promise(() => {}); }).catch(() => ok(false));
});
let tab: Promise<boolean> | undefined;

type Step = 'wait' | 'busy' | 'install' | 'code' | 'password' | 'ready';

/** Telefonens start: kode fra QR → (læg på hjemmeskærmen) → adgangskode til Drev → appen. */
export function PhoneGate() {
  const [step, setStep] = useState<Step>('wait');
  const [code, setCode] = useState<string>();
  const [error, setError] = useState<string>();
  /** På en computer eller tablet: den almindelige visning med menuen i siden. */
  const [wide, setWide] = useState(() => WIDE.matches);
  useEffect(() => { const f = () => setWide(WIDE.matches); WIDE.addEventListener('change', f); return () => WIDE.removeEventListener('change', f); }, []);
  const enter = async (c: string, by: Parameters<typeof unlock>[1], load: () => Promise<void>) => { await unlock(c, by); await load(); setStep('ready'); };
  const load = async () => {
    await useStore.persist.rehydrate();
    if (!useStore.persist.hasHydrated()) throw new Error('Data kunne ikke indlæses.');
    initHistory();
  };
  const begin = async () => {
    setError(undefined); setStep('wait');
    if (!(await (tab ??= onlyTab()))) { tab = undefined; return setStep('busy'); }
    const inUrl = findCode(location.hash);
    const fresh = newCode(inUrl);
    const c = fresh ?? savedCode();
    if (!c) return setStep('code');
    if (fresh) await saveCode(fresh);
    setCode(c);
    const key = await savedKey();
    if (!key) return setStep(inUrl && !installed() ? 'install' : 'password');
    try { await enter(c, { key }, load); } catch (e) { setError((e as Error).message); setStep('password'); }
  };
  const began = useRef(false);
  useEffect(() => { if (!began.current) { began.current = true; void begin(); } }, []);

  if (step === 'ready') return wide ? <App /> : <PhoneApp />;
  if (step === 'wait') return <div className="boot">Henter dine data …</div>;
  return (
    <div className="phone-gate">
      <div className="card">
        <div className="brand"><span className="brand-mark" aria-hidden>fs<i /></span>Finstate</div>
        {step === 'busy' && <><h1>Finstate er åben i en anden fane</h1><p className="ink2">Luk den anden, og prøv igen.</p><button className="btn primary" onClick={() => void begin()}>Prøv igen</button></>}
        {step === 'install' && code && <Install code={code} onGo={() => setStep('password')} />}
        {step === 'code' && <Code onCode={async (c) => { await saveCode(c); setCode(c); setStep('password'); }} />}
        {step === 'password' && code && (
          <Password error={error} onSubmit={(password, remember) => enter(code, { password, remember }, load)}
            onForget={async () => { await lock(true); history.replaceState(null, '', location.pathname); setCode(undefined); setError(undefined); setStep('code'); }} />
        )}
      </div>
    </div>
  );
}

function Install({ code, onGo }: { code: string; onGo: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <h1>Læg Finstate på hjemmeskærmen</h1>
      <p className="ink2">Så åbner den som en almindelig app.</p>
      <ol className="dg-todo">
        {IOS ? <>
          <li><span>Kopiér koden herunder – du får måske brug for den om lidt.</span></li>
          <li><span>Tryk på <b>Del</b> i Safari, og vælg <b>Føj til hjemmeskærm</b>.</span></li>
          <li><span>Åbn Finstate fra hjemmeskærmen. Spørger den om en kode, så sæt den ind.</span></li>
        </> : <>
          <li><span>Åbn browserens menu <b>⋮</b>, og vælg <b>Føj til startskærm</b> eller <b>Installér app</b>.</span></li>
          <li><span>Åbn Finstate fra startskærmen.</span></li>
        </>}
      </ol>
      <div className="col" style={{ gap: 8 }}>
        <button className="btn primary" onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true))}>{copied ? '✓ Koden er kopieret' : 'Kopiér koden'}</button>
        <button className="btn ghost" onClick={onGo}>Fortsæt her i browseren</button>
      </div>
      <p className="small muted">Koden kan ikke bruges uden din adgangskode til Drev.</p>
    </>
  );
}

function Code({ onCode }: { onCode: (code: string) => void }) {
  const [text, setText] = useState('');
  const code = findCode(text);
  return (
    <form className="col" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); if (code) onCode(code); }}>
      <h1>Forbind din telefon</h1>
      <p className="ink2">Åbn Finstate på din computer, gå til <b>Indstillinger → Backup & data</b>, og tryk <b>Brug på telefonen</b>. Scan QR-koden med telefonens kamera.</p>
      <label className="field">Har du allerede kopieret koden, så sæt den ind her
        <textarea rows={3} value={text} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
      </label>
      {text.trim() && !code && <div className="small neg">Det ligner ikke hele koden – kopiér den igen.</div>}
      <button className="btn primary" disabled={!code}>Fortsæt</button>
    </form>
  );
}

function Password({ error: first, onSubmit, onForget }: { error?: string; onSubmit: (password: string, remember: boolean) => Promise<void>; onForget: () => void }) {
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(first);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(undefined);
    try { await onSubmit(password, remember); } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <form className="col" style={{ gap: 12 }} onSubmit={go}>
      <h1>Lås dine data op</h1>
      <p className="ink2">Skriv den <b>adgangskode til Drev</b>, du valgte på computeren.</p>
      <input type="text" name="username" autoComplete="username" value="Finstate" readOnly hidden />
      <label className="field">Adgangskode til Drev<input type="password" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <label className="row small" style={{ gap: 8, flexWrap: 'nowrap' }}><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>Husk på denne telefon, så jeg ikke skal skrive den hver gang. Enhver, der kan låse telefonen op, kan så se dine tal.</span></label>
      {error && <div className="banner error"><span>{error}</span></div>}
      <button className="btn primary" disabled={!password || busy}>{busy ? 'Låser op og henter …' : 'Lås op'}</button>
      <button type="button" className="btn ghost sm" onClick={onForget} disabled={busy}>Brug en anden kode</button>
    </form>
  );
}
