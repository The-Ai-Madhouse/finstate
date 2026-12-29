import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import { buildEngine } from './engine';
import { categoryTrend, monthsOf } from './monthly';

describe('følg kategorier måned for måned', () => {
  const d = demoData();
  const e = buildEngine(d);
  const p = d.periods.find((x) => x.id === 'p-2025')!;
  const bolig = d.categories.find((c) => c.name === 'Bolig' && !c.parentId)!;
  const kids = d.categories.filter((c) => c.parentId === bolig.id);

  it('sums a category with its subcategories per month – minus is money out', () => {
    const { months, series } = categoryTrend(d.categories, e.ledger, p, [bolig.id], false);
    expect(months).toEqual(monthsOf(p));
    expect(series).toHaveLength(1);
    expect(series[0].label).toBe('Bolig');
    expect(series[0].values.every((v) => v <= 0)).toBe(true);
    expect(series[0].total).toBe(series[0].values.reduce((a, b) => a + b, 0));
    // Samme som regnskabets bevægelser på kategorien og dens underkategorier i perioden.
    const cats = new Set([bolig.id, ...kids.map((k) => k.id)]);
    const direct = e.ledger.postings.filter((x) => x.ref.startsWith('cat:') && cats.has(x.ref.slice(4)) && x.date >= p.start && x.date <= p.end).reduce((s, x) => s + x.amount, 0);
    expect(series[0].total).toBe(direct);
  });

  it('splits into subcategories that add up to the same total', () => {
    const whole = categoryTrend(d.categories, e.ledger, p, [bolig.id], false).series[0];
    const parts = categoryTrend(d.categories, e.ledger, p, [bolig.id], true).series;
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((s) => s.label === 'Bolig (uden underkategori)' || (s.label.startsWith('Bolig › ') && !s.label.startsWith('Bolig › Bolig')))).toBe(true);
    expect(parts.every((s) => s.values.some((v) => v !== 0))).toBe(true);
    expect(parts.reduce((s, x) => s + x.total, 0)).toBe(whole.total);
    whole.values.forEach((v, i) => expect(parts.reduce((s, x) => s + x.values[i], 0)).toBe(v));
  });

  it('follows several categories at once, income as plus', () => {
    const lon = d.categories.find((c) => c.kind === 'income')!;
    const { series } = categoryTrend(d.categories, e.ledger, p, [bolig.id, lon.id], false);
    expect(series.map((s) => s.id)).toEqual([bolig.id, lon.id]);
    expect(series[1].total).toBeGreaterThan(0);
  });
});
