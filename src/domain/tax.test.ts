import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { befordring, deductionTotal, findDeductions, kmPerDay } from './fradrag';
import { localRates } from './tax';
import { KOMMUNE_NAVNE } from './kommuner';
import { calcTax, defaultTaxSettings, missingRecommended, taxKindOf, withRecommendedCategories, grossFromNet, guessTaxKind, reopenDeadline, salaryIn, taxRatesFor, taxStatus, taxSteps, TAX_RATES } from './tax';

const base = { pension: 0, otherPersonal: 0, kapital: 0, aktie: 0, deductions: 0, kommune: 25, kirke: 0.7 };

describe('skatteberegning', () => {
  it('regner en almindelig løn (2026) – AM, kommune, bund, beskæftigelses- og jobfradrag', () => {
    const c = calcTax({ ...base, amBase: 400_000_00 }, TAX_RATES[2026]);
    expect(c.lines.find((l) => l.key === 'am')!.amount).toBe(32_000_00);
    expect(c.besk).toBe(51_000_00);           // 12,75 % af 400.000
    expect(c.job).toBe(3_100_00);             // loftet
    expect(c.personlig).toBe(368_000_00);
    // Kommune + kirke: 25,7 % af (368.000 − 51.000 − 3.100 − 54.100).
    expect(c.lines.find((l) => l.key === 'kommune')!.amount).toBe(Math.round(0.257 * 259_800_00));
    expect(c.lines.find((l) => l.key === 'bund')!.amount).toBe(Math.round(0.1201 * 313_900_00));
    expect(c.lines.some((l) => l.key.startsWith('step'))).toBe(false);
  });

  it('lægger mellem-, top- og toptopskat på over grænserne og bruger skatteloftet', () => {
    const c = calcTax({ ...base, amBase: 1_000_000_00 }, TAX_RATES[2026]);
    const p = 920_000_00;
    expect(c.lines.find((l) => l.key === 'step0')!.amount).toBe(Math.round(0.075 * (p - 641_200_00)));
    expect(c.lines.find((l) => l.key === 'step1')!.amount).toBe(Math.round(0.075 * (p - 777_900_00)));
    expect(c.lines.find((l) => l.key === 'step2')).toBeUndefined();
    // Høj kommuneskat: mellemskatten nedsættes, så kommune + bund + mellem ≤ 44,57 %.
    const hi = calcTax({ ...base, amBase: 1_000_000_00, kommune: 26 }, TAX_RATES[2026]);
    const s0 = hi.lines.find((l) => l.key === 'step0')!;
    expect(s0.note).toBe('nedsat af skatteloftet');
    expect(s0.amount).toBe(Math.round((0.4457 - 0.1201 - 0.26) * (p - 641_200_00)));
    // 2025: én topskat på 15 %.
    const old = calcTax({ ...base, amBase: 1_000_000_00 }, TAX_RATES[2025]);
    expect(old.lines.find((l) => l.key === 'step0')!.label).toMatch(/^Topskat/);
  });

  it('giver nedslag for renteudgifter og regner aktieskat i to trin', () => {
    const c = calcTax({ ...base, amBase: 300_000_00, kapital: -60_000_00, aktie: 100_000_00 }, TAX_RATES[2026]);
    expect(c.lines.find((l) => l.key === 'nedslag')!.amount).toBe(-4_000_00);   // 8 % af 50.000
    expect(c.lines.find((l) => l.key === 'aktie')!.amount).toBe(Math.round(79_400_00 * 0.27 + 20_600_00 * 0.42));
  });

  it('regner løn før skat ud fra det udbetalte (og skatten går op)', () => {
    const r = TAX_RATES[2026];
    const g = grossFromNet(300_000_00, r, 25, 0.7);
    const c = calcTax({ ...base, amBase: g.gross }, r);
    expect(Math.abs(g.gross - c.total - 300_000_00)).toBeLessThan(200);
    expect(g.am).toBe(Math.round(g.gross * 0.08));
  });

  it('kender satserne for kendte år og bruger nærmeste for ukendte', () => {
    expect(taxRatesFor(2026).exact).toBe(true);
    expect(taxRatesFor(2030)).toEqual({ rates: TAX_RATES[2027], exact: false, year: 2027 });
    expect(taxRatesFor(2030, { rateOverrides: { 2030: TAX_RATES[2026] } })).toEqual({ rates: TAX_RATES[2026], exact: true, own: true, year: 2030 });
    expect(reopenDeadline(2023)).toBe('2027-05-01');
  });

  it('gætter kategoriernes skattetype', () => {
    expect(guessTaxKind({ name: 'Løn', kind: 'income' })).toBe('loen');
    expect(guessTaxKind({ name: 'Renter & afkast', kind: 'both' })).toBe('kapital');
    expect(guessTaxKind({ name: 'Udbytte', kind: 'income' })).toBe('aktie');
    expect(guessTaxKind({ name: 'SU', kind: 'income' })).toBe('overforsel');
    expect(guessTaxKind({ name: 'Honorar & freelance', kind: 'income' })).toBe('b');
    expect(guessTaxKind({ name: 'Gaver modtaget', kind: 'income' })).toBe('off');
    expect(guessTaxKind({ name: 'Feriepenge', kind: 'income' })).toBe('loen');
    expect(guessTaxKind({ name: 'Dagligvarer', kind: 'expense' })).toBe('off');
  });
});

