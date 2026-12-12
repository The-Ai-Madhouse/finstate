/**
 * Læs teksten i en PDF (fx en lønseddel) lokalt i browseren med pdf.js – intet sendes nogen steder hen.
 * pdf.js hentes først, når der faktisk vælges en PDF, så resten af appen ikke bliver tungere.
 */
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { linesFromItems, parsePayslip, type Payslip, type TextItem } from '../domain/payslip';

export async function pdfLines(file: File): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0, disableFontFace: true });
  const doc = await task.promise;
  const lines: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, 4); i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    lines.push(...linesFromItems(tc.items.filter((it): it is TextItem & typeof it => 'str' in it) as TextItem[]));
  }
  await task.destroy();
  return lines;
}

export async function readPayslip(file: File): Promise<Payslip> {
  const lines = await pdfLines(file);
  if (!lines.length) throw new Error('PDF\'en indeholder ingen tekst (måske er den scannet som et billede).');
  return parsePayslip(lines);
}
