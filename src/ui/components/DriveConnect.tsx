import { useEffect, useRef, useState, type FormEvent } from 'react';
import { post } from '../../store/api';
import { clientIdHint, clientSecretHint, parseClientJson, validClientId } from '../../domain/driveClient';
import { InfoBox } from './common';
import { DriveGuide, forgetDriveGuide } from './DriveGuide';

interface Flow { flow: string; userCode: string; url: string; interval: number }

/** Forbind Google Drev: klient-id → kort kode, der godkendes hos Google → adgangskode til Drev. reconnect: klient-id'et er allerede gemt. */
export function DriveConnect({ onDone, onCancel, reconnect }: { onDone: () => void; onCancel: () => void; reconnect?: boolean }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [flow, setFlow] = useState<Flow>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  /** Har allerede et klient-id (fx fra en anden computer) – spring guiden over. */
  const [have, setHave] = useState(false);
  /** Godkendt hos Google, men mangler adgangskoden: vælg en (new) eller brug den fra den anden enhed (join). */
  const [need, setNeed] = useState<{ flow: string; kind: 'new' | 'join'; email?: string }>();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const done = useRef(onDone);
  done.current = () => { forgetDriveGuide(); onDone(); };

  const start = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true); setError(undefined); setCopied(false);
    try { setFlow(await post<Flow>('/api/drive/connect/start', reconnect ? {} : { clientId, clientSecret })); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  // Spørg serveren, om koden er godkendt – i det tempo, Google beder om.
  useEffect(() => {
    if (!flow) return;
    let live = true, wait = flow.interval, timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const r = await post<{ state: 'pending' | 'connected' | 'new' | 'join'; slowDown?: boolean; email?: string }>('/api/drive/connect/poll', { flow: flow.flow });
        if (!live) return;
        if (r.state === 'connected') return done.current();
        if (r.state !== 'pending') { setNeed({ flow: flow.flow, kind: r.state, email: r.email }); setFlow(undefined); return; }
        if (r.slowDown) wait += 5;
        timer = setTimeout(poll, wait * 1000);
      } catch (e) { if (live) { setError((e as Error).message); setFlow(undefined); } }
    };
    timer = setTimeout(poll, wait * 1000);
    return () => { live = false; clearTimeout(timer); };
  }, [flow]);

  if (need) {
    const isNew = need.kind === 'new';
    const ok = isNew ? password.length >= 10 && password === repeat : !!password;
    const finish = async (e: FormEvent) => {
      e.preventDefault();
      if (!ok) return;
      setBusy(true); setError(undefined);
      try { await post('/api/drive/connect/finish', { flow: need.flow, password }); done.current(); } catch (err) { setError((err as Error).message); setBusy(false); }
    };
    return (
      <form className="col" style={{ gap: 12 }} onSubmit={finish}>
        <h3 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>{isNew ? 'Vælg en adgangskode til Drev' : 'Skriv din adgangskode til Drev'}</h3>
        <div className="small ink2">
          {isNew
            ? <>Vælg en <b>adgangskode til Drev</b>. Den låser dine data, så Google ikke kan læse dem, og du skal bruge den, når du forbinder en ny enhed.</>
            : <>{need.email ? <b>{need.email}</b> : 'Kontoen'} har allerede Finstate-data. Skriv den <b>adgangskode til Drev</b>, du valgte på din første enhed.</>}
        </div>
        <label className="field">Adgangskode til Drev{isNew && ' (mindst 10 tegn)'}<input type="password" autoComplete={isNew ? 'new-password' : 'current-password'} autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {isNew && <label className="field">Gentag adgangskoden<input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} /></label>}
        {isNew && repeat && password !== repeat && <div className="small neg">Adgangskoderne er ikke ens.</div>}
        {isNew && <div className="banner warn small">Gem den i din adgangskodeapp. Glemmer du den, kan du ikke forbinde flere enheder – men data på denne computer påvirkes ikke.</div>}
        {error && <div className="banner error">{error}</div>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={!ok || busy}>{busy ? 'Synkroniserer …' : isNew ? 'Gem og synkronisér' : 'Lås op og hent'}</button>
          <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Annullér</button>
        </div>
        {busy && <div className="small muted" role="status">Første gang kan det tage et par minutter, hvis du har mange bilag.</div>}
      </form>
    );
  }
  if (flow) {
    return (
      <div className="drive-guide">
        <div className="dg-step">
          <h3>Godkend hos Google</h3>
          <p className="ink2">Siden her går videre af sig selv, når du er færdig.</p>
          <div className="dg-code" aria-label="Kode til Google">{flow.userCode}</div>
          <ol className="dg-todo">
            <li><span>Kopiér koden, og åbn <b>{flow.url.replace(/^https:\/\/(www\.)?/, '')}</b> – her eller på din telefon.</span></li>
            <li><span>Skriv koden, og vælg den Google-konto, hvis Drev du vil bruge.</span></li>
            <li><span>Sig ja til, at Finstate må gemme sine egne filer i Drev.</span></li>
          </ol>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn" onClick={() => { void navigator.clipboard?.writeText(flow.userCode).then(() => setCopied(true)); }}>{copied ? '✓ Kopieret' : 'Kopiér koden'}</button>
          <a className="btn primary" href={flow.url} target="_blank" rel="noreferrer">Åbn Google ↗</a>
          <button className="btn ghost" onClick={onCancel}>Annullér</button>
        </div>
        <div className="small muted" role="status">Venter på, at du godkender hos Google …</div>
        <InfoBox label="Virker det ikke?">
          Skriver Google, at <b>appen ikke er bekræftet</b>, så er det din egen: tryk "Advanced" og derefter "Go to Finstate". Står der <b>access blocked</b> eller <b>access denied</b>,
          mangler "Publish app" (trin 4) – annullér, og gå tilbage til det trin.
        </InfoBox>
      </div>
    );
  }
  const error1 = error && <div className="banner error"><span>{error}</span></div>;
  if (reconnect) {
    return (
      <form className="col" style={{ gap: 12 }} onSubmit={start}>
        {error1}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={busy}>{busy ? 'Forbinder …' : 'Forbind igen'}</button>
          <button type="button" className="btn ghost" onClick={onCancel}>Annullér</button>
        </div>
      </form>
    );
  }
  const take = (text: string) => {
    const c = parseClientJson(text);
    if (c) { setClientId(c.clientId); if (c.clientSecret) setClientSecret(c.clientSecret); }
    return !!c;
  };
  const readFile = async (f?: File) => { if (f) setError(take(await f.text()) ? undefined : 'Filen indeholder ikke et klient-id. Vælg den .json-fil, du hentede, da klienten blev oprettet.'); };
  const idHint = clientIdHint(clientId), secretHint = clientSecretHint(clientSecret);
  const fields = (
    <form className="col" style={{ gap: 12 }} onSubmit={start}>
      <label className="field">Client ID {validClientId(clientId) && <span className="chip user">✓ ser rigtigt ud</span>}
        <input value={clientId} autoComplete="off" spellCheck={false} placeholder="….apps.googleusercontent.com" onChange={(e) => { if (!take(e.target.value)) setClientId(e.target.value); }} />
      </label>
      {idHint && <div className="small neg">{idHint}</div>}
      <label className="field">Client secret<input type="password" value={clientSecret} autoComplete="off" placeholder="GOCSPX-…" onChange={(e) => setClientSecret(e.target.value)} /></label>
      {secretHint && <div className="small neg">{secretHint}</div>}
      <div className="small muted">Har du hentet dem som fil? <label className="linkish" style={{ position: 'relative' }}>Vælg .json-filen<input type="file" accept=".json,application/json" className="dg-file" onChange={(e) => { void readFile(e.target.files?.[0]); e.target.value = ''; }} /></label></div>
      {error1}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy || !validClientId(clientId) || !clientSecret.trim() || !!secretHint}>{busy ? 'Forbinder …' : 'Forbind'}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Annullér</button>
      </div>
    </form>
  );
  return (
    <div className="col" style={{ gap: 18 }}>
      <div className="seg" role="group" aria-label="Har du et klient-id?" style={{ alignSelf: 'flex-start' }}>
        <button type="button" className={have ? '' : 'on plain'} aria-pressed={!have} onClick={() => setHave(false)}>Første gang</button>
        <button type="button" className={have ? 'on plain' : ''} aria-pressed={have} onClick={() => setHave(true)}>Jeg har et klient-id</button>
      </div>
      {have
        ? <><div className="small ink2">Brug samme Client ID og Client secret som på din første computer – de ligger forhåbentlig i din adgangskodeapp.</div>{fields}</>
        : (
          <>
            <div className="small ink2">Finstate har ingen fælles server, så du giver selv adgang til dit Drev. Det tager ca. 5 minutter og skal kun gøres én gang. Googles sider er på engelsk – her står, hvad du skal trykke på.</div>
            <DriveGuide onCancel={onCancel}>{fields}</DriveGuide>
          </>
        )}
    </div>
  );
}
