/**
 * Tekstgenkendelse (OCR) af PDF'er, hvor teksten er tegnet som streger i stedet for tekst – fx forskudsopgørelsen fra
 * skat.dk. Alt sker lokalt i browseren: pdf.js tegner siderne, tesseract.js (WebAssembly) læser dem med dansk sprogdata,
 * der ligger i Finstate selv. Intet hentes fra eller sendes til internettet (appens CSP tillader kun forbindelser til
 * Finstate selv). Det hele hentes først, når der faktisk er brug for det.
 */
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import ocrWorkerUrl from 'tesseract.js/dist/worker.min.js?url';
import ocrCoreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import { linesFromItems, type TextItem } from '../domain/payslip';

/** Sidernes opløsning ved genkendelse (1 = 72 dpi). 3 ≈ 216 dpi – godt for småt tryk. */
const SCALE = 3;

const abs = (u: string) => new URL(u, location.href).href;

interface OcrWord { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }

/**
 * Ord på samme linje samles til tekststykker (ord tæt på hinanden = én tekst, større mellemrum = ny kolonne), så de kan
 * samles til linjer på samme måde som en almindelig PDF's tekst. Koordinater omregnes til PDF-punkter (y opad).
 */
export function itemsFromWords(lines: OcrWord[][], scale: number, pageHeight: number): TextItem[] {
  const out: TextItem[] = [];
  for (const words of lines) {
    const ws = words.filter((w) => w.text.trim());
    if (!ws.length) continue;
    const h = Math.max(...ws.map((w) => w.bbox.y1 - w.bbox.y0));
    let cur: OcrWord[] = [ws[0]];
    const flush = () => {
      const x0 = cur[0].bbox.x0, x1 = cur[cur.length - 1].bbox.x1;
      const yc = cur.reduce((a, w) => a + (w.bbox.y0 + w.bbox.y1) / 2, 0) / cur.length;
      out.push({ str: cur.map((w) => w.text).join(' '), transform: [1, 0, 0, 1, x0 / scale, pageHeight - yc / scale], width: (x1 - x0) / scale });
    };
    for (let i = 1; i < ws.length; i++) {
      const gap = ws[i].bbox.x0 - ws[i - 1].bbox.x1;
      if (gap > h * 1.1) { flush(); cur = [ws[i]]; } else cur.push(ws[i]);
    }
    flush();
  }
  return out;
}

export interface OcrResult { variants: string[][]; items: number }

/**
 * Læs PDF'ens sider med OCR. onProgress får (side, sider). Returnerer linjerne på samme form som pdfLineVariants.
 */
export async function ocrPdf(file: File, maxPages = 4, onProgress?: (page: number, pages: number) => void): Promise<OcrResult> {
  const [pdfjs, tess] = await Promise.all([import('pdfjs-dist'), import('tesseract.js')]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  // Sprogdata ligger i Finstate selv på /tessdata/ (se vite.config.ts).
  const worker = await tess.createWorker('dan', tess.OEM.LSTM_ONLY, {
    workerPath: abs(ocrWorkerUrl), corePath: abs(ocrCoreUrl), langPath: abs(`${import.meta.env.BASE_URL}tessdata`), workerBlobURL: false, cacheMethod: 'none', gzip: true,
  });
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0 });
  try {
    const doc = await task.promise;
    const n = Math.min(doc.numPages, maxPages);
    const pages: TextItem[][] = [];
    for (let i = 1; i <= n; i++) {
      onProgress?.(i, n);
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: SCALE });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport: vp }).promise;
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
      const lines: OcrWord[][] = [];
      for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) lines.push(l.words as OcrWord[]);
      pages.push(itemsFromWords(lines, SCALE, vp.height / SCALE));
      canvas.width = canvas.height = 0;
    }
    return { variants: [2.5, 4.5, 7].map((t) => pages.flatMap((p) => linesFromItems(p, t))), items: pages.reduce((a, p) => a + p.length, 0) };
  } finally {
    await worker.terminate();
    await task.destroy();
  }
}
