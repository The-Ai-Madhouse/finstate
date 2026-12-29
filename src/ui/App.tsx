import { useEffect } from 'react';
import { GoalsView } from './views/GoalsView';
import { PayslipsView } from './views/PayslipsView';
import { SecuritiesView } from './views/SecuritiesView';
import { SuView } from './views/SuView';
import { SkatView } from './views/SkatView';
import { AttachmentViewer } from './components/AttachmentViewer';
import { OtherYearsGuard } from './components/OtherYearsGuard';
import { UndoLayer } from './components/Undo';
import { StatementSwitcher } from './components/PeriodPrompt';
import { NEEDS_REVIEW } from '../domain/classify';
import { inPeriod } from '../domain/engine';
import { useEngine, usePeriod } from '../store/actions';
import { goBack, goForward, useStore, type View } from '../store/store';
import { VERSION_DETAILS, VERSION_LABEL } from '../version';
import { DEMO } from '../demo';
import { PHONE } from '../phone';
import { AppLockLayer, LockButton } from './components/AppLock';
import { ViewHelp, nextStepOf, useGuide } from './components/Guide';
import { BalanceView } from './views/BalanceView';
import { ImportView } from './views/ImportView';
import { LedgerView } from './views/LedgerView';
import { OverviewView } from './views/OverviewView';
import { SettingsView } from './views/SettingsView';
import { SlidesView } from './views/SlidesView';
import { StatementView } from './views/StatementView';
import { TransfersView } from './views/TransfersView';
import { VersionsView } from './views/VersionsView';
import { BudgetView } from './views/BudgetView';
import { PairDialog } from './components/PairDialog';
import { ConflictDialog, DriveChip, useDriveSync } from './components/DriveSync';
import { NavCallout, useNavFocus } from './components/NavFocus';

/** Små ikoner til arbejdstrinnene (tegnet med currentColor, så de følger lys/mørk og aktiv). */
const ic = (d: React.ReactNode) => <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;
const STEP_ICON: Record<string, React.ReactNode> = {
  // bakke med pil ned
  import: ic(<><path d="M8 2.5v7" /><path d="M5 6.8 8 9.8l3-3" /><path d="M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" /></>),
  // mærkat
  ledger: ic(<><path d="M2.5 3.5v4l6 6 5-5-6-6h-4a1 1 0 0 0-1 1Z" /><circle cx="5.5" cy="5.5" r="1" /></>),
  // pile frem og tilbage
  transfers: ic(<><path d="M3 5.5h9.5" /><path d="m10 3 2.5 2.5L10 8" /><path d="M13 10.5H3.5" /><path d="M6 8l-2.5 2.5L6 13" /></>),
  // vægt
  balance: ic(<><path d="M8 2.5v11" /><path d="M5 13.5h6" /><path d="M3 4.5h10" /><path d="m4.5 4.5-2 4.5a2 2 0 0 0 4 0Z" /><path d="m11.5 4.5-2 4.5a2 2 0 0 0 4 0Z" /></>),
};

/** Arbejdstrin: her skal brugeren gøre noget → ikon med trinnummer, der bliver til ✓. */
const WORK: { id: View; label: string; n: number; steps: string[] }[] = [
  { id: 'import', label: 'Importér', n: 1, steps: ['import'] },
  { id: 'ledger', label: 'Kategorisér', n: 2, steps: ['ledger'] },
  { id: 'transfers', label: 'Overførsler', n: 3, steps: ['transfers'] },
  { id: 'balance', label: 'Aktiver & passiver', n: 4, steps: ['balance'] },
];
/** Resultater: bygges af trinnene → ingen flueben, men "klar". */
const RESULTS: { id: View; label: string; icon: string }[] = [
  { id: 'statement', label: 'Regnskab', icon: '≡' },
  { id: 'slides', label: 'Slideshow', icon: '▶' },
];

