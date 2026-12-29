/**
 * Viser en vedhæftning (fx en lønseddel) i en dialog i appen – i stedet for en ny fane i browseren.
 * PDF'er tegnes med pdf.js her på siden; billeder vises direkte. Filen kan stadig gemmes som fil.
 */
import { useEffect, useRef, useState } from 'react';
import type { Attachment } from '../../domain/types';
import { dateDa, kr } from '../../domain/format';
import { attachmentBlob } from '../../store/attachments';
import { renderPdf } from '../payslipPdf';
import { ModalLayer } from './common';

let show: ((a: Attachment) => void) | undefined;

/** Åbn vedhæftningen i appens egen dialog. */
export function viewAttachment(a: Attachment) {
  show?.(a);
}

/** Monteres én gang (i App) – lytter efter viewAttachment. */
export function AttachmentViewer() {
  const [a, setA] = useState<Attachment>();
  useEffect(() => { show = setA; return () => { show = undefined; }; }, []);
  if (!a) return null;
  return <Viewer key={a.id} a={a} onClose={() => setA(undefined)} />;
}

function Viewer({ a, onClose }: { a: Attachment; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [blob, setBlob] = useState<Blob>();
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [pages, setPages] = useState<number>();
  const isPdf = a.type === 'application/pdf' || /\.pdf$/i.test(a.name);
  const isImage = a.type.startsWith('image/');

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  useEffect(() => {
    let alive = true, made: string | undefined;
    (async () => {
      try {
        const b = await attachmentBlob(a);
        if (!alive) return;
        setBlob(b);
        made = URL.createObjectURL(b);
        setUrl(made);
        if (isPdf && ref.current) {
          const n = await renderPdf(b, ref.current, Math.min((ref.current.clientWidth || 760) - 4, 820), 20);
          if (alive) setPages(n);
        }
      } catch (e) { if (alive) setError((e as Error).message); }
    })();
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [a, isPdf]);

  const slip = a.payslip;
  return (
    <ModalLayer>
      <div className="modal-backdrop" onMouseDown={onClose}>
        <div className="modal card attach-modal" role="dialog" aria-label={a.label ?? a.name} onMouseDown={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>
          <div className="card-head">
            <div style={{ minWidth: 0 }}>
              <h2 className="keep-case ellipsis">📎 {a.label ?? a.name}</h2>
              <div className="small muted">
                {a.name}{slip?.periodFrom && slip.periodTo ? ` · periode ${dateDa(slip.periodFrom)} – ${dateDa(slip.periodTo)}` : ''}
                {slip?.gross !== undefined ? ` · brutto ${kr(slip.gross)}` : ''}{slip?.net !== undefined ? ` · udbetalt ${kr(slip.net)}` : ''}
              </div>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              {url && <a className="btn sm ghost" href={url} download={a.name} title="Gem en kopi som fil på din computer">⤓ Gem som fil</a>}
              <button className="btn sm ghost" onClick={onClose} aria-label="Luk">✕</button>
            </div>
          </div>
          <div className="attach-body">
            {error ? <div className="banner error">Filen kunne ikke vises: {error}</div>
              : isPdf ? <div ref={ref} className="pdf-pages"><span className="small muted">Henter {a.label ?? 'filen'} …</span></div>
              : isImage && url ? <img src={url} alt={a.label ?? a.name} className="attach-img" />
              : blob ? <div className="small">Denne filtype kan ikke vises her. Brug "Gem som fil" for at åbne den.</div>
              : <span className="small muted">Henter filen …</span>}
          </div>
          {pages !== undefined && pages > 20 && <div className="small muted">Viser de første 20 af {pages} sider – gem filen for at se resten.</div>}
          <div className="small muted">Filen ligger krypteret i din datamappe og vises kun her på din computer.</div>
        </div>
      </div>
    </ModalLayer>
  );
}
