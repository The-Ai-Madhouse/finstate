import { useEffect, useState } from 'react';
import { AttachmentViewer } from '../ui/components/AttachmentViewer';
import { useNavFocus } from '../ui/components/NavFocus';
import { BudgetView } from '../ui/views/BudgetView';
import { GoalsView } from '../ui/views/GoalsView';
import { OverviewView } from '../ui/views/OverviewView';
import { StatementView } from '../ui/views/StatementView';
import { usePeriod } from '../store/actions';
import { useStore, type View } from '../store/store';
import { VERSION_LABEL } from '../version';
import { lock, refresh } from './source';

const TABS: { id: View; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overblik', icon: '⌂' },
  { id: 'budget', label: 'Abonnementer', icon: '◷' },
  { id: 'goals', label: 'Mål', icon: '★' },
  { id: 'statement', label: 'Regnskab', icon: '≡' },
];
const clock = (d: Date) => d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });

export function PhoneApp() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const setPeriod = useStore((s) => s.setPeriod);
  const data = useStore((s) => s.data);
  const notice = useStore((s) => s.readOnlyNotice);
  const period = usePeriod();
  const [at, setAt] = useState(() => new Date());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [menu, setMenu] = useState(false);
  const [toast, setToast] = useState(false);
  useNavFocus();

  const update = async () => {
    setBusy(true);
    try { await refresh(); setAt(new Date()); setError(undefined); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  // Hent det nyeste, når man vender tilbage til appen.
  useEffect(() => {
    const f = () => { if (document.visibilityState === 'visible') void update(); };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  useEffect(() => {
    if (!notice) return;
    setToast(true);
    const t = setTimeout(() => setToast(false), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const periods = [...data.periods].sort((a, b) => (a.end < b.end ? 1 : -1));
  const leave = async (all: boolean) => { await lock(all); location.replace(location.pathname); };
  return (
    <div className="phone">
      <header className="phone-top">
        {periods.length > 0 && view !== 'budget' && view !== 'goals'
          ? <select aria-label="Financial statement" value={period?.id} onChange={(e) => setPeriod(e.target.value)}>{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          : <b>{TABS.find((t) => t.id === view)?.label}</b>}
        <span className="spacer" />
        <button className={`chip ${error ? 'review' : 'user'}`} onClick={() => setMenu(!menu)} aria-expanded={menu}>{busy ? '☁ Henter …' : error ? '⚠ Ikke opdateret' : `☁ Hentet ${clock(at)}`}</button>
      </header>
      {menu && (
        <div className="card phone-menu">
          {error && <div className="banner warn small"><span>{error}</span></div>}
          <div className="small ink2">Data kommer fra dit Google Drev og kan kun ses her. Ret dem på computeren.</div>
          <button className="btn primary" disabled={busy} onClick={() => void update()}>Hent nyeste</button>
          <button className="btn" onClick={() => void leave(false)}>Lås</button>
          <button className="btn ghost" onClick={() => { if (confirm('Fjern Finstate fra denne telefon? Dine data i Google Drev og på computeren påvirkes ikke.')) void leave(true); }}>Fjern fra telefonen</button>
          <div className="small muted">{VERSION_LABEL}</div>
        </div>
      )}
      <main className="content" data-view={view} key={view}>
        {(view === 'overview' || view === 'statement') && !period
          ? <div className="card">Der er ikke startet et financial statement endnu. Det gør du på computeren.</div>
          : view === 'budget' ? <BudgetView /> : view === 'goals' ? <GoalsView /> : view === 'statement' ? <StatementView /> : <OverviewView />}
      </main>
      <AttachmentViewer />
      {toast && <div className="phone-toast" role="status">Det kan kun gøres på computeren.</div>}
      <nav className="phone-tabs" aria-label="Hovedmenu">
        {TABS.map((t) => <button key={t.id} className={view === t.id ? 'on' : ''} aria-current={view === t.id ? 'page' : undefined} onClick={() => setView(t.id)}><i aria-hidden>{t.icon}</i>{t.label}</button>)}
      </nav>
    </div>
  );
}
