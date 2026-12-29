/**
 * Kurser hentes af Finstate-serveren på din egen computer (server/prices.ts). I demoen findes ingen server –
 * der svarer vi med fiktive papirer og kurser, så funktionen kan vises.
 */
import { DEMO } from '../demo';
import { PHONE } from '../phone';
import { useStore } from '../store/store';

export interface Security { symbol: string; name: string; exchange?: string; type?: string }
export interface History { symbol: string; name: string; currency: string; exchange?: string; days: [string, number][] }

async function api<T>(path: string, body?: unknown): Promise<T> {
  if (PHONE) throw new Error('Papirer og kurser slås op på computeren – resten kan du rette her.');
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
  return j as T;
}

// ------------------------------------------------------------------ demo: fiktive papirer
const DEMO_PAPERS: (Security & { base: number; drift: number; vol: number; currency: string })[] = [
  { symbol: 'DEMO-GLOBAL', name: 'Demo Indeks Globale Aktier KL', exchange: 'København', type: 'Investeringsforening', base: 160, drift: 0.0004, vol: 0.008, currency: 'DKK' },
  { symbol: 'DEMO-DK', name: 'Demo Danske Aktier KL', exchange: 'København', type: 'Investeringsforening', base: 95, drift: 0.0002, vol: 0.01, currency: 'DKK' },
  { symbol: 'DEMO-PHARMA', name: 'Fiktiv Pharma A/S B', exchange: 'København', type: 'Aktie', base: 620, drift: 0.0001, vol: 0.018, currency: 'DKK' },
  { symbol: 'DEMO-WORLD', name: 'Demo World UCITS ETF', exchange: 'Amsterdam', type: 'ETF', base: 85, drift: 0.0004, vol: 0.009, currency: 'EUR' },
];

function demoHistory(symbol: string, from: string): History {
  const m = symbol.match(/^DEMO-([A-Z]{2}[A-Z0-9]{9}\d)$/);
  if (m) return demoIsinHistory(symbol, m[1], from);
  const p = DEMO_PAPERS.find((x) => x.symbol === symbol);
  if (!p) throw new Error('Papiret findes ikke hos kursleverandøren.');
  // Deterministisk "tilfældig" gang fra 2020, så samme dag altid har samme kurs.
  let seed = [...symbol].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 - 0.5; };
  const fx = p.currency === 'EUR' ? 7.46 : 1;
  const days: [string, number][] = [];
  const end = new Date().toISOString().slice(0, 10);
  let v = p.base;
  for (let t = Date.parse('2020-01-01'); ; t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (d > end) break;
    if (new Date(t).getUTCDay() % 6 === 0) continue;
    v *= 1 + p.drift + rnd() * p.vol * 2;
    if (d >= from) days.push([d, Math.round(v * fx * 100)]);
  }
  return { symbol, name: p.name, currency: p.currency, exchange: p.exchange, days };
}

/** Fiktive kurser for et papir fra en eksport: en tilfældig gang, der rammer handlens kurs på handelsdagen. */
function demoIsinHistory(symbol: string, isin: string, from: string): History {
  const h = useStore.getState().data.holdings?.find((x) => x.isin === isin);
  const c = h?.changes.filter((x) => x.price || x.amount).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
  const anchor = c ? { date: c.date, price: c.price ?? (c.amount! / 100) / Math.abs(c.qty) } : { date: '2024-01-02', price: 100 };
  let seed = [...isin].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) >>> 0, 11);
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 - 0.5; };
  const end = new Date().toISOString().slice(0, 10);
  const walk: [string, number][] = [];
  let v = 1;
  for (let t = Date.parse('2020-01-01'); ; t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (d > end) break;
    if (new Date(t).getUTCDay() % 6 === 0) continue;
    v *= 1 + 0.0003 + rnd() * 0.022;
    walk.push([d, v]);
  }
  const at = walk.filter(([d]) => d <= anchor.date).pop()?.[1] ?? walk[0][1];
  const k = anchor.price / at;
  return { symbol, name: `${h?.name ?? isin} (demo-kurser)`, currency: 'DKK', exchange: 'København', days: walk.filter(([d]) => d >= from).map(([d, x]) => [d, Math.round(x * k * 100)]) };
}

// ------------------------------------------------------------------

/** Kan denne Finstate hente kurser? (Kræver serveren på din egen computer – eller demoen.) */
export async function pricesAvailable(): Promise<boolean> {
  if (DEMO) return true;
  if (PHONE) return true; // beholdningen kan ses og rettes – kun hentning mangler
  try { await api('/api/prices/search?q='); return true; } catch { return false; }
}

export async function searchPapers(q: string): Promise<Security[]> {
  if (DEMO) {
    const s = q.trim().toLowerCase();
    // ISIN fra en eksport: demoen kender ingen rigtige papirer – giv et fiktivt papir, hvis kurser tager udgangspunkt i handlen.
    if (/^[A-Z]{2}[A-Z0-9]{9}\d$/i.test(q.trim())) {
      const isin = q.trim().toUpperCase();
      const h = useStore.getState().data.holdings?.find((x) => x.isin === isin);
      return [{ symbol: `DEMO-${isin}`, name: `${h?.name ?? isin} (demo-kurser)`, exchange: 'København', type: 'Aktie' }];
    }
    const hit = DEMO_PAPERS.filter((p) => `${p.name} ${p.symbol}`.toLowerCase().includes(s));
    // Demoen kender kun sine egne fiktive papirer – søger man på noget andet, vises de alle.
    return (hit.length ? hit : DEMO_PAPERS).map(({ symbol, name, exchange, type }) => ({ symbol, name, exchange, type }));
  }
  return (await api<{ results: Security[] }>(`/api/prices/search?q=${encodeURIComponent(q)}`)).results;
}

export async function fetchPrices(symbol: string, from: string): Promise<History> {
  if (DEMO) { await new Promise((r) => setTimeout(r, 250)); return demoHistory(symbol, from); }
  return api<History>('/api/prices/history', { symbol, from });
}

export interface Intraday { symbol: string; currency: string; prevClose?: number; points: [string, number][] }

/** Dagens kurser hvert 5. minut (seneste handelsdag) – hentes kun til grafen og gemmes ikke. */
export async function fetchIntraday(symbol: string, lastClose?: number): Promise<Intraday> {
  if (DEMO) {
    await new Promise((r) => setTimeout(r, 150));
    // Fiktiv handelsdag 9–17 i dag (eller seneste hverdag) omkring den seneste lukkekurs.
    const d = new Date();
    // Før børsen åbner (eller i weekenden): seneste handelsdag – som hos kursleverandøren.
    if (d.getHours() < 9) d.setDate(d.getDate() - 1);
    while (d.getDay() % 6 === 0) d.setDate(d.getDate() - 1);
    let seed = [...symbol, ...d.toDateString()].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 3);
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 - 0.5; };
    const base = lastClose ?? 10000;
    const now = new Date();
    const points: [string, number][] = [];
    let v = base;
    for (let m = 9 * 60; m <= 17 * 60; m += 5) {
      const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(m / 60), m % 60);
      if (d.toDateString() === now.toDateString() && t > now) break;
      v *= 1 + rnd() * 0.004;
      points.push([t.toISOString(), Math.round(v)]);
    }
    return { symbol, currency: 'DKK', prevClose: base, points };
  }
  return api<Intraday>(`/api/prices/intraday?symbol=${encodeURIComponent(symbol)}`);
}
