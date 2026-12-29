/**
 * Advarer, når en ændring også rammer et andet financial statement end det, du har åbent – fx en regel, der også
 * omkategoriserer sidste års transaktioner, en import med datoer i et andet år, eller en værdi pr. 31.12. (næste års primo).
 */
import { useEffect, useState } from 'react';
import { otherPeriodsAffected, type Affected } from '../../domain/affected';
import { resolveAll } from '../../domain/classify';
import { useStore } from '../../store/store';
import { undo } from './Undo';

export function OtherYearsGuard() {
  const [info, setInfo] = useState<{ items: Affected[]; open?: string; n: number }>();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsub = useStore.subscribe((s, prev) => {
      // Kun nye ændringer (ikke fortryd/gentag eller indlæsning): den forrige tilstand ligger øverst i fortryd-stakken.
      if (s.data === prev.data || s.redoStack.length || s.undoStack[s.undoStack.length - 1]?.data !== prev.data) return;
      const periods = [...s.data.periods].sort((a, b) => (a.end < b.end ? 1 : -1));
      const open = periods.find((p) => p.id === s.periodId) ?? periods[0];
      if (!open) return;
      const before = prev.data, after = s.data;
      // Lidt senere, så selve ændringen vises først.
      setTimeout(() => {
        const items = otherPeriodsAffected(before, resolveAll(before), after, resolveAll(after), open.id);
        if (!items.length) return;
        setInfo((x) => ({ items, open: open.name, n: (x?.n ?? 0) + 1 }));
        clearTimeout(timer);
        timer = setTimeout(() => setInfo(undefined), 12_000);
      }, 50);
    });
    return () => { unsub(); clearTimeout(timer); };
  }, []);
  if (!info) return null;
  const what = (a: Affected) => [a.txs && `${a.txs} ${a.txs === 1 ? 'transaktion' : 'transaktioner'}`, a.values && `${a.values} ${a.values === 1 ? 'værdi' : 'værdier'}`].filter(Boolean).join(' og ');
  return (
    <div key={info.n} className="years-toast" role="alert">
      <div>
        <b>⚠ Ændringen påvirker også {info.items.map((a) => a.period.name).join(', ')}</b>
        <div className="small">{info.items.map((a) => `${a.period.name}: ${what(a)}`).join(' · ')} – ikke kun {info.open}, som du har åbent.</div>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <button className="btn sm" onClick={() => { undo(); setInfo(undefined); }}>↶ Fortryd</button>
        {info.items.length === 1 && <button className="btn sm ghost" onClick={() => { useStore.getState().setPeriod(info.items[0].period.id); setInfo(undefined); }}>Vis {info.items[0].period.name}</button>}
        <button className="btn sm ghost" onClick={() => setInfo(undefined)} aria-label="OK, luk">OK</button>
      </div>
    </div>
  );
}
