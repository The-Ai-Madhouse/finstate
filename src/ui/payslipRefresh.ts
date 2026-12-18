/**
 * Lønsedler gemt med en ældre aflæsning (fx uden trækkene): læs dem igen i baggrunden og opdatér oplysningerne på
 * vedhæftningen. Bruges af Lønsedler og Skat (skatteberegningen skal bruge A-skat, AM-bidrag og pension).
 */
import { useEffect } from 'react';
import { payslipMeta } from '../domain/payslip';
import type { Tx } from '../domain/types';
import { attachmentBlob, updateAttachment } from '../store/attachments';
import { readPayslip } from './payslipPdf';

const tried = new Set<string>();

export function usePayslipRefresh(txs: Tx[]) {
  useEffect(() => {
    for (const t of txs) for (const a of t.attachments ?? []) {
      if (!(a.payslip || /^lønseddel/i.test(a.label ?? '')) || a.payslip?.v === 2 || tried.has(a.id)) continue;
      tried.add(a.id);
      void (async () => {
        try {
          const p = await readPayslip(new File([await attachmentBlob(a)], a.name, { type: a.type }));
          if (p.missing.length) return;
          updateAttachment(t.id, a.id, { payslip: payslipMeta(p) });
        } catch { /* filen findes ikke længere – vis det, vi har */ }
      })();
    }
  }, [txs]);
}
