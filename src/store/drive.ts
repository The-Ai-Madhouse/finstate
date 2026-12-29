/**
 * Google Drev set fra browseren: serveren synkroniserer (server/drive.ts) – her spørges jævnligt, om der er kommet
 * noget nyt fra en anden enhed, og så hentes data igen.
 */
import { DEMO } from '../demo';
import type { DriveStatus } from '../../server/drive';
import { saveVersion } from './versions';
import { currentRev, isSaved, keepMine, refreshFromServer, saveNow, setOnSaved, useStore } from './store';

const EVERY = 30_000;
let running: Promise<void> | undefined;

/** Telefonen synkroniserer selv (src/phone) i stedet for via serveren. */
let client: ((keep?: 'local' | 'drive') => Promise<void>) | undefined;
export const setDriveClient = (f: typeof client) => { client = f; };

async function run(keep?: 'local' | 'drive') {
  const s = useStore.getState();
  if (s.authLost || s.appLocked || s.saveConflict) return;
  if (client) return client(keep);
  const r = await fetch('/api/drive/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keep }) });
  if (r.status === 401) { const j = await r.json().catch(() => ({})) as { appLocked?: boolean }; useStore.setState(j.appLocked ? { appLocked: true } : { authLost: true }); return; }
  if (!r.ok) return;
  const status = (await r.json()) as DriveStatus;
  useStore.setState({ drive: status });
  if (status.rev && status.rev !== currentRev() && isSaved()) await refreshFromServer();
}

/** Synkronisér nu. Kører der allerede en, ventes der på den. */
export function syncNow(): Promise<void> {
  return (running ??= run().catch(() => {}).finally(() => { running = undefined; }));
}

/** Konflikt med Google Drev: vælg udgave. Den fravalgte gemmes som automatisk version. */
export async function resolveDrive(keep: 'local' | 'drive') {
  if (!(await saveNow())) throw new Error('Dine seneste ændringer er ikke gemt endnu – prøv igen om lidt.');
  await running;
  await run(keep);
}
/** Konflikt ved gemning (en anden enhed eller fane gemte først): samme valg – den fravalgte bliver også en version. */
export async function resolveSave(keep: 'local' | 'other') {
  if (keep === 'local') return keepMine();
  await saveVersion(useStore.getState().data, 'Dine ændringer (fravalgt)', { auto: true });
  await refreshFromServer(true);
}

/** Kører, mens appen er åben: hvert 30. sekund, når fanen får fokus, og kort efter en ændring er gemt. */
export function startDriveSync(): () => void {
  if (DEMO) return () => {};
  let soon: ReturnType<typeof setTimeout> | undefined;
  const visible = () => {
    if (document.visibilityState === 'visible') void syncNow();
    // Telefonen: appen kan blive lukket lige om lidt – send det sidste nu.
    else if (client) void saveNow().then(syncNow);
  };
  const every = setInterval(() => { if (document.visibilityState === 'visible') void syncNow(); }, EVERY);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('focus', visible);
  setOnSaved(() => {
    if (!useStore.getState().drive?.connected) return;
    if (soon) clearTimeout(soon);
    soon = setTimeout(() => void syncNow(), 3000);
  });
  void syncNow();
  return () => { clearInterval(every); if (soon) clearTimeout(soon); setOnSaved(); document.removeEventListener('visibilitychange', visible); window.removeEventListener('focus', visible); };
}
