import { useEffect, useState } from 'react';
import { post } from '../../store/api';
import { resolveDrive, resolveSave, startDriveSync, syncNow } from '../../store/drive';
import { useStore } from '../../store/store';
import { InfoBox } from './common';
import { DrivePhone } from './DrivePhone';
import { DriveConnect } from './DriveConnect';

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('da-DK', { dateStyle: 'medium', timeStyle: 'short' }) : '–');

export const useDriveSync = () => useEffect(startDriveSync, []);

/** Øverst på siden: er alt i Google Drev? */
export function DriveChip() {
  const d = useStore((s) => s.drive);
  const savedAt = useStore((s) => s.saveStatus.savedAt);
  const setView = useStore((s) => s.setView);
  if (!d?.connected) return null;
  const waiting = !!savedAt && !!d.lastSyncAt && savedAt > d.lastSyncAt;
  const bad = d.error || d.conflict;
  return (
    <button className={`chip ${bad ? 'review' : 'user'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setView('settings', 'data')} title={d.error ?? `Senest synkroniseret ${when(d.lastSyncAt)}`}>
      {bad ? '⚠ Google Drev' : waiting ? '☁ Synkroniserer …' : '☁ I Google Drev'}
    </button>
  );
}

/** Indstillinger → Backup & data. */
export function DriveCard() {
  const d = useStore((s) => s.drive);
  const [connecting, setConnecting] = useState(false);
  const [phone, setPhone] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setError(undefined); try { await f(); await syncNow(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    <div className="card">
      <h2>Google Drev – flere enheder</h2>
      <div className="col" style={{ gap: 10 }}>
        {connecting ? <DriveConnect reconnect={d?.connected} onCancel={() => setConnecting(false)} onDone={() => { setConnecting(false); void run(async () => {}); }} />
          : phone && d?.connected ? <DrivePhone onClose={() => setPhone(false)} />
          : !d?.connected ? (
            <>
              <div className="small ink2">Gem dine nuværende data, alle versioner og bilag i dit eget Google Drev, så du kan bruge Finstate på flere enheder. Alt krypteres, før det sendes – Google kan ikke læse det.</div>
              <div><button className="btn primary" onClick={() => setConnecting(true)}>Forbind Google Drev…</button></div>
            </>
          ) : (
            <>
              <div className="small ink2">
                Forbundet{d.email && <> til <b>{d.email}</b></>} · senest synkroniseret {when(d.lastSyncAt)}. Ændringer sendes automatisk efter få sekunder.
              </div>
              {d.error && <div className="banner warn small">{d.error}</div>}
              <div className="row" style={{ gap: 8 }}>
                {d.needsReconnect
                  ? <button className="btn primary" onClick={() => setConnecting(true)}>Forbind igen…</button>
                  : <button className="btn primary" disabled={busy} onClick={() => run(syncNow)}>{busy ? 'Synkroniserer …' : 'Synkronisér nu'}</button>}
                {!d.needsReconnect && <button className="btn" onClick={() => setPhone(true)}>Brug på telefonen…</button>}
                {d.folderUrl && <a className="btn" href={d.folderUrl} target="_blank" rel="noreferrer">Åbn mappen i Drev</a>}
                {asking
                  ? <><span className="small">Filerne bliver i Drev, men ændringer her sendes ikke længere.</span><button className="btn sm danger-solid" disabled={busy} onClick={() => run(async () => { await post('/api/drive/disconnect'); setAsking(false); })}>Afbryd</button><button className="btn sm" onClick={() => setAsking(false)}>Annullér</button></>
                  : <button className="btn ghost" onClick={() => setAsking(true)}>Afbryd forbindelsen</button>}
              </div>
            </>
          )}
        {error && <div className="banner error">{error}</div>}
        <InfoBox label="Sådan bruger du en enhed mere">
          Start Finstate på den nye computer, og tryk <b>Forbind Google Drev</b> her på samme side. Brug samme klient-id og Google-konto, og skriv den adgangskode til Drev,
          du valgte på den første enhed. Bankforbindelsen (Enable Banking) følger ikke med – den sættes op på hver enhed. Er data ændret to steder på én gang, bliver du spurgt – og den udgave, du vælger fra, gemmes under Versioner.
          Slettede versioner og bilag ligger i Drevs papirkurv i 30 dage.
        </InfoBox>
      </div>
    </div>
  );
}

/** Ændret både her og på en anden enhed: vælg udgave. Intet går tabt. */
export function ConflictDialog() {
  const drive = useStore((s) => (s.drive?.connected ? s.drive.conflict : undefined));
  const save = useStore((s) => s.saveConflict);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!drive && !save) return null;
  const pick = async (mine: boolean) => {
    setBusy(true); setError(undefined);
    try {
      if (save) await resolveSave(mine ? 'local' : 'other');
      else await resolveDrive(mine ? 'local' : 'drive');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="auth-overlay" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
      <div className="auth-page">
        <div className="card auth-card wide">
          <h2 id="conflict-title">Data er ændret to steder</h2>
          <p className="ink2" style={{ margin: 0 }}>
            Du har ændringer her, men der er også gemt ændringer {drive && !save ? <>{drive.device ? <>på <b>{drive.device}</b></> : 'på en anden enhed'} ({when(drive.modifiedAt)})</> : 'på en anden enhed eller i en anden fane'}. Hvilken udgave vil du fortsætte med?
          </p>
          <p className="small muted" style={{ margin: 0 }}>Den udgave, du vælger fra, gemmes under Versioner, så du kan sammenligne og gå tilbage.</p>
          {error && <div className="banner error">{error}</div>}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary" disabled={busy} onClick={() => pick(true)}>Behold udgaven her</button>
            <button className="btn" disabled={busy} onClick={() => pick(false)}>Brug den anden udgave</button>
          </div>
        </div>
      </div>
    </div>
  );
}
