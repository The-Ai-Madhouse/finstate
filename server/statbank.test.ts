import { describe, expect, it } from 'vitest';
import { parsePskat } from './statbank.ts';

describe('Danmarks Statistik PSKAT', () => {
  it('fortolker kommune- og kirkeskat og springer regioner over', () => {
    const rows = ['OMRÅDE;SKATPCT;TID;INDHOLD', 'Hele landet;Kommunal udskrivningsprocent;2027;25,07', 'Hele landet;Kirkeskatteprocent;2027;0,87', 'Region Hovedstaden;Kommunal udskrivningsprocent;2027;24,0'];
    for (let i = 0; i < 98; i++) rows.push(`K${i};Kommunal udskrivningsprocent;2027;25,${i % 10}0`, `K${i};Kirkeskatteprocent;2027;0,80`);
    const r = parsePskat(rows.join('\n'));
    expect(Object.keys(r.years['2027'])).toHaveLength(98);
    expect(r.years['2027'].K3).toEqual([25.3, 0.8]);
    expect(r.avg['2027']).toEqual([25.07, 0.87]);
    // Et år uden alle kommuner tælles ikke med.
    expect(parsePskat('OMRÅDE;SKATPCT;TID;INDHOLD\nK1;Kommunal udskrivningsprocent;2028;25,0').years['2028']).toBeUndefined();
  });
});
