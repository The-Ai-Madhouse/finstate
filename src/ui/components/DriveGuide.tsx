import { useState, type ReactNode } from 'react';

const KEY = 'finstate:ui:driveGuide';
/** Knap eller felt, som det hedder på Googles (engelske) side. */
const G = ({ children }: { children: ReactNode }) => <span className="g-label">{children}</span>;

interface Step { title: string; why: string; url?: string; open?: string; todo: ReactNode[]; note?: ReactNode; next: string }

const STEPS: Step[] = [
  {
    title: 'Opret et projekt', why: 'Et projekt er bare en mappe hos Google til Finstates adgang. Det er gratis og kræver ikke betalingskort.',
    url: 'https://console.cloud.google.com/projectcreate', open: 'Åbn "Nyt projekt" hos Google',
    todo: [
      <>Log ind med den Google-konto, hvis Drev du vil bruge. Første gang skal du sige ja til Googles vilkår.</>,
      <>Skriv <b>Finstate</b> i feltet <G>Project name</G>.</>,
      <>Tryk <G>Create</G>, og vent et øjeblik, til projektet er klar.</>,
    ],
    next: 'Projektet er oprettet',
  },
  {
    title: 'Slå Google Drive til', why: 'Så må projektet bruge Google Drev.',
    url: 'https://console.cloud.google.com/apis/library/drive.googleapis.com', open: 'Åbn Google Drive API',
    todo: [
      <>Tjek, at der står <b>Finstate</b> øverst til venstre. Står der et andet projekt, så klik på navnet og vælg Finstate.</>,
      <>Tryk på den blå knap <G>Enable</G>. Står der <G>Manage</G> i stedet, er det allerede slået til.</>,
    ],
    next: 'Det er slået til',
  },
  {
    title: 'Giv adgangen et navn', why: 'Google vil vide, hvad der beder om adgang. Det er kun dig selv, der ser det.',
    url: 'https://console.cloud.google.com/auth/overview', open: 'Åbn Google Auth Platform',
    todo: [
      <>Tryk <G>Get started</G>.</>,
      <><G>App name</G>: skriv <b>Finstate</b>. <G>User support email</G>: vælg din egen. Tryk <G>Next</G>.</>,
      <><G>Audience</G>: vælg <G>External</G>, og tryk <G>Next</G>.</>,
      <><G>Contact information</G>: skriv din egen e-mail, og tryk <G>Next</G>.</>,
      <>Sæt flueben ved vilkårene, og tryk <G>Continue</G> og så <G>Create</G>.</>,
    ],
    next: 'Navnet er på plads',
  },
  {
    title: 'Gør adgangen varig', why: 'Springer du det her over, afbryder Google forbindelsen efter 7 dage.',
    url: 'https://console.cloud.google.com/auth/audience', open: 'Åbn Audience',
    todo: [
      <>Find <G>Publishing status</G>, og tryk <G>Publish app</G>.</>,
      <>Bekræft i vinduet. Nu skal der stå <G>In production</G>.</>,
    ],
    note: <>"Publish" lyder voldsomt, men ingen kan se dine data. Det betyder kun, at adgangen ikke udløber. Du behøver ikke sende noget til godkendelse.</>,
    next: 'Der står "In production"',
  },
  {
    title: 'Lav et klient-id', why: 'Det er de to koder, Finstate skal bruge for at forbinde.',
    url: 'https://console.cloud.google.com/auth/clients', open: 'Åbn Clients',
    todo: [
      <>Tryk <G>Create client</G>.</>,
      <><G>Application type</G>: vælg <G>TVs and Limited Input devices</G>. Det skal være netop den – ikke "Web" eller "Desktop".</>,
      <>Tryk <G>Create</G>. Nu vises <G>Client ID</G> og <G>Client secret</G>.</>,
      <>Kopiér begge ind herunder <b>med det samme</b> – hemmeligheden vises kun denne ene gang. Gem dem også i din adgangskodeapp til din næste computer.</>,
    ],
    next: '',
  },
];

const read = () => { try { return Math.min(STEPS.length - 1, Math.max(0, Number(localStorage.getItem(KEY)) || 0)); } catch { return 0; } };
export const forgetDriveGuide = () => { try { localStorage.removeItem(KEY); } catch { /* ok */ } };

/** Opsætningen hos Google, ét trin ad gangen. Man kommer tilbage til samme trin. children: felterne, der vises på sidste trin. */
export function DriveGuide({ children, onCancel }: { children: ReactNode; onCancel: () => void }) {
  const [i, setI] = useState(read);
  const go = (n: number) => { setI(n); try { localStorage.setItem(KEY, String(n)); } catch { /* ok */ } };
  const s = STEPS[i];
  const last = i === STEPS.length - 1;
  return (
    <div className="drive-guide">
      <div className="dg-dots" role="group" aria-label="Trin i opsætningen">
        {STEPS.map((x, n) => (
          <button key={x.title} type="button" className={n === i ? 'on' : n < i ? 'done' : ''} onClick={() => go(n)} aria-current={n === i ? 'step' : undefined} aria-label={`Trin ${n + 1}: ${x.title}`} title={x.title}>{n < i ? '✓' : n + 1}</button>
        ))}
      </div>
      <div className="dg-step" key={i}>
        <div className="small muted">Trin {i + 1} af {STEPS.length}</div>
        <h3>{s.title}</h3>
        <p className="ink2">{s.why}</p>
        <a className="btn primary" href={s.url} target="_blank" rel="noreferrer">{s.open} ↗</a>
        <ol className="dg-todo">{s.todo.map((t, n) => <li key={n}><span>{t}</span></li>)}</ol>
        {s.note && <div className="banner info small"><span>{s.note}</span></div>}
      </div>
      {last && children}
      {!last && (
        <div className="row" style={{ gap: 8 }}>
          {i > 0 && <button type="button" className="btn" onClick={() => go(i - 1)}>← Tilbage</button>}
          <button type="button" className="btn primary" onClick={() => go(i + 1)}>{s.next} →</button>
          <button type="button" className="btn ghost" onClick={onCancel}>Annullér</button>
        </div>
      )}
      {last && <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => go(i - 1)}>← Forrige trin</button>}
    </div>
  );
}
