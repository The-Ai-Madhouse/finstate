import { describe, expect, it } from 'vitest';
import { forskudFigures, parseForskud } from './forskud';

// Linjer som i Skattestyrelsens forskudsopgørelse (gemt som PDF), med opdigtede tal.
const LINES = [
  'SKATTE STYRELSEN', '2027', 'Forskudsopgørelse',
  'Ægtefællens personnummer  Personnummer', 'Skattekommune', 'Københavns Kommune',
  'Skatteprocent  Kommune  Kirke', '36,20  23,39  0,80',
  'Personfradrag  Kørselsdato', '55.700  12.03.2026',
  'Resultat af forskudsopgørelsen',
  'Samlet forskudsskat er beregnet til  41.208',
  'Hovedkort/  Pr. dag  Pr. uge  Pr. 14 dage  Pr. måned  Gyldigt fra  Trækprocent',
  'Bikort  Skattefrit fradrag  214  1.071  2.142  4.642  01.01.2027  37',
  'Opgørelse af indkomst',
  'Personlig indkomst  Før AM-bidrag mv.  AM-bidrag mv.  Efter AM-bidrag mv.',
  'Lønindkomst, fri telefon og fri bil mv.  80.007  6.401  73.606',
  'Honorarer, indkomst fra privat dagpleje mv.  12.000  960  11.040',
  'Stipendier fra SU  84.000  0  84.000  168.646',
  'Kapitalindkomst',
  'Renteindt. pengeinst., obl. og pantebr. mm.  250  250',
  'Renteudg. af gæld til pengeinstitutter  1.800  -1.550',
  'Ligningsmæssige fradrag',
  'Beskæftigelsesfradrag  11.731',
  'Befordringsfradrag  4.000  15.731',
  'Skattepligtig indkomst  151.365',
  'Specifikation af arbejdsmarkedsbidrag',
  'AM-bidrag 8,00%  7.361',
  'Sådan er forskudsskatten beregnet',
  'Kommuneskat  23,39% af  151.365  35.404',
  '12,01% af 55.700 personfradrag, bundskat  6.690',
  'Samlet forskudsskat, inkl. AM-bidrag, er beregnet til  41.208',
  'Forskudsopgørelse 2027  Side 2/2',
];

describe('forskudsopgørelse', () => {
  it('læser toppen, kortet og indkomsten', () => {
    const d = parseForskud(LINES);
    expect(d.year).toBe(2027);
    expect(d.kommune).toBe('Københavns');
    expect([d.skatteprocent, d.kommunePct, d.kirkePct]).toEqual([36.2, 23.39, 0.8]);
    expect(d.personfradrag).toBe(55_700_00);
    expect(d.card).toEqual({ kind: 'bikort', perMonth: 4_642_00, traekprocent: 37, from: '2027-01-01' });
    expect(d.loen).toEqual({ label: 'Lønindkomst, fri telefon og fri bil mv', before: 80_007_00, am: 6_401_00, after: 73_606_00, total: undefined });
    expect(d.honorar?.before).toBe(12_000_00);
    expect(d.su).toMatchObject({ before: 84_000_00, am: 0, after: 84_000_00 });
    expect(d.kapital.map((k) => k.after)).toEqual([250_00, -1_800_00]);
    expect(d.fradrag.map((f) => [f.label, f.after])).toEqual([['Beskæftigelsesfradrag', 11_731_00], ['Befordringsfradrag', 4_000_00]]);
    expect(d.skattepligtig).toBe(151_365_00);
    expect(d.samletSkat).toBe(41_208_00);
  });

  it('giver tal, der kan sammenlignes med Finstate (uden beskæftigelsesfradrag)', () => {
    expect(forskudFigures(parseForskud(LINES))).toEqual({ loen: 80_007_00, b: 12_000_00, su: 84_000_00, kapital: -1_550_00, fradrag: 4_000_00 });
  });
});

describe('ombrudte linjer', () => {
  it('samler en tekst, der er ombrudt rundt om tallet', () => {
    const d = parseForskud(['Forskudsopgørelse 2026', 'Sådan er forskudsskatten beregnet', 'Samlet forskudsskat, inkl. AM-bidrag, er', '98.208', 'beregnet til']);
    expect(d.samletSkat).toBe(98_208_00);
  });
});

describe('robust aflæsning', () => {
  it('klarer prikkede linjer, værdier på samme linje og manglende overskrifter', () => {
    const d = parseForskud([
      'Forskudsopgørelse 2026',
      'Skatteprocent 36,20 Kommune 23,39 Kirke 0,80',
      'Personfradrag 54.100',
      'Lønindkomst, fri telefon og fri bil mv. ....... 300.000 24.000 276.000',
      'Renteudg. af gæld til pengeinstitutter ......... 2.000',
      'Befordringsfradrag ....... 6.000',
    ]);
    expect([d.kommunePct, d.kirkePct, d.personfradrag]).toEqual([23.39, 0.8, 54_100_00]);
    expect(d.loen?.before).toBe(300_000_00);
    expect(d.kapital[0].after).toBe(-2_000_00);
    expect(d.fradrag[0]).toMatchObject({ label: 'Befordringsfradrag', after: 6_000_00 });
  });
});
