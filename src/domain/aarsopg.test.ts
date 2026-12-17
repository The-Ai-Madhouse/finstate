import { describe, expect, it } from 'vitest';
import { aarsFigures, aarsFound, parseAarsopg, parseAarsopgBest } from './aarsopg';

// Opdigtede tal i samme opsætning som Skats PDF (kolonner adskilt af to mellemrum, "123. 456" og "- 1.234").
const LINES = [
  'Årsopgørelse',
  'Årsopgørelse 1  Indkomstår 2020  Side  1',
  'Skattekommune',
  'Aarhus Kommune',
  'Procenter  Kommune  Kirke  AM-bidrag',
  'Anvendt  for:',
  '24,40  0,74  8,00',
  'Personfradrag  Overskydende skat/restskat  Dato i dag',
  '46. 600  -1.234',
  'Opgørelse af indkomst',
  'Personlig indkomst  Rubrik  Før AM-bidrag  AM-bidrag  Efter AM-bidrag',
  'Lønindkomst mv.  11  100. 000  8. 000  92. 000',
  'Stipendier fra SU mv.  12  70.000  70.000',
  'Personlig indkomst  162. 000',
  'Samlet AM-bidrag  8. 000',
  'Renteudgifter af studielån  44  - 1.500',
  'Kapitalindkomst  - 1.500',
  'Ligningsmæssige fradrag',
  'Beskæftigelsesfradrag  - 8.500',
  'Fagligt kontingent  52  - 2.000',
  'Ligningsmæssige fradrag  - 10.500',
  'Årsopgørelse 1  Indkomstår 2020  Side  2',
  'Skattepligtig indkomst',
  'Personlig indkomst  162. 000',
  'Ligningsmæssige fradrag  - 10.500',
  'Skattepligtig indkomst  150. 000',
  'Skatteberegning og betaling',
  'Specifikation af beregnet skat mv.',
  'AM-bidrag  8,00 %  (se Opgørelse af indkomst)  8. 000,00',
  'Bundskat  12,11 % af  162. 000  19. 618,20',
  'Kommuneskat  25,14 % af  150. 000  37. 710,00',
  'Nedslag i skatteværdi af personfradrag, bundskat  - 5. 643,26',
  'Nedslag i skatteværdi af personfradrag, kommuneskat  - 11. 715,24',
  'Beregnet skat  47. 969,70',
  'Betaling af skat mv.',
  'Indeholdt AM-bidrag af lønindkomst  8. 000,00',
  'Foreløbig betaling  41. 000,00',
  'Beregnet skat  - 47. 969,70',
  'Overskydende skat  1. 030,30',
  'Overskydende skat for 2020 inkl. godtgørelse  1. 234,00',
];

describe('parseAarsopg', () => {
  const d = parseAarsopg(LINES);
  it('top: år, nummer, kommune, procenter og personfradrag', () => {
    expect(d.year).toBe(2020);
    expect(d.nr).toBe(1);
    expect(d.kommune).toBe('Aarhus');
    expect(d.kommunePct).toBe(24.4);
    expect(d.kirkePct).toBe(0.74);
    expect(d.personfradrag).toBe(46_600_00);
  });
  it('summer', () => {
    expect(d.personlig).toBe(162_000_00);
    expect(d.kapital).toBe(-1_500_00);
    expect(d.fradrag).toBe(10_500_00);
    expect(d.skattepligtig).toBe(150_000_00);
    expect(d.am).toBe(8_000_00);
  });
  it('rubrikker', () => {
    expect(d.lines.find((l) => l.rubrik === 11)).toEqual({ label: 'Lønindkomst mv', rubrik: 11, before: 100_000_00, am: 8_000_00, amount: 92_000_00 });
    expect(d.lines.find((l) => l.rubrik === 44)?.amount).toBe(-1_500_00);
    expect(d.lines.find((l) => l.rubrik === 52)?.amount).toBe(-2_000_00);
  });
  it('skatteberegning og resultat (den sidste linje er den endelige)', () => {
    expect(d.bundskat).toBe(19_618_20);
    expect(d.kommuneskat).toBe(37_710_00);
    expect(d.nedslag).toBe(17_358_50);
    expect(d.beregnetSkat).toBe(47_969_70);
    expect(d.betalt).toBe(49_000_00);
    expect(d.resultat).toBe(-1_234_00);
  });
  it('restskat er positiv', () => {
    const r = parseAarsopg([...LINES.slice(0, -2), 'Skatteberegning', 'Restskat  2. 500,00']);
    expect(r.resultat).toBe(2_500_00);
  });
  it('figurer og genkendelse', () => {
    expect(aarsFigures(d)).toEqual({ personlig: 162_000_00, kapital: -1_500_00, fradrag: 10_500_00, skattepligtig: 150_000_00, skat: 47_969_70, resultat: -1_234_00 });
    expect(aarsFound(d)).toBe(true);
    expect(aarsFound(parseAarsopg(['Lønseddel', 'Løn  25.000,00']))).toBe(false);
    expect(parseAarsopgBest([['intet'], LINES]).doc.skattepligtig).toBe(150_000_00);
  });
});
