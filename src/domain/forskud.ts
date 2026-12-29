/**
 * Forskudsopgørelsen fra Skattestyrelsen (PDF fra skat.dk → TastSelv) – læses lokalt.
 *
 * Linjerne har en tekst og op til fire beløb: "Før AM-bidrag mv. · AM-bidrag mv. · Efter AM-bidrag mv." (+ evt. en sum
 * til højre), fx "Lønindkomst, fri telefon og fri bil mv.  80.007  6.401  73.606". I toppen står kommune, skatteprocent,
 * kommune-/kirkeskat og personfradrag (overskrifter på én linje, værdierne på den næste), og hovedkortets trækprocent og
 * fradrag pr. måned. Tal uden decimaler er hele kroner. Finstate bruger kun tallene, når du har godkendt dem.
 */
export interface ForskudLine { label: string; before?: number; am?: number; after?: number; total?: number }

export interface ForskudDoc {
  year?: number;
  kommune?: string;
  skatteprocent?: number;
  kommunePct?: number;
  kirkePct?: number;
  personfradrag?: number;
  card?: { kind: 'hovedkort' | 'bikort' | 'frikort'; perMonth?: number; traekprocent?: number; from?: string };
  /** Personlig indkomst (øre). */
  loen?: ForskudLine;
  honorar?: ForskudLine;
  su?: ForskudLine;
  otherPersonal: ForskudLine[];
  /** Kapitalindkomst (øre, med fortegn: renteudgifter negative). */
  kapital: ForskudLine[];
  /** Ligningsmæssige fradrag (øre, positive). */
  fradrag: ForskudLine[];
  aktie: ForskudLine[];
  skattepligtig?: number;
  samletSkat?: number;
  amTotal?: number;
}

const NUM = /(?<![\d,.])-?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?(?![\d%]|,\d)/g;
const toOre = (s: string) => Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100);
const pctOf = (s: string) => Number(s.replace('%', '').replace(',', '.'));

/** Tekst og beløb på en linje (procenter og datoer springes over). */
function split(line: string): { label: string; nums: number[] } {
  const clean = line.replace(/[._·…]{2,}/g, ' ').replace(/\d{2}\.\d{2}\.\d{4}/g, ' ').replace(/-?\d+(?:,\d+)?\s*%/g, ' ');
  const nums = [...clean.matchAll(NUM)].map((m) => toOre(m[0]));
  const label = clean.replace(NUM, ' ').replace(/[_.]{3,}/g, ' ').replace(/\s+/g, ' ').trim().replace(/[:.]$/, '');
  return { label, nums };
}

const lineOf = (label: string, nums: number[]): ForskudLine => {
  if (nums.length >= 3) return { label, before: nums[0], am: nums[1], after: nums[2], total: nums[3] };
  if (nums.length === 2) return { label, after: nums[0], total: nums[1] };
  return { label, after: nums[0] };
};

type Section = 'personlig' | 'kapital' | 'fradrag' | 'aktie' | 'other';

/** Saml ombrudte linjer: en tekst uden tal efterfulgt af en linje med kun tal (og evt. resten af teksten med småt). */
export function joinWrapped(input: string[]): string[] {
  const out: string[] = [];
  const onlyNums = (l: string) => /^[-\d.,\s]+$/.test(l.trim()) && /\d/.test(l);
  for (let i = 0; i < input.length; i++) {
    const l = input[i].trim();
    if (l && !/\d/.test(l) && onlyNums(input[i + 1] ?? '') && !/^(skatteprocent|personfradrag|skattekommune)/i.test(l)) {
      const rest = (input[i + 2] ?? '').trim();
      const cont = rest && /^[a-zæøå]/.test(rest) && !/\d/.test(rest);
      out.push(`${l}${cont ? ` ${rest}` : ''}  ${input[i + 1].trim()}`);
      i += cont ? 2 : 1;
    } else out.push(input[i]);
  }
  return out;
}

/**
 * Tal, der er delt af et mellemrum efter tusind- eller decimaltegnet ("80. 007", "23, 39") – det sker i Skats PDF'er og
 * ved OCR – samles igen. To mellemrum (kolonner) røres ikke.
 */
export const fixNums = (l: string) => l.replace(/(\d)([.,]) (?=\d)/g, '$1$2').replace(/(\d) ([.,])(?=\d)/g, '$1$2');

