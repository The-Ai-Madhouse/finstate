/**
 * Årsopgørelsen fra Skattestyrelsen (PDF fra skat.dk → TastSelv) – læses lokalt.
 *
 * Opbygning: i toppen skattekommune, procenter (kommune · kirke · AM-bidrag) og personfradrag. Så "Opgørelse af
 * indkomst" med rubrikker ("Lønindkomst mv.  11  før AM  AM  efter AM"), summer for personlig indkomst,
 * kapitalindkomst, ligningsmæssige fradrag og skattepligtig indkomst. Til sidst skatteberegningen ("Bundskat  12,11 % af
 * 123.456  14.950,52"), betalt skat og resultatet (restskat eller overskydende skat). Tallene kan stå med et mellemrum
 * efter tusindtalspunktummet ("123. 456") og minus som et selvstændigt tegn ("- 1.234"). Finstate bruger kun tallene til
 * sammenligning – og først når du har godkendt dem.
 */
import { fixNums } from './forskud';

export interface AarsLine { label: string; rubrik?: number; before?: number; am?: number; amount: number }

export interface AarsDoc {
  year?: number;
  /** Årsopgørelse nr. (1 = den første, 2+ = ændrede). */
  nr?: number;
  kommune?: string;
  kommunePct?: number;
  kirkePct?: number;
  personfradrag?: number;
  /** Rubrikker fra "Opgørelse af indkomst" (øre, med fortegn). */
  lines: AarsLine[];
  personlig?: number;
  kapital?: number;
  /** Ligningsmæssige fradrag i alt (positive). */
  fradrag?: number;
  skattepligtig?: number;
  am?: number;
  bundskat?: number;
  mellemskat?: number;
  topskat?: number;
  kommuneskat?: number;
  kirkeskat?: number;
  sundhedsbidrag?: number;
  aktieskat?: number;
  /** Skatteværdi af personfradrag m.m. (positive – trækkes fra). */
  nedslag?: number;
  /** Beregnet skat i alt (inkl. AM-bidrag). */
  beregnetSkat?: number;
  /** Betalt/indeholdt i løbet af året (positive). */
  betalt?: number;
  /** Positiv = restskat, negativ = overskydende skat (det endelige tal, inkl. renter/tillæg). */
  resultat?: number;
}

const NUM = /(?<![\d,.])-?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?(?![\d%]|,\d)/g;
const toOre = (s: string) => Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100);
const pctOf = (s: string) => Number(s.replace(',', '.'));

/** Minus skrevet for sig ("- 1.234", "÷ 1.234", "−1.234") → "-1.234". */
const fixSign = (l: string) => l.replace(/(^|\s)[-−÷–]\s*(?=\d)/g, '$1-');

/** Tekst, rubrik og beløb på en linje (procenter og datoer springes over). */
function split(line: string): { label: string; rubrik?: number; nums: number[] } {
  const clean = line.replace(/[._·…]{2,}/g, ' ').replace(/\d{1,2}[.-]\d{1,2}[.-]\d{2,4}/g, ' ').replace(/-?\d+(?:,\d+)?\s*%(\s*af)?/g, ' ');
  const lab = clean.match(/^\s*([^\d-]*?[a-zæøå.)][^\d]*?)\s{2,}(\d{1,3})\s{2,}(?=-?\d)/i);
  const rubrik = lab ? Number(lab[2]) : undefined;
  const body = lab ? clean.slice(lab[0].length) : clean;
  const nums = [...body.matchAll(NUM)].map((m) => toOre(m[0]));
  const label = (lab ? lab[1] : clean.replace(NUM, ' ')).replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim().replace(/[:.]$/, '').replace(/\s+-$/, '');
  return { label, rubrik, nums };
}

type Section = 'top' | 'indkomst' | 'beregning' | 'efter';

