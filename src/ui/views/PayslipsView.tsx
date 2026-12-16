/**
 * Lønsedler: alle lønsedler, der er gemt på en transaktion – og upload af nye. En ny lønseddel læses lokalt, og Finstate
 * foreslår den indbetaling, den hører til (ud fra udbetalingsdag og beløb). Derefter åbnes Opdel med det hele udfyldt.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { dateDa, kr } from '../../domain/format';
import { matchPayslip, type Payslip, type PayslipMatch } from '../../domain/payslip';
import type { Attachment, Tx } from '../../domain/types';
import { useEngine } from '../../store/actions';
import { attachmentBlob, updateAttachment } from '../../store/attachments';
import { viewAttachment } from '../components/AttachmentViewer';
import { useStore } from '../../store/store';
import { Empty, InfoBox, Money, Tile } from '../components/common';
import { SplitDialog } from '../components/SplitDialog';
import { readPayslip } from '../payslipPdf';

interface Upload { key: string; file: File; p?: Payslip; error?: string; matches: PayslipMatch[]; pick?: string }

const iso = (d?: string) => (d ? dateDa(d) : '–');
const periodText = (p?: { periodFrom?: string; periodTo?: string }) => (p?.periodFrom && p.periodTo ? `${dateDa(p.periodFrom)} – ${dateDa(p.periodTo)}` : '');

export function PayslipsView() {
  const e = useEngine();
  const accounts = useStore((s) => s.data.accounts);
  const showTx = useStore((s) => s.showTx);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [over, setOver] = useState(false);
  const [split, setSplit] = useState<{ txId: string; slip?: { p: Payslip; file: File }; uploadKey?: string }>();
  const accName = (id: string) => accounts.find((a) => a.id === id)?.name ?? '';

  // Alle gemte lønsedler (vedhæftninger, der er lønsedler), nyeste først.
  const saved = useMemo(() => {
    const rows: { tx: Tx; a: Attachment }[] = [];
    for (const t of e.data.txs) for (const a of t.attachments ?? []) if (a.payslip || /^lønseddel/i.test(a.label ?? '')) rows.push({ tx: t, a });
    return rows.sort((x, y) => (y.a.payslip?.periodFrom ?? y.tx.date).localeCompare(x.a.payslip?.periodFrom ?? x.tx.date));
  }, [e.data.txs]);
  // Lønsedler gemt med en ældre aflæsning (fx uden lønsystem): læs dem igen i baggrunden og opdatér oplysningerne.
  const refreshed = useRef(new Set<string>());
  useEffect(() => {
    for (const { tx, a } of saved) {
      if ((a.payslip?.provider && a.payslip.gross !== undefined) || refreshed.current.has(a.id)) continue;
      refreshed.current.add(a.id);
      void (async () => {
        try {
          const p = await readPayslip(new File([await attachmentBlob(a)], a.name, { type: a.type }));
          if (p.missing.length) return;
          const { periodFrom, periodTo, payDate, gross, net, provider } = p;
          updateAttachment(tx.id, a.id, { payslip: { periodFrom, periodTo, payDate, gross, net, provider } });
        } catch { /* filen findes ikke længere – vis det, vi har */ }
      })();
    }
  }, [saved]);
  const year = new Date().getFullYear().toString();
  const thisYear = saved.filter((r) => (r.a.payslip?.payDate ?? r.tx.date).startsWith(year));
  const grossYear = thisYear.reduce((s, r) => s + (r.a.payslip?.gross ?? 0), 0);
  const netYear = thisYear.reduce((s, r) => s + (r.a.payslip?.net ?? r.tx.amount), 0);

  const addFiles = async (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      const key = `${file.name}-${file.size}-${Math.random()}`;
      setUploads((u) => [...u, { key, file, matches: [] }]);
      try {
        const p = await readPayslip(file);
        const matches = p.missing.length ? [] : matchPayslip(p, e.data.txs);
        setUploads((u) => u.map((x) => (x.key === key ? {
          ...x, p, matches, pick: matches[0]?.tx.id,
          error: p.missing.length ? `Kunne ikke finde ${p.missing.join(', ')} – er det en lønseddel med tekst (ikke en scanning)?` : undefined,
        } : x)));
      } catch (err) {
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: `Kunne ikke læses: ${(err as Error).message}` } : x)));
      }
    }
  };

  const splitTx = split ? e.txById.get(split.txId) : undefined;
  return (
    <div className="stack">
      <h1>Lønsedler</h1>
      <div className="tiles bud-tiles">
        <Tile label={`Løn før skat i ${year}`} value={kr(grossYear)} delta={`fra ${thisYear.length} ${thisYear.length === 1 ? 'lønseddel' : 'lønsedler'}`} />
        <Tile label={`Udbetalt i ${year}`} value={kr(netYear)} delta={grossYear ? `${Math.round((1 - netYear / grossYear) * 100)} % gik til skat, ATP, pension m.m.` : 'efter skat og træk'} />
        <Tile label="Lønsedler i alt" value={String(saved.length)} delta="gemt krypteret i datamappen" />
      </div>

      <div className="card">
        <h2>Tilføj lønsedler</h2>
        <label className={`drop ${over ? 'over' : ''}`} tabIndex={0}
          onDragOver={(ev) => { ev.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(ev) => { ev.preventDefault(); setOver(false); void addFiles(ev.dataTransfer.files); }}>
          <input type="file" accept="application/pdf,.pdf" multiple hidden onChange={(ev) => { if (ev.target.files) void addFiles(ev.target.files); ev.target.value = ''; }} />
          <b>Træk lønsedler (PDF) herind</b> – eller klik for at vælge. De læses kun her på din computer.
        </label>
        <InfoBox label="Sådan virker det">
          Finstate læser lønsedlen (Danløn, Dataløn, Shine Salary m.fl.) og foreslår den indbetaling, den hører til – omkring
          udbetalingsdagen og helst med præcis det udbetalte beløb. Vælg den rigtige, og tryk <b>Opdel</b>: så udfyldes løn før skat,
          A-skat, AM-bidrag, ATP og pension, og lønsedlen gemmes på transaktionen, når du gemmer opdelingen.
        </InfoBox>
        {uploads.map((u) => (
          <div key={u.key} className="slip-upload">
            <div className="row" style={{ gap: 8 }}>
              <b>📄 {u.file.name}</b>
              {u.p && !u.error && <span className="small muted">{u.p.provider ? `${u.p.provider} · ` : ''}{periodText(u.p)} · løn før skat {kr(u.p.gross ?? 0)} · udbetalt {kr(u.p.net ?? 0)}{u.p.payDate ? ` den ${iso(u.p.payDate)}` : ''}</span>}
              {!u.p && !u.error && <span className="small muted">Læser …</span>}
              <span className="spacer" />
              <button className="btn sm ghost" onClick={() => setUploads((x) => x.filter((y) => y.key !== u.key))} aria-label="Fjern">✕</button>
            </div>
            {u.error && <div className="small" style={{ color: 'var(--critical)' }}>{u.error}</div>}
            {u.p && !u.error && (u.matches.length ? (
              <div className="slip-matches" role="radiogroup" aria-label="Hvilken transaktion hører lønsedlen til?">
                <div className="small ink2">Hvilken indbetaling hører den til?</div>
                {u.matches.map((m) => (
                  <label key={m.tx.id} className={`slip-match ${u.pick === m.tx.id ? 'on' : ''}`}>
                    <input type="radio" name={u.key} checked={u.pick === m.tx.id} onChange={() => setUploads((x) => x.map((y) => (y.key === u.key ? { ...y, pick: m.tx.id } : y)))} />
                    <span className="num">{dateDa(m.tx.date)}</span>
                    <span className="grow">{m.tx.text} <span className="muted small">· {accName(m.tx.accountId)}</span></span>
                    <Money v={m.tx.amount} decimals />
                    <span className={`chip ${m.why === 'near' ? 'review' : 'user'}`}>
                      {m.why === 'net' ? '✓ samme beløb' : m.why === 'gross' ? '✓ samme løn før skat' : 'omtrent'}{m.days ? ` · ${m.days > 0 ? '+' : ''}${m.days} dage` : ''}
                    </span>
                    {(m.tx.attachments ?? []).some((a) => a.payslip || /^lønseddel/i.test(a.label ?? '')) && <span className="chip" title="Har allerede en lønseddel">📎</span>}
                  </label>
                ))}
                <div className="row" style={{ gap: 8, marginTop: 6 }}>
                  <button className="btn primary sm" disabled={!u.pick} onClick={() => u.pick && setSplit({ txId: u.pick, slip: { p: u.p!, file: u.file }, uploadKey: u.key })}>Opdel transaktionen →</button>
                </div>
              </div>
            ) : (
              <div className="small ink2">Fandt ingen indbetaling omkring {iso(u.p.payDate ?? u.p.periodTo)} på ca. {kr(u.p.net ?? 0)}. Er bankdata for perioden importeret?</div>
            ))}
          </div>
        ))}
      </div>

      <div className="card">
        <h2>Gemte lønsedler</h2>
        {!saved.length ? <Empty>Ingen lønsedler endnu – tilføj en ovenfor, eller brug "Udfyld fra lønseddel" i Opdel.</Empty> : (
          <table>
            <thead><tr><th>Periode</th><th>Udbetalt</th><th>Transaktion</th><th className="num">Løn før skat</th><th className="num">Udbetalt</th><th /></tr></thead>
            <tbody>
              {saved.map(({ tx, a }) => (
                <tr key={a.id}>
                  <td>{periodText(a.payslip) || a.label}</td>
                  <td>{dateDa(tx.date)}</td>
                  <td>{tx.text} <span className="muted small">· {accName(tx.accountId)}</span>{a.payslip?.provider && <span className="muted small"> · {a.payslip.provider}</span>}</td>
                  <td className="num">{a.payslip?.gross !== undefined ? <Money v={a.payslip.gross} decimals /> : '–'}</td>
                  <td className="num"><Money v={tx.amount} decimals /></td>
                  <td className="num" style={{ whiteSpace: 'nowrap' }}>
                    <button className="attach-chip" onClick={() => viewAttachment(a)} title={a.name}>📎 Vis</button>
                    <button className="btn sm ghost" onClick={() => setSplit({ txId: tx.id })}>Opdeling</button>
                    <button className="btn sm ghost" onClick={() => showTx(tx.id)}>Vis →</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {split && splitTx && (
        <SplitDialog tx={splitTx} resolved={e.resolved.get(splitTx.id)!} initialSlip={split.slip}
          onSaved={() => { if (split.uploadKey) setUploads((x) => x.filter((y) => y.key !== split.uploadKey)); }}
          onClose={() => setSplit(undefined)} />
      )}
    </div>
  );
}