export function parseForskud(input: string[]): ForskudDoc {
  const lines = joinWrapped(input.map(fixNums));
  const doc: ForskudDoc = { otherPersonal: [], kapital: [], fradrag: [], aktie: [] };
  let section: Section = 'other';
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\s+/g, ' ').trim();
    if (!raw) continue;
    const low = raw.toLowerCase();
    // År: "Forskudsopgørelse 2027" eller et årstal alene i toppen.
    const y = raw.match(/forskudsopg[øo]relse\s*(20\d{2})/i) ?? (i < 8 ? raw.match(/^(20\d{2})$/) : null);
    if (y && !doc.year) doc.year = Number(y[1]);
    // Overskrifter med værdierne på næste linje.
    const next = (lines[i + 1] ?? '').replace(/\s+/g, ' ').trim();
    if (/^skattekommune$/i.test(raw) && next && !/\d/.test(next)) { doc.kommune = next.replace(/\s*kommune$/i, '').trim(); continue; }
    if (/skatteprocent/i.test(raw) && /kommune/i.test(raw) && /kirke/i.test(raw)) {
      // Værdierne på samme linje som overskrifterne – eller på næste linje.
      const inline = [...raw.matchAll(/\d{1,2},\d{1,2}/g)].map((m) => pctOf(m[0]));
      const p = inline.length >= 2 ? inline : [...next.matchAll(/\d{1,2},\d{1,2}/g)].map((m) => pctOf(m[0]));
      if (p.length >= 2) { doc.skatteprocent = p[0]; doc.kommunePct = p[1]; doc.kirkePct = p[2]; }
      continue;
    }
    if (/^personfradrag\b/i.test(raw)) { const n = /\d/.test(raw) ? split(raw).nums[0] : split(next).nums[0]; if (n) doc.personfradrag = n; continue; }
    if (/^(hovedkort|bikort|frikort|hovedkort\/bikort)/i.test(raw) && /\d/.test(raw)) {
      const date = raw.match(/(\d{2})\.(\d{2})\.(\d{4})/);
      const after = date ? raw.slice(raw.indexOf(date[0]) + date[0].length) : '';
      const trk = after.match(/\b(\d{1,2})\b/);
      const s = split(date ? raw.slice(0, raw.indexOf(date[0])) : raw);
      doc.card = { kind: /frikort/i.test(raw) ? 'frikort' : /^bikort/i.test(raw) ? 'bikort' : 'hovedkort', perMonth: s.nums[3] ?? s.nums[s.nums.length - 1], traekprocent: trk ? Number(trk[1]) : undefined, from: date ? `${date[3]}-${date[2]}-${date[1]}` : undefined };
      continue;
    }
    // Kommune- og kirkeskat fra beregningen ("Kommuneskat 23,39% af …") – hvis toppen ikke kunne læses.
    const km = raw.match(/^kommuneskat\s+(\d{1,2},\d{1,2})\s*%/i);
    if (km && doc.kommunePct === undefined) doc.kommunePct = pctOf(km[1]);
    const kk = raw.match(/^kirkeskat\s+(\d,\d{1,2})\s*%/i);
    if (kk && doc.kirkePct === undefined) doc.kirkePct = pctOf(kk[1]);
    const pf = raw.match(/af\s+([\d.]+)\s+personfradrag/i);
    if (pf && doc.personfradrag === undefined) doc.personfradrag = toOre(pf[1]);

    // Afsnit.
    if (/^personlig indkomst/i.test(raw)) { section = 'personlig'; if (!/\d/.test(raw)) continue; }
    else if (/^kapitalindkomst/i.test(raw)) { section = 'kapital'; if (!/\d/.test(raw)) continue; }
    else if (/^ligningsm[æa]ssige fradrag/i.test(raw)) { section = 'fradrag'; if (!/\d/.test(raw)) continue; }
    else if (/^aktieindkomst/i.test(raw)) { section = 'aktie'; if (!/\d/.test(raw)) continue; }
    else if (/^(specifikation af arbejdsmarkedsbidrag|s[åa]dan er forskudsskatten beregnet|resultat af forskudsopg)/i.test(raw)) { section = 'other'; continue; }

    const { label, nums } = split(raw);
    if (!nums.length || !label) continue;
    if (/^skattepligtig indkomst/i.test(low)) { doc.skattepligtig = nums[nums.length - 1]; continue; }
    if (/^samlet forskudsskat, inkl/i.test(low)) { doc.samletSkat = nums[nums.length - 1]; continue; }
    if (/^samlet arbejdsmarkedsbidrag/i.test(low)) { doc.amTotal = nums[nums.length - 1]; continue; }
    // Kendte linjer genkendes på teksten – også hvis afsnittets overskrift ikke blev fundet.
    const known: Section | undefined = /^l[øo]nindkomst|^honorar|stipendi|^dagpenge|^pension|^kontanthj/i.test(label) ? 'personlig'
      : /^rente(indt|udg|indt[æa]gt|udgift)|^renter af|^udbytte af obligationer/i.test(label) ? 'kapital'
      : /befordring|k[øo]rselsfradrag|kontingent|a-kasse|fagforening|fagligt|^gaver|servicefradrag|besk[æa]ftigelsesfradrag|jobfradrag|pensionsfradrag|l[øo]nmodtagerudgift|underholdsbidrag|b[øo]rnebidrag/i.test(label) ? 'fradrag'
      : undefined;
    if (known) section = known;
    if (section === 'personlig') {
      const l = lineOf(label, nums);
      if (/^l[øo]nindkomst/i.test(label)) doc.loen = l;
      else if (/^honorar/i.test(label)) doc.honorar = l;
      else if (/stipendi|\bsu\b/i.test(label)) doc.su = l;
      else if (!/i alt$/i.test(label)) doc.otherPersonal.push(l);
    } else if (section === 'kapital') {
      const v = nums[0];
      const l = { label, after: /udg|underskud|fradrag/i.test(label) ? -Math.abs(v) : v, total: nums[1] };
      if (!/i alt$/i.test(label)) doc.kapital.push(l);
    } else if (section === 'fradrag') {
      if (!/i alt$/i.test(label)) doc.fradrag.push({ label, after: Math.abs(nums[0]), total: nums[1] });
    } else if (section === 'aktie') {
      if (!/i alt$/i.test(label)) doc.aktie.push({ label, after: nums[0], total: nums[1] });
    }
  }
  return doc;
}

