import { useEffect, useState } from 'react';
import { Layers, Pages, hasHelp } from '../ui/App';
import { useDriveSync } from '../ui/components/DriveSync';
import { ViewHelp } from '../ui/components/Guide';
import { useNavFocus } from '../ui/components/NavFocus';
import { StatementSwitcher } from '../ui/components/PeriodPrompt';
import { redo, undo } from '../ui/components/Undo';
import { usePeriod } from '../store/actions';
import { goBack, useStore, type View } from '../store/store';
import { VERSION_LABEL } from '../version';
import { unsynced } from './source';

/** De faste faner – resten ligger under Mere. */
const TABS: { id: View; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overblik', icon: '⌂' },
  { id: 'ledger', label: 'Kategorisér', icon: '◇' },
  { id: 'budget', label: 'Budget', icon: '◷' },
  { id: 'statement', label: 'Regnskab', icon: '≡' },
];
const MORE: { title: string; items: { id: View; label: string; icon: string }[] }[] = [
  { title: 'Dagligt budget', items: [{ id: 'budget', label: 'Abonnementer', icon: '◷' }, { id: 'goals', label: 'Mål', icon: '★' }] },
  { title: 'Arbejdsgang', items: [{ id: 'import', label: 'Importér', icon: '↓' }, { id: 'transfers', label: 'Overførsler', icon: '⇄' }, { id: 'balance', label: 'Aktiver & passiver', icon: '⚖︎' }] },
  { title: 'Resultat', items: [{ id: 'slides', label: 'Slideshow', icon: '▷' }] },
  { title: 'Formue og skat', items: [{ id: 'skat', label: 'Skat', icon: '§' }, { id: 'su', label: 'SU', icon: '◈' }, { id: 'securities', label: 'Værdipapirer', icon: '↗' }, { id: 'payslips', label: 'Lønsedler', icon: '▤' }] },
  { title: 'Finstate', items: [{ id: 'versions', label: 'Versioner', icon: '↺' }, { id: 'settings', label: 'Indstillinger', icon: '⚙︎' }] },
];
/** Sider, der kræver et financial statement. */
const NEEDS_PERIOD: View[] = ['import', 'ledger', 'transfers', 'balance', 'statement', 'slides'];

export function PhoneApp() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const back = useStore((s) => s.navBack);
  const canUndo = useStore((s) => s.undoStack.length > 0);
  const canRedo = useStore((s) => s.redoStack.length > 0);
  const save = useStore((s) => s.saveStatus);
  const period = usePeriod();
  const [more, setMore] = useState(false);
  useNavFocus();
  useDriveSync();
  useEffect(() => setMore(false), [view]);
  const go = (v: View) => { setMore(false); setView(v); };
  const inTabs = TABS.some((t) => t.id === view);
  return (
    <div className="phone">
      <header className="phone-top">
        <button className="nav-arrow" onClick={goBack} disabled={!back} aria-label="Tilbage">‹</button>
        <div className="nav"><StatementSwitcher /></div>
        <span className="spacer" />
        <button className="nav-arrow" onClick={undo} disabled={!canUndo} aria-label="Fortryd">↶</button>
        <button className="nav-arrow" onClick={redo} disabled={!canRedo} aria-label="Gentag">↷</button>
        <SyncChip />
      </header>
      {save.mode === 'error' && save.error && <div className="banner warn" style={{ margin: '4px 16px 0' }}>{save.error}</div>}
      <main className="content" data-view={view} key={view}>
        {NEEDS_PERIOD.includes(view) && !period && view !== 'import'
          ? <div className="card">Start et financial statement først – tryk på knappen øverst.</div>
          : <>{hasHelp(view) && <div className="no-print" style={{ marginBottom: 14 }}><ViewHelp view={view} /></div>}<Pages view={view} /></>}
      </main>
      <Layers />
      {more && (
        <div className="phone-more" role="dialog" aria-modal="true" aria-label="Alle sider" onClick={(e) => { if (e.target === e.currentTarget) setMore(false); }}>
          <div className="phone-sheet">
            {MORE.map((g) => (
              <section key={g.title}>
                <h2>{g.title}</h2>
                <div className="phone-links">{g.items.map((x) => (
                  <button key={x.id} className={view === x.id ? 'on' : ''} disabled={!period && NEEDS_PERIOD.includes(x.id)} onClick={() => go(x.id)}><i aria-hidden>{x.icon}</i>{x.label}</button>
                ))}</div>
              </section>
            ))}
            <div className="small muted">{VERSION_LABEL}</div>
          </div>
        </div>
      )}
      <nav className="phone-tabs" aria-label="Hovedmenu">
        {TABS.map((t) => <button key={t.id} className={!more && view === t.id ? 'on' : ''} aria-current={view === t.id ? 'page' : undefined} onClick={() => go(t.id)}><i aria-hidden>{t.icon}</i>{t.label}</button>)}
        <button className={more || !inTabs ? 'on' : ''} aria-expanded={more} onClick={() => setMore(!more)}><i aria-hidden>•••</i>Mere</button>
      </nav>
    </div>
  );
}

/** Er alt i Drev? Tryk for at se mere. */
function SyncChip() {
  const d = useStore((s) => s.drive);
  const savedAt = useStore((s) => s.saveStatus.savedAt);
  const setView = useStore((s) => s.setView);
  const waiting = !!savedAt && (!d?.lastSyncAt || savedAt > d.lastSyncAt) && unsynced();
  const text = d?.needsReconnect ? '⚠ Drev' : d?.error ? (waiting ? '⚠ Kun her' : '⚠ Uden net') : waiting ? '☁ Sender' : '☁ Gemt';
  return <button className={`chip ${d?.error ? 'review' : 'user'}`} title={d?.error} onClick={() => setView('settings', 'data')}>{text}</button>;
}
