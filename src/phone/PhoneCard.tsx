import { useState } from 'react';
import { syncNow } from '../store/drive';
import { saveNow, useStore } from '../store/store';
import { InfoBox } from '../ui/components/common';
import { lock, unsynced } from './source';

/** Indstillinger → Backup & data på telefonen: forbindelsen til Google Drev, lås og fjern. */
export function PhoneCard() {
  const d = useStore((s) => s.drive);
  const [busy, setBusy] = useState(false);
  const run = async () => { setBusy(true); await saveNow(); await syncNow(); setBusy(false); };
  const leave = async (all: boolean) => {
    await run();
    if (all && !confirm(unsynced()
      ? 'Der er ændringer på telefonen, som ikke er sendt til Google Drev endnu. De går tabt, hvis du fjerner Finstate nu. Fjern alligevel?'
      : 'Fjern Finstate og dine data fra denne telefon? Data i Google Drev og på computeren påvirkes ikke.')) return;
    await lock(all);
    location.replace(location.pathname);
  };
  return (
    <div className="card">
      <h2>Telefonen og Google Drev</h2>
      <div className="col" style={{ gap: 12 }}>
        <div className="small ink2">Data ligger krypteret på telefonen og i dit Google Drev. Ændringer sendes automatisk efter få sekunder{d?.lastSyncAt ? <> · senest synkroniseret {new Date(d.lastSyncAt).toLocaleString('da-DK', { dateStyle: 'medium', timeStyle: 'short' })}</> : null}.</div>
        {d?.error && <div className="banner warn small"><span>{d.error}{d.needsReconnect && ' Lav en ny QR-kode på computeren: Indstillinger → Backup & data → Brug på telefonen.'}</span></div>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>{busy ? 'Synkroniserer …' : 'Synkronisér nu'}</button>
          {d?.folderUrl && <a className="btn" href={d.folderUrl} target="_blank" rel="noreferrer">Åbn mappen i Drev</a>}
          <button className="btn" disabled={busy} onClick={() => void leave(false)}>Lås</button>
          <button className="btn ghost danger" disabled={busy} onClick={() => void leave(true)}>Fjern fra telefonen</button>
        </div>
        <InfoBox label="Det gøres på computeren">
          Bankforbindelsen, nye aktiekurser og kommunesatser hentes på computeren, fordi de tjenester ikke tillader det fra en webside. Resultatet kommer med hertil.
        </InfoBox>
      </div>
    </div>
  );
}