describe('årsopgørelse fra data', () => {
  it('bruger lønsedlernes tal, når de findes, og ellers det udbetalte', () => {
    const d = demoData();
    const s = defaultTaxSettings();
    const e0 = buildEngine(d);
    const before = salaryIn(d, e0.ledger, s, 2025);
    expect(before.slips).toBe(0);
    expect(before.netOnly.count).toBeGreaterThan(0);
    // Uden lønsedler går skatten af lønnen op (antaget korrekt trukket).
    const st0 = taxStatus(d, e0.ledger, { ...s, cats: { 'bo-renter-afkast': 'off' } }, 2025, '2026-12-17', 0);
    expect(Math.abs(st0.result)).toBeLessThan(100_00);

    // Én løn med lønseddel: tallene kommer fra lønsedlen.
    const t = d.txs.find((x) => x.date.startsWith('2025-03') && /Løn Nordlys/.test(x.text))!;
    t.attachments = [{ id: 'a1', name: 'l.pdf', size: 1, type: 'application/pdf', addedAt: '2025-03-01', label: 'Lønseddel', payslip: { gross: 36_000_00, net: t.amount, aSkat: 8_000_00, amBidrag: 2_640_00, atp: 99_00, pensionOwn: 0, pensionEmployer: 2_000_00, payDate: t.date, v: 2 } }];
    const e1 = buildEngine(d);
    const after = salaryIn(d, e1.ledger, s, 2025);
    expect(after.slips).toBe(1);
    expect(after.netOnly.count).toBe(before.netOnly.count - 1);
    expect(after.byMonth[2].aSkat).toBe(8_000_00);
    expect(after.byMonth[2].pension).toBe(2_000_00);
  });

  it('projicerer resten af et igangværende år ud fra de seneste lønmåneder', () => {
    const d = demoData();
    const e = buildEngine(d);
    const s = defaultTaxSettings();
    const full = taxStatus(d, e.ledger, s, 2025, '2026-01-10', 0);
    expect(full.running).toBe(false);
    expect(full.projected.monthsAdded).toBe(0);
    // Kun data til og med juni: resten af året lægges til.
    const d2 = demoData();
    d2.txs = d2.txs.filter((t) => t.date < '2025-07-01');
    const e2 = buildEngine(d2);
    const mid = taxStatus(d2, e2.ledger, s, 2025, '2025-07-03', 0);
    expect(mid.running).toBe(true);
    expect(mid.projected.monthsAdded).toBe(6);
    expect(mid.projected.gross).toBeGreaterThan(mid.salary.gross * 1.9);
    expect(taxSteps(mid)[0].reached).toBe(true);
  });

  it('fradrag sænker skatten', () => {
    const d = demoData();
    const e = buildEngine(d);
    const s = defaultTaxSettings();
    const a = taxStatus(d, e.ledger, s, 2025, '2026-01-10', 0);
    const b = taxStatus(d, e.ledger, s, 2025, '2026-01-10', 10_000_00);
    // Uden valgt kommune: landsgennemsnittet for 2025 (25,07 % + 0,87 %).
    expect(a.calc.total - b.calc.total).toBe(Math.round(0.2594 * 10_000_00));
    // Med en kommune: dens satser.
    const k = { ...s, kommuneName: 'København' };
    expect(taxStatus(d, e.ledger, k, 2025, '2026-01-10', 0).calc.total - taxStatus(d, e.ledger, k, 2025, '2026-01-10', 10_000_00).calc.total).toBe(Math.round(0.243 * 10_000_00));
  });
});

