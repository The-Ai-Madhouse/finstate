import { useEffect, useRef, useState, type FormEvent } from 'react';
import { post } from '../../store/api';
import { InfoBox } from './common';

interface Flow { flow: string; userCode: string; url: string; interval: number }

/** Forbind Google Drev: klient-id → kort kode, der godkendes hos Google → adgangskode til Drev. reconnect: klient-id'et er allerede gemt. */
export function DriveConnect({ onDone, onCancel, reconnect }: { onDone: () => void; onCancel: () => void; reconnect?: boolean }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [flow, setFlow] = useState<Flow>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** Godkendt hos Google, men mangler adgangskoden: vælg en (new) eller brug den fra den anden enhed (join). */
  const [need, setNeed] = useState<{ flow: string; kind: 'new' | 'join'; email?: string }>();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const done = useRef(onDone);
  done.current = onDone;

  const start = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true); setError(undefined);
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
      <div className="col" style={{ gap: 12 }}>
        <div className="small ink2">Åbn <a href={flow.url} target="_blank" rel="noreferrer">{flow.url.replace(/^https:\/\/(www\.)?/, '')}</a> på denne eller en anden enhed, log ind på din Google-konto, og skriv koden:</div>
        <code className="auth-secret code-input" style={{ textAlign: 'center' }}>{flow.userCode}</code>
        <div className="row" style={{ gap: 8 }}>
          <a className="btn primary" href={flow.url} target="_blank" rel="noreferrer">Åbn Google</a>
          <button className="btn" onClick={() => navigator.clipboard?.writeText(flow.userCode)}>Kopiér koden</button>
          <button className="btn ghost" onClick={onCancel}>Annullér</button>
        </div>
        <div className="small muted" role="status">Venter på, at du godkender hos Google …</div>
      </div>
    );
  }
  return (
    <form className="col" style={{ gap: 12 }} onSubmit={start}>
      {!reconnect && (
        <>
          <InfoBox label="Første gang: lav et klient-id hos Google (ca. 5 min.)">
            <ol style={{ margin: 0, paddingLeft: 18 }}>
              <li>Åbn <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud Console</a>, og opret et projekt, fx "Finstate".</li>
              <li>Slå <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer">Google Drive API</a> til.</li>
              <li>Under <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">Google Auth Platform</a>: vælg "External", og udfyld navn og e-mail. Tryk derefter "Publish app" under Audience – ellers udløber adgangen efter 7 dage.</li>
              <li>Under Clients: "Create client" → typen <b>TVs and Limited Input devices</b>. Kopiér Client ID og Client secret hertil.</li>
            </ol>
            Brug samme klient-id på alle dine enheder, og gem det i din adgangskodeapp. Finstate får kun adgang til de filer, den selv laver.
          </InfoBox>
          <label className="field">Klient-id (Client ID)<input value={clientId} autoComplete="off" spellCheck={false} placeholder="….apps.googleusercontent.com" onChange={(e) => setClientId(e.target.value)} /></label>
          <label className="field">Klienthemmelighed (Client secret)<input type="password" value={clientSecret} autoComplete="off" onChange={(e) => setClientSecret(e.target.value)} /></label>
        </>
      )}
      {error && <div className="banner error">{error}</div>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy || (!reconnect && (!clientId.trim() || !clientSecret.trim()))}>{busy ? 'Forbinder …' : 'Forbind'}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Annullér</button>
      </div>
    </form>
  );
}