export function App() {
  // Frem/tilbage med tastaturet: ⌘[ / ⌘] (Mac) og alt+← / alt+→ – ikke mens man skriver i et felt.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const el = ev.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const back = (ev.metaKey && ev.key === '[') || (ev.altKey && ev.key === 'ArrowLeft');
      const fwd = (ev.metaKey && ev.key === ']') || (ev.altKey && ev.key === 'ArrowRight');
      if (back) { ev.preventDefault(); goBack(); } else if (fwd) { ev.preventDefault(); goForward(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const saveMode = useStore((s) => s.saveStatus.mode);
  const localMode = useStore((s) => s.saveStatus.local);
  const drive = useStore((s) => s.drive?.connected);
  const view = useStore((s) => s.view);
  const engine = useEngine();
  const period = usePeriod();
  const guide = useGuide();
  const nextStep = nextStepOf(guide);
  const workDone = WORK.map((w) => {
    const steps = guide.filter((g) => w.steps.includes(g.id));
    return { label: w.label, done: steps.length > 0 && steps.every((g) => g.status === 'done') };
  });
  const missing = workDone.filter((w) => !w.done).map((w) => w.label);
  const ready = !!period && missing.length === 0;
  const reviewCount = period
    ? engine.data.txs.filter((t) => inPeriod(t, period) && t.date > engine.data.settings.bookStart && NEEDS_REVIEW.has(engine.resolved.get(t.id)!.source)).length
    : 0;
  // "Gå til …": rul hen til målet og markér det tydeligt.
  useNavFocus();
  useDriveSync();
  return (
    <div className="app">
      <Layers />
      <AppLockLayer />
      <nav className="nav" aria-label="Hovedmenu">
        <div className="brand"><span className="brand-mark" aria-hidden>fs<i /></span>Finstate {DEMO ? <small className="demo-tag" title="Fiktive data, der kun ligger i denne fane – intet gemmes">demo</small> : <small>{PHONE ? 'i browseren' : 'lokalt & privat'}</small>}</div>
        <StatementSwitcher />
        <NavItem id="overview" label="Overblik" icon={<span className="step">⌂</span>} />

        <div className="nav-label">Dagligt budget</div>
        <NavItem id="budget" label="Abonnementer" icon={<span className="step bud-ic">◷</span>} />
        <NavItem id="goals" label="Mål" icon={<span className="step goal-ic">★</span>} />

        <div className="nav-label">Arbejdsgang</div>
        <div className="nav-work">
          {WORK.map((w) => {
            const steps = guide.filter((g) => w.steps.includes(g.id));
            const done = steps.length > 0 && steps.every((g) => g.status === 'done');
            return (
              <NavItem key={w.id} id={w.id} label={w.label} disabled={!period}
                icon={<span className={`step work ${done ? 'done' : period && nextStep?.view === w.id ? 'current' : ''}`} title={`Trin ${w.n}${done ? ' · færdig' : nextStep?.view === w.id ? ' · næste trin' : ''}`}>
                  {STEP_ICON[w.id]}<i className="step-n" aria-label={`Trin ${w.n}`}>{done ? '✓' : w.n}</i>
                </span>}
                extra={w.id === 'ledger' && reviewCount > 0 ? <span className="badge">{reviewCount}</span> : undefined} />
            );
          })}
        </div>

        <div className="nav-label">Resultat</div>
        {RESULTS.map((r) => (
          <NavItem key={r.id} id={r.id} label={r.label} disabled={!period}
            icon={<span className="step result">{r.icon}</span>}
            extra={ready ? <span className="ready" title="Alle arbejdstrin er færdige">klar</span> : undefined}
            title={ready ? undefined : `Kan ses undervejs – bliver endelig, når ${missing.join(', ')} er færdig${missing.length > 1 ? 'e' : ''}`} />
        ))}

        <div className="nav-tools">
          <NavItem id="skat" label="Skat" icon={<span className="step">§</span>} />
          <NavItem id="su" label="SU" icon={<span className="step">◈</span>} />
          <NavItem id="securities" label="Værdipapirer" icon={<span className="step">↗</span>} />
          <NavItem id="payslips" label="Lønsedler" icon={<span className="step">▤</span>} />
          <NavItem id="settings" label="Indstillinger" icon={<span className="step">⚙</span>} />
        </div>
        <div className="nav-foot">
          {DEMO ? 'Demo med fiktive data – intet gemmes, og dine rigtige data røres ikke.' : <>{drive ? 'Synkroniseres krypteret med dit eget Google Drev.' : 'Data forlader aldrig din computer.'} {saveMode === 'error' ? 'Kunne ikke gemme.' : PHONE ? 'Kopien her er også krypteret.' : localMode ? drive ? '' : 'Krypteret og kører kun på din computer.' : 'Krypteret og kræver login med 2FA.'}</>}
          <div className="nav-version" title={VERSION_DETAILS}>{VERSION_LABEL}</div>
        </div>
      </nav>
      <div className="main">
        <TopBar />
        <div className="content" data-view={view} key={view}>
          {hasHelp(view) && <div className="no-print" style={{ marginBottom: 16 }}><ViewHelp view={view} /></div>}
          <Pages view={view} />
        </div>
      </div>
    </div>
  );
}

export const hasHelp = (view: View) => !['overview', 'budget', 'goals', 'payslips', 'securities', 'su', 'skat'].includes(view);

/** Siden selv – ens på computeren og telefonen. */
export function Pages({ view }: { view: View }) {
  return (
    <>
      {view === 'overview' && <OverviewView />}
      {view === 'import' && <ImportView />}
      {view === 'ledger' && <LedgerView />}
      {view === 'transfers' && <TransfersView />}
      {view === 'balance' && <BalanceView />}
      {view === 'statement' && <StatementView />}
      {view === 'slides' && <SlidesView />}
      {view === 'settings' && <SettingsView />}
      {view === 'versions' && <VersionsView />}
      {view === 'budget' && <BudgetView />}
      {view === 'goals' && <GoalsView />}
      {view === 'payslips' && <PayslipsView />}
      {view === 'securities' && <SecuritiesView />}
      {view === 'su' && <SuView />}
      {view === 'skat' && <SkatView />}
    </>
  );
}

/** Dialoger og beskeder, der ligger oven på siden. */
export function Layers() {
  return (
    <>
      <PairDialog />
      <ConflictDialog />
      <NavCallout />
      <UndoLayer />
      <AttachmentViewer />
      <OtherYearsGuard />
    </>
  );
}

function NavItem({ id, label, icon, extra, title, disabled }: { id: View; label: string; icon: React.ReactNode; extra?: React.ReactNode; title?: string; disabled?: boolean }) {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  return (
    <button className={view === id ? 'active' : ''} disabled={disabled} onClick={() => setView(id)} aria-current={view === id ? 'page' : undefined}
      title={disabled ? 'Start et financial statement først (øverst i menuen)' : title}>
      {icon}
      {label}
      {extra && <span className="nav-extra">{extra}</span>}
    </button>
  );
}

function TopBar() {
  const view = useStore((s) => s.view);
  const storageError = useStore((s) => s.storageError);
  const save = useStore((s) => s.saveStatus);
  const setView = useStore((s) => s.setView);
  const period = usePeriod();
  return (
    <>
      <div className="topbar">
        <NavArrows />
        {view === 'budget'
          ? <span className="crumb">Dagligt budget · <b>Abonnementer & regninger</b> <span className="muted">(adskilt fra financial statementet)</span></span>
          : view === 'skat'
          ? <span className="crumb">Formue · <b>Skat</b> <span className="muted">(vejledende – regnes på din enhed, Skats årsopgørelse er facit)</span></span>
          : view === 'su'
          ? <span className="crumb">Formue · <b>SU og fribeløb</b> <span className="muted">(vejledende – SU's indkomstkontrol bygger på Skats tal)</span></span>
          : view === 'securities'
          ? <span className="crumb">Formue · <b>Værdipapirer</b> <span className="muted">(kurser er vejledende – dine egne værdier tæller)</span></span>
          : view === 'payslips'
          ? <span className="crumb">Bilag · <b>Lønsedler</b> <span className="muted">(læses og gemmes krypteret)</span></span>
          : view === 'goals'
          ? <span className="crumb">Dagligt budget · <b>Mål</b> <span className="muted">(planlægning – flytter ingen penge)</span></span>
          : period
          ? <span className="crumb">Financial statement · <b>{period.name}</b> <span className="muted">({period.start} – {period.end})</span></span>
          : <span className="crumb muted">Intet financial statement valgt</span>}
        <span className="spacer" />
        {DEMO
          ? <DemoChip />
          : save.mode === 'file'
          ? <span className="chip user" title={`Krypteret (AES-256) i ${save.dir}/finstate.json${save.savedAt ? ` · senest gemt ${new Date(save.savedAt).toLocaleString('da-DK')}` : ''}`}>🔒 Krypteret og gemt</span>
          : save.mode === 'error' ? <span className="chip review" title={save.error}>⚠ Ikke gemt</span> : null}
        <DriveChip />
        <LockButton />
        <button className="btn sm" onClick={() => setView('versions')} title="Gem en version (milepæl), se ændringer siden – og gå tilbage">🕘 Versioner</button>
      </div>
      {storageError && <div className="banner error" style={{ margin: '12px 24px 0' }}>{storageError}</div>}
      {save.mode === 'error' && save.error && <div className="banner warn" style={{ margin: '12px 24px 0' }}>{save.error}</div>}
    </>
  );
}

/** Demo: en tydelig, men diskret markering – og en knap, der starter demoen forfra. */
function DemoChip() {
  return (
    <span className="demo-chip" title="Alt her er opdigtet. Ændringer ligger kun i denne fane og forsvinder, når siden genindlæses.">
      <span className="demo-dot" aria-hidden />Demo · fiktive data
      <button className="linkish" onClick={() => { if (confirm('Start demoen forfra? Dine ændringer i demoen forsvinder.')) location.reload(); }}>Nulstil</button>
    </span>
  );
}

/** Frem/tilbage i hjørnet – samme som browserens knapper (og alt+← / alt+→). Mac-appen har ingen andre. */
function NavArrows() {
  const back = useStore((s) => s.navBack);
  const fwd = useStore((s) => s.navForward);
  return (
    <span className="nav-arrows no-print">
      <button className="nav-arrow" onClick={goBack} disabled={!back} aria-label="Tilbage" title="Tilbage (alt+←)">‹</button>
      <button className="nav-arrow" onClick={goForward} disabled={!fwd} aria-label="Frem" title="Frem (alt+→)">›</button>
    </span>
  );
}