describe('glemte fradrag', () => {
  it('regner kørselsfradrag (over 24 km om dagen)', () => {
    const r = TAX_RATES[2026];
    expect(kmPerDay(10, r)).toBe(0);
    expect(kmPerDay(30, r)).toBeCloseTo(36 * 3.17);
    expect(kmPerDay(70, r)).toBeCloseTo(96 * 3.17 + 20 * 1.59);
    expect(befordring({ km: 30, days: 200 }, r)).toBe(Math.round(36 * 3.17 * 200 * 100));
  });

  it('finder fagforening, a-kasse, gaver og håndværkere i bankdata – med lofter og egne beløb', () => {
    const d = demoData();
    const t0 = d.txs[0];
    const tx = (id: string, text: string, amount: number) => ({ ...t0, id, text, amount, date: '2025-04-02', splits: undefined, manual: undefined });
    d.txs.push(tx('f1', 'HK Kontingent', -6_000_00), tx('f2', 'HK Kontingent', -6_000_00), tx('a1', 'Akademikernes A-kasse', -500_00),
      tx('g1', 'Røde Kors donation', -300_00), tx('s1', 'VVS Hansen ApS', -12_000_00), tx('x1', 'Netto', -300_00));
    const e = buildEngine(d);
    const s = defaultTaxSettings();
    const list = findDeductions(d, e.ledger, s, 2025);
    const by = (k: string) => list.find((x) => x.key === k)!;
    expect(by('fagforening').found).toBe(12_000_00);
    expect(by('fagforening').amount).toBe(7_000_00);   // loftet
    expect(by('akasse').amount).toBe(500_00);
    expect(by('gaver').amount).toBe(300_00);
    expect(by('service').found).toBe(12_000_00);
    expect(by('service').amount).toBe(0);              // kun arbejdslønnen – du skriver den selv
    expect(deductionTotal(list)).toBe(7_800_00);
    // Egne beløb og "ikke relevant".
    s.years['2025'] = { ded: { service: { amount: 8_000_00 }, gaver: { state: 'no' } }, km: 30, days: 200 };
    const l2 = findDeductions(d, e.ledger, s, 2025);
    expect(l2.find((x) => x.key === 'service')!.amount).toBe(8_000_00);
    expect(l2.find((x) => x.key === 'gaver')!.amount).toBe(0);
    expect(l2.find((x) => x.key === 'befordring')!.amount).toBe(Math.round(36 * 2.23 * 200 * 100));
  });
});

describe('skattetyper', () => {
  it('underkategorier arver hovedkategoriens type – medmindre navnet eller du siger andet', () => {
    const categories = [
      { id: 'l', name: 'Løn', kind: 'income' as const },
      { id: 'l-fast', name: 'Fast løn', kind: 'income' as const, parentId: 'l' },
      { id: 'l-div', name: 'Diverse', kind: 'income' as const, parentId: 'l' },
      { id: 'l-hon', name: 'Honorar', kind: 'income' as const, parentId: 'l' },
    ];
    const s = defaultTaxSettings();
    expect(taxKindOf({ categories }, s, 'l-div')).toBe('loen');   // arvet (navnet siger intet)
    expect(taxKindOf({ categories }, s, 'l-hon')).toBe('b');      // navnet
    s.cats = { l: 'b' };
    expect(taxKindOf({ categories }, s, 'l-fast')).toBe('b');     // din indstilling på hovedkategorien
    s.cats = { l: 'b', 'l-fast': 'loen' };
    expect(taxKindOf({ categories }, s, 'l-fast')).toBe('loen');  // din egen på underkategorien
  });

  it('honorarer (B-indkomst) giver AM-bidrag og skat, der ikke er trukket', () => {
    const d = demoData();
    d.txs = d.txs.map((t) => (/^Faktura/.test(t.text) ? { ...t, manual: { type: 'income', categoryId: 'in-honorar-freelance' } } : t));
    const e = buildEngine(d);
    const s = defaultTaxSettings();
    const base = taxStatus(d, e.ledger, { ...s, cats: { 'in-honorar-freelance': 'off' } }, 2025, '2026-01-10', 0);
    const withB = taxStatus(d, e.ledger, s, 2025, '2026-01-10', 0);
    expect(withB.b.income).toBe(4 * 3_800_00);
    expect(withB.paid.total).toBe(base.paid.total);
    expect(withB.result - base.result).toBe(withB.b.tax);
    expect(withB.b.rate).toBeGreaterThan(0.35);
    expect(withB.b.rate).toBeLessThan(0.6);
  });

  it('overførsler (SU) regnes om til før skat – og skatten antages trukket korrekt', () => {
    const d = demoData();
    const s = defaultTaxSettings();
    const before = taxStatus(d, buildEngine(d).ledger, s, 2025, '2026-01-10', 0);
    for (let m = 1; m <= 12; m++) d.txs.push({ ...d.txs[0], id: `su${m}`, date: `2025-${String(m).padStart(2, '0')}-27`, text: 'SU', amount: 5_000_00, manual: { type: 'income', categoryId: 'in-su-overfoersler--su' }, splits: undefined });
    const st = taxStatus(d, buildEngine(d).ledger, s, 2025, '2026-01-10', 0);
    expect(st.overforsel.net).toBe(60_000_00);
    expect(st.overforsel.gross).toBeGreaterThan(60_000_00);
    expect(st.paid.overforsel).toBe(st.overforsel.gross - 60_000_00);
    expect(Math.abs(st.result - before.result)).toBeLessThan(300_00);
  });

  it('foreslår og opretter de anbefalede indtægtskategorier med skattetype', () => {
    const d = demoData();
    d.categories = d.categories.filter((c) => !/feriepenge|bonus|honorar|\bsu\b|dagpenge|overførsler/i.test(c.name));
    const miss = missingRecommended(d.categories).map((m) => m.name);
    expect(miss).toContain('Feriepenge');
    const d2 = withRecommendedCategories(d);
    expect(missingRecommended(d2.categories)).toEqual([]);
    const fp = d2.categories.find((c) => c.name === 'Feriepenge')!;
    expect(d2.categories.find((c) => c.id === fp.parentId)?.name).toMatch(/^Løn/);
    expect(d2.tax?.cats?.[fp.id]).toBe('loen');
    const su = d2.categories.find((c) => c.name === 'SU');
    if (su) expect(taxKindOf(d2, d2.tax!, su.id)).toBe('overforsel');
  });
});

