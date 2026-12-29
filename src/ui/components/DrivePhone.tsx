import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { PHONE_URL } from '../../phone';
import { post } from '../../store/api';

/** QR-koden, der forbinder telefonen. Den kan ikke bruges uden adgangskoden til Drev. */
export function DrivePhone({ onClose }: { onClose: () => void }) {
  const [qr, setQr] = useState<string>();
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    post<{ code: string }>('/api/drive/phone').then(async ({ code }) => {
      const url = `${PHONE_URL}#pair=${code}`;
      // Altid sort på hvidt – kameraer læser ikke en omvendt kode sikkert.
      const img = await QRCode.toDataURL(url, { errorCorrectionLevel: 'L', margin: 3, width: 720 });
      if (live) { setLink(url); setQr(img); }
    }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, []);
  return (
    <div className="drive-guide">
      <div className="dg-step">
        <h3>Finstate på telefonen</h3>
        <p className="ink2">Hele Finstate på telefonen – også når computeren er slukket. Ændringer går begge veje gennem dit Google Drev. På en anden computer kan du åbne linket i browseren.</p>
        {error ? <div className="banner error"><span>{error}</span></div> : <div className="dg-qr">{qr ? <img src={qr} alt="QR-kode til telefonen" /> : <span className="muted">Laver koden …</span>}</div>}
        <ol className="dg-todo">
          <li><span>Åbn telefonens kamera, og ret det mod koden. Tryk på linket.</span></li>
          <li><span>Læg Finstate på hjemmeskærmen, som telefonen viser.</span></li>
          <li><span>Skriv din <b>adgangskode til Drev</b>.</span></li>
        </ol>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" onClick={onClose}>Færdig</button>
        <button className="btn ghost" disabled={!link} onClick={() => void navigator.clipboard?.writeText(link).then(() => setCopied(true))}>{copied ? '✓ Kopieret' : 'Kopiér linket'}</button>
      </div>
      <div className="small muted">Koden giver adgang til Finstates mappe i Drev, men er låst med din adgangskode til Drev. Del den ikke. Mister du telefonen, så fjern Finstates adgang under Sikkerhed på din Google-konto, og forbind computeren igen.</div>
    </div>
  );
}
