import { useEffect, useRef, useState, type FormEvent } from 'react';
import { post } from '../../store/api';
import { InfoBox } from './common';

interface Flow { flow: string; userCode: string; url: string; interval: number }

/** Forbind Google Drev: klient-id → kort kode, der godkendes hos Google. reconnect: klient-id'et er allerede gemt. */
export function DriveConnect({ onDone, onCancel, reconnect }: { onDone: () => void; onCancel: () => void; reconnect?: boolean }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [flow, setFlow] = useState<Flow>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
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
        const r = await post<{ state: string; slowDown?: boolean }>('/api/drive/connect/poll', { flow: flow.flow });
        if (!live) return;
        if (r.state !== 'pending') return done.current();
        if (r.slowDown) wait += 5;
        timer = setTimeout(poll, wait * 1000);
      } catch (e) { if (live) { setError((e as Error).message); setFlow(undefined); } }
    };
    timer = setTimeout(poll, wait * 1000);
    return () => { live = false; clearTimeout(timer); };
  }, [flow]);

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