/** Det, der kan sammenlignes med Finstate: løn før AM, honorarer, SU før skat, kapitalindkomst og fradrag (uden beskæftigelses-/jobfradrag). */
export function forskudFigures(doc: ForskudDoc): { loen?: number; b?: number; su?: number; kapital?: number; fradrag?: number } {
  const sum = (l: ForskudLine[]) => (l.length ? l.reduce((a, x) => a + (x.after ?? 0), 0) : undefined);
  const own = doc.fradrag.filter((x) => !/besk[æa]ftigelsesfradrag|jobfradrag|ekstra pensionsfradrag/i.test(x.label));
  return {
    loen: doc.loen?.before ?? doc.loen?.after,
    b: doc.honorar?.before ?? doc.honorar?.after,
    su: doc.su?.before ?? doc.su?.after,
    kapital: sum(doc.kapital),
    fradrag: own.length ? sum(own) : doc.fradrag.length ? 0 : undefined,
  };
}

/** Har forskudsopgørelsen fundet noget brugbart? */
export const forskudFound = (d: ForskudDoc) => !!(d.loen || d.honorar || d.su || d.kapital.length || d.fradrag.length || d.card || d.kommunePct);

/** Hvor meget blev fundet (til at vælge den bedste måde at læse PDF'en på). */
export function forskudScore(d: ForskudDoc): number {
  return [d.loen, d.honorar, d.su, d.kommunePct, d.personfradrag, d.card, d.skattepligtig, d.samletSkat, d.year].filter((x) => x !== undefined).length
    + d.kapital.length + d.fradrag.length + d.otherPersonal.length;
}

/** Læs den bedste af flere måder at samle PDF'ens linjer på. */
export function parseForskudBest(variants: string[][]): { doc: ForskudDoc; lines: string[] } {
  let best = { doc: parseForskud(variants[0] ?? []), lines: variants[0] ?? [] };
  for (const v of variants.slice(1)) {
    const doc = parseForskud(v);
    if (forskudScore(doc) > forskudScore(best.doc)) best = { doc, lines: v };
  }
  return best;
}