describe('kommuner', () => {
  it('kender alle 98 kommuner og slår satserne op pr. år', () => {
    expect(KOMMUNE_NAVNE).toHaveLength(98);
    expect(localRates({ kommuneName: 'København', church: true }, 2026)).toEqual({ kommune: 23.39, kirke: 0.8, source: 'kommune', exact: true, year: 2026 });
    // Hentede satser for et nyt år går forud.
    const f = { at: '2027-11-20', years: { 2028: { København: [23.1, 0.8] as [number, number] } }, avg: { 2028: [25.1, 0.87] as [number, number] } };
    expect(localRates({ kommuneName: 'København', church: true, kommuneFetch: f }, 2028)).toMatchObject({ kommune: 23.1, exact: true });
    expect(localRates({ kommuneName: 'København', church: true }, 2028)).toMatchObject({ kommune: 23.39, exact: false, year: 2027 });
    expect(localRates({ kommuneName: 'København', church: false }, 2026).kirke).toBe(0);
    expect(localRates({ kommuneName: 'København', church: true }, 2030).exact).toBe(false);
    expect(localRates({ kommune: 24, kirke: 0.5, church: true }, 2026)).toMatchObject({ kommune: 24, kirke: 0.5, source: 'own' });
    expect(localRates({ church: true }, 2026)).toMatchObject({ kommune: 25.05, kirke: 0.87, source: 'avg' });
  });
});

describe('flere fradrag', () => {
  it('bro-fradrag, yderkommune, lønmodtagerudgifter over bundgrænsen og børnebidrag', async () => {
    const { broFradrag, findDeductions: fd, kmPerDay: kpd } = await import('./fradrag');
    const r = TAX_RATES[2026];
    expect(broFradrag({ bro: { sbCar: 10, osTrain: 4 } }, r)).toBe((10 * 110 + 4 * 8) * 100);
    expect(kpd(30, r, true)).toBeCloseTo(36 * 3.51);
    const d = demoData();
    const t0 = d.txs[0];
    d.txs.push({ ...t0, id: 'bb', text: 'Udbetaling Danmark børnebidrag', amount: -1_600_00, date: '2026-03-01', splits: undefined, manual: undefined });
    const e = buildEngine(d);
    const s = defaultTaxSettings();
    s.years['2026'] = { ded: { loenmodtager: { amount: 10_000_00 } } };
    const l = fd(d, e.ledger, s, 2026);
    expect(l.find((x) => x.key === 'loenmodtager')!.amount).toBe(2_400_00);
    expect(l.find((x) => x.key === 'boernebidrag')!.found).toBe(1_600_00);
    expect(l.find((x) => x.key === 'boernebidrag')!.amount).toBe(1_600_00);
  });

  it('privat ratepension trækkes fra i personlig indkomst, og der gives ekstra pensionsfradrag', () => {
    const d = demoData();
    const e = buildEngine(d);
    const s = defaultTaxSettings();
    const a = taxStatus(d, e.ledger, s, 2026, '2027-01-10', 0);
    const b = taxStatus(d, e.ledger, s, 2026, '2027-01-10', 0, { privatePension: 20_000_00 });
    expect(a.calc.personlig - b.calc.personlig).toBe(20_000_00);
    expect(b.calc.stepBase).toBe(a.calc.stepBase);
    expect(b.ekstraPension.amount).toBe(Math.round(0.12 * 20_000_00));
    expect(taxStatus(d, e.ledger, { ...s, nearPension: true }, 2026, '2027-01-10', 0, { privatePension: 20_000_00 }).ekstraPension.amount).toBe(Math.round(0.32 * 20_000_00));
  });
});
