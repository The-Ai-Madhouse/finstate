/**
 * Applås (Mac-appen): Finstate låses op med Touch ID eller din Mac-adgangskode, når du åbner den fra Dock.
 * Efter et kvarter uden aktivitet låses den igen – skærmen dækkes, og ændringer gemmes, når du har låst op.
 * Uden Mac-appen (npm start, demoen) er der ingen applås, og intet her vises.
 */
import { useEffect, useRef, useState } from 'react';
import { flushSave, useStore } from '../../store/store';
import { DEMO } from '../../demo';
import { PHONE } from '../../phone';

interface Ping { lock: boolean; unlocked: boolean; idleMinutes?: number }

// Demoen har ingen server-API (og ingen applås).
export const appPing = (): Promise<Ping | undefined> => DEMO || PHONE ? Promise.resolve(undefined) :
  fetch('/api/app/ping', { cache: 'no-store' }).then((r) => (r.ok ? (r.json() as Promise<Ping>) : undefined)).catch(() => undefined);

export const lockNow = async () => {
  await fetch('/api/app/lock', { method: 'POST' }).catch(() => {});
  useStore.setState({ appLocked: true });
};

/** Vent, til et vindue er låst op (fx efter klik på Finstate i Dock) – og sig så til. */
function usePollUnlock(active: boolean, onUnlocked: () => void) {
  useEffect(() => {
    if (!active) return;
    const t = setInterval(async () => { if ((await appPing())?.unlocked) onUnlocked(); }, 2000);
    return () => clearInterval(t);
  }, [active, onUnlocked]);
}

/** Kører Finstate i Mac-appens eget vindue? Så kan siden selv bede appen om Touch ID. */
const nativeApp = () => (window as unknown as { webkit?: { messageHandlers?: { finstate?: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers?.finstate;

export function LockedCard() {
  const app = nativeApp();
  return (
    <div className="applock-card">
      <span className="brand-mark" aria-hidden>fs<i /></span>
      <h2>Finstate er låst</h2>
      {app ? (
        <>
          <p className="ink2">Godkend med <b>Touch ID</b> eller din Mac-adgangskode for at fortsætte.</p>
          <button className="btn primary" onClick={() => app.postMessage('unlock')}>🔓 Lås op med Touch ID</button>
        </>
      ) : (
        <>
          <p className="ink2">Klik på <b>Finstate</b> i Dock (eller åbn den fra Programmer) og godkend med <b>Touch ID</b> eller din Mac-adgangskode.</p>
          <p className="small muted">Låser op af sig selv her, når du har godkendt.</p>
        </>
      )}
    </div>
  );
}

/** Før appen indlæses: er Finstate låst, så vis låseskærmen, indtil der er låst op. */
export function LockGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<'checking' | 'locked' | 'open'>('checking');
  useEffect(() => { void appPing().then((p) => setState(p?.lock && !p.unlocked ? 'locked' : 'open')); }, []);
  usePollUnlock(state === 'locked', () => setState('open'));
  if (state === 'checking') return <div className="boot">…</div>;
  if (state === 'locked') return <div className="applock"><LockedCard /></div>;
  return <>{children}</>;
}

/** Mens appen kører: lås efter et kvarters inaktivitet, og lås op igen uden at miste ændringer. */
export function AppLockLayer() {
  const locked = useStore((s) => s.appLocked);
  const [info, setInfo] = useState<Ping>();
  const last = useRef({ activity: Date.now(), ping: Date.now() });

  useEffect(() => { void appPing().then(setInfo); }, []);

  useEffect(() => {
    if (!info?.lock || locked) return;
    const idleMs = (info.idleMinutes ?? 15) * 60_000;
    last.current = { activity: Date.now(), ping: Date.now() };
    const onActivity = () => {
      const now = Date.now();
      last.current.activity = now;
      // Højst én gang i minuttet: fortæl serveren, at du stadig er her (udskyder låsen).
      if (now - last.current.ping > 60_000) {
        last.current.ping = now;
        void appPing().then((p) => { if (p && !p.unlocked) useStore.setState({ appLocked: true }); });
      }
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, onActivity, { passive: true });
    const t = setInterval(() => { if (Date.now() - last.current.activity > idleMs) void lockNow(); }, 15_000);
    return () => { for (const e of events) window.removeEventListener(e, onActivity); clearInterval(t); };
  }, [info, locked]);

  usePollUnlock(!!locked, () => { useStore.setState({ appLocked: false }); flushSave(); });

  if (!locked) return null;
  return <div className="applock" role="dialog" aria-modal="true" aria-label="Finstate er låst"><LockedCard /></div>;
}

/** Knap i topbjælken: lås nu (kun med applåsen). */
export function LockButton() {
  const [on, setOn] = useState(false);
  useEffect(() => { void appPing().then((p) => setOn(!!p?.lock)); }, []);
  if (!on) return null;
  return <button className="btn sm" onClick={() => void lockNow()} title={nativeApp() ? 'Lås Finstate (ctrl+cmd+L) – lås op igen med Touch ID' : 'Lås Finstate – lås op igen med Touch ID fra Dock'}>🔒 Lås</button>;
}
