/**
 * Læs teksten i en PDF (fx en lønseddel) lokalt i browseren med pdf.js – intet sendes nogen steder hen.
 * pdf.js hentes først, når der faktisk vælges en PDF, så resten af appen ikke bliver tungere.
 */
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { linesFromItems, parsePayslip, type Payslip, type TextItem } from '../domain/payslip';

export async function pdfLines(file: File, maxPages = 4): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0, disableFontFace: true });
  const doc = await task.promise;
  const lines: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    lines.push(...linesFromItems(tc.items.filter((it): it is TextItem & typeof it => 'str' in it) as TextItem[]));
  }
  await task.destroy();
  return lines;
}

/**
 * Teksten i en PDF samlet til linjer på flere måder (tekst og tal, der står lidt forskudt i højden, kommer kun på samme
 * linje med en større tolerance). Bruges, hvor opsætningen varierer – fx forskudsopgørelsen. items = antal tekststykker.
 */
export async function pdfLineVariants(file: File, maxPages = 6, tols = [2.5, 4.5, 7]): Promise<{ variants: string[][]; items: number }> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0, disableFontFace: true });
  const doc = await task.promise;
  const pages: TextItem[][] = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    pages.push(tc.items.filter((it): it is TextItem & typeof it => 'str' in it) as TextItem[]);
  }
  await task.destroy();
  return { variants: tols.map((t) => pages.flatMap((p) => linesFromItems(p, t))), items: pages.reduce((a, p) => a + p.filter((x) => x.str.trim()).length, 0) };
}

/**
 * Tegn PDF'en (højst 3 sider) som billeder i containeren – lokalt med pdf.js, så den kan ses ved siden af opdelingen.
 * Returnerer en funktion, der rydder op.
 */
export async function renderPdf(file: Blob, container: HTMLElement, width: number, maxPages = 3): Promise<number> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0, disableFontFace: true });
  const doc = await task.promise;
  container.replaceChildren();
  const pages = doc.numPages;
  for (let i = 1; i <= Math.min(pages, maxPages); i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const ratio = window.devicePixelRatio || 1;
    const vp = page.getViewport({ scale: (width / base.width) * ratio });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    canvas.style.width = `${width}px`;
    canvas.className = 'pdf-page';
    container.appendChild(canvas);
    await page.render({ canvas, viewport: vp }).promise;
  }
  await task.destroy();
  return pages;
}

export async function readPayslip(file: File): Promise<Payslip> {
  const lines = await pdfLines(file);
  if (!lines.length) throw new Error('PDF\'en indeholder ingen tekst (måske er den scannet som et billede).');
  return parsePayslip(lines);
}