export function parseAarsopg(input: string[]): AarsDoc {
  const lines = input.map((l) => fixSign(fixNums(l)));
  const doc: AarsDoc = { lines: [] };
  let section: Section = 'top';
  const set = <K extends keyof AarsDoc>(k: K, v: AarsDoc[K], first = true) => { if (v !== undefined && (!first || doc[k] === undefined)) doc[k] = v; };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    const one = raw.replace(/\s+/g, ' ');
    const next = (lines[i + 1] ?? '').trim();

    // År og nummer: "Årsopgørelse 1 · Indkomstår 2020" / "Årsopgørelse 2020".
    const y = one.match(/(?:indkomst[åa]r(?:et)?|år|årsopgørelse(?:n)?(?: for)?)\s*(20\d{2})\b/i);
    if (y && !doc.year) doc.year = Number(y[1]);
    const nr = one.match(/^årsopgørelse\s+(?:nr\.?\s*)?(\d{1,2})\b(?!\d)/i);
    if (nr && doc.nr === undefined) doc.nr = Number(nr[1]);

    if (section === 'top') {
      if (/^skattekommune$/i.test(one) && next && !/\d/.test(next)) { doc.kommune = next.replace(/\s+/g, ' ').replace(/\s*kommune$/i, '').trim(); continue; }
      if (/kommune/i.test(one) && /kirke/i.test(one) && !/\d,\d/.test(one)) {
        // Procenterne står et par linjer under overskrifterne.
        for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
          const p = [...lines[j].matchAll(/(?<![\d.])(\d{1,2},\d{1,3})(?![\d.])/g)].map((m) => pctOf(m[1]));
          if (p.length >= 2) { doc.kommunePct = p[0]; doc.kirkePct = p[1]; break; }
        }
        continue;
      }
      if (/^personfradrag\b/i.test(one)) {
        const here = split(raw).nums;
        const n = here.length ? here[0] : lines.slice(i + 1, i + 3).map((l) => split(l).nums).find((x) => x.length)?.[0];
        if (n) doc.personfradrag = n;
        continue;
      }
    }

    if (/^opgørelse af indkomst/i.test(one)) { section = 'indkomst'; continue; }
    if (/^skatteberegning/i.test(one) || /^(specifikation|opgørelse) af beregnet skat/i.test(one)) { section = 'beregning'; continue; }
    if (/^(øvrige|andre) oplysninger/i.test(one) || /^specifikation af aktie/i.test(one)) { section = 'efter'; }

    const { label, rubrik, nums } = split(raw);
    if (!label || !nums.length) continue;
    const v = nums[nums.length - 1];
    const low = label.toLowerCase();

    // Summer (gentages på side 2 – første forekomst bruges).
    if (/^personlig indkomst$/.test(low)) { set('personlig', v); continue; }
    if (/^kapitalindkomst$/.test(low)) { set('kapital', v); continue; }
    if (/^ligningsmæssige fradrag$/.test(low)) { set('fradrag', Math.abs(v)); continue; }
    if (/^skattepligtig indkomst$/.test(low)) { set('skattepligtig', v); continue; }
    if (/^samlet am-bidrag$|^arbejdsmarkedsbidrag i alt$/.test(low)) { set('am', v); continue; }

    if (section === 'beregning' || section === 'efter') {
      if (/^am-bidrag$|^arbejdsmarkedsbidrag$/.test(low)) { set('am', v); continue; }
      if (/^bundskat/.test(low)) { set('bundskat', v); continue; }
      if (/^mellemskat/.test(low)) { set('mellemskat', v); continue; }
      if (/^(topskat|top-topskat)/.test(low)) { doc.topskat = (doc.topskat ?? 0) + v; continue; }
      if (/^kommuneskat/.test(low)) { set('kommuneskat', v); const p = raw.match(/kommuneskat\s+(\d{1,2},\d{1,3})\s*%/i); if (p && doc.kommunePct === undefined) doc.kommunePct = pctOf(p[1]); continue; }
      if (/^kirkeskat/.test(low)) { set('kirkeskat', v); const p = raw.match(/kirkeskat\s+(\d,\d{1,3})\s*%/i); if (p && doc.kirkePct === undefined) doc.kirkePct = pctOf(p[1]); continue; }
      if (/^sundhedsbidrag/.test(low)) { set('sundhedsbidrag', v); continue; }
      if (/^skat af aktieindkomst/.test(low)) { set('aktieskat', v); continue; }
      if (/skatteværdi af|nedslag/.test(low) && !/^beregnet/.test(low)) { doc.nedslag = (doc.nedslag ?? 0) + Math.abs(v); continue; }
      if (/^beregnet skat/.test(low)) { if (v > 0) set('beregnetSkat', v); continue; }
      if (/^(indeholdt|foreløbig|forudbetalt|betalt|frivillig)/.test(low) && !/rente/.test(low)) { doc.betalt = (doc.betalt ?? 0) + Math.abs(v); continue; }
      // Resultatet: den sidste linje med restskat/overskydende skat er den endelige (inkl. renter og tillæg).
      if (/^(overskydende skat|til udbetaling)/.test(low)) { doc.resultat = -Math.abs(v); continue; }
      if (/^(restskat|til betaling)/.test(low) && !/^restskat under/.test(low)) { doc.resultat = Math.abs(v); continue; }
      continue;
    }

    // Rubrikker i "Opgørelse af indkomst".
    if (section === 'indkomst' && rubrik !== undefined) {
      const l: AarsLine = nums.length >= 3 ? { label, rubrik, before: nums[0], am: nums[1], amount: nums[2] } : { label, rubrik, amount: v };
      doc.lines.push(l);
    }
  }
  return doc;
}

/** Hvor meget blev fundet (til at vælge den bedste aflæsning og afvise forkerte PDF'er). */
export function aarsScore(d: AarsDoc): number {
  return (['personlig', 'kapital', 'fradrag', 'skattepligtig', 'am', 'beregnetSkat', 'resultat', 'kommunePct'] as const).filter((k) => d[k] !== undefined).length + Math.min(3, d.lines.length);
}

export const aarsFound = (d: AarsDoc) => d.skattepligtig !== undefined || d.personlig !== undefined || d.beregnetSkat !== undefined;

export function parseAarsopgBest(variants: string[][]): { doc: AarsDoc; lines: string[] } {
  let best = { doc: parseAarsopg(variants[0] ?? []), lines: variants[0] ?? [] };
  for (const v of variants.slice(1)) {
    const doc = parseAarsopg(v);
    if (aarsScore(doc) > aarsScore(best.doc)) best = { doc, lines: v };
  }
  return best;
}

/** Tallene, der sammenlignes med Finstate (øre). */
export interface AarsFigures { personlig?: number; kapital?: number; fradrag?: number; skattepligtig?: number; skat?: number; resultat?: number }

export const aarsFigures = (d: AarsDoc): AarsFigures => ({
  personlig: d.personlig, kapital: d.kapital, fradrag: d.fradrag, skattepligtig: d.skattepligtig, skat: d.beregnetSkat, resultat: d.resultat,
});
