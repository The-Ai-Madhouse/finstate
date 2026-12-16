/**
 * Kurser på aktier, ETF'er og investeringsforeninger – hentes af Finstate-serveren på din egen computer og gemmes i dine data.
 *
 * Kilde: Yahoo Finance' offentlige søge- og kursendpoints (kræver ingen konto eller nøgle). Yahoo ser kun, HVILKE papirer
 * der slås op (og din IP-adresse) – aldrig hvor mange du har, dine konti eller andre data. Kurser i fremmed valuta
 * omregnes til kroner med dagens valutakurs fra samme kilde.
 */

const BASE = 'https://query1.finance.yahoo.com';
const UA = 'Mozilla/5.0 (Finstate; lokal app)';

export class PriceError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) { super(message); this.status = status; }
}

export interface Security { symbol: string; name: string; exchange?: string; type?: string }
export interface History {
  symbol: string;
  name: string;
  /** Papirets egen valuta (fx DKK, EUR, USD). */
  currency: string;
  exchange?: string;
  /** [dato, lukkekurs i øre (DKK)], stigende efter dato. */
  days: [string, number][];
}

type Fetch = typeof fetch;

const SYMBOL = /^[A-Za-z0-9.^=_-]{1,24}$/;
const TYPES: Record<string, string> = { EQUITY: 'Aktie', ETF: 'ETF', MUTUALFUND: 'Investeringsforening', INDEX: 'Indeks' };

async function getJson(http: Fetch, url: string): Promise<unknown> {
  let r: Response;
  try {
    r = await http(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new PriceError('Kunne ikke hente kurser – tjek internetforbindelsen.');
  }
  if (r.status === 404) throw new PriceError('Papiret findes ikke hos kursleverandøren.', 404);
  if (r.status === 429) throw new PriceError('Kursleverandøren siger, at der er hentet for meget – prøv igen om lidt.', 429);
  if (!r.ok) throw new PriceError(`Kursleverandøren svarede ${r.status}.`);
  return r.json();
}

/** Søg på navn, ticker eller ISIN (fx "Novo", "SPVIGAKL.CO" eller "DK0060300762"). */
export async function searchSecurities(q: string, http: Fetch = fetch): Promise<Security[]> {
  const query = q.trim().slice(0, 80);
  if (!query) return [];
  const j = await getJson(http, `${BASE}/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10&newsCount=0&listsCount=0`) as
    { quotes?: { symbol?: string; shortname?: string; longname?: string; exchDisp?: string; quoteType?: string }[] };
  return (j.quotes ?? [])
    .filter((x) => x.symbol && x.quoteType && TYPES[x.quoteType])
    .map((x) => ({ symbol: x.symbol!, name: x.longname || x.shortname || x.symbol!, exchange: x.exchDisp, type: TYPES[x.quoteType!] }));
}

interface Chart {
  meta: { currency?: string; symbol: string; longName?: string; shortName?: string; fullExchangeName?: string; gmtoffset?: number };
  timestamp?: number[];
  indicators: { quote: { close?: (number | null)[] }[] };
}

async function chart(http: Fetch, symbol: string, from: string): Promise<Chart> {
  const p1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000);
  const p2 = Math.floor(Date.now() / 1000) + 86_400;
  const j = await getJson(http, `${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d&events=`) as
    { chart?: { result?: Chart[] | null; error?: { description?: string } | null } };
  const c = j.chart?.result?.[0];
  if (!c) throw new PriceError(j.chart?.error?.description ? `Kursleverandøren: ${j.chart.error.description}` : 'Ingen kurser for papiret.', 404);
  return c;
}

/** Lukkekurser pr. dag som [dato, kurs]; datoen er børsens lokale dato. */
function closes(c: Chart): [string, number][] {
  const off = c.meta.gmtoffset ?? 0;
  const close = c.indicators.quote[0]?.close ?? [];
  const out = new Map<string, number>();
  (c.timestamp ?? []).forEach((t, i) => {
    const v = close[i];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out.set(new Date((t + off) * 1000).toISOString().slice(0, 10), v);
  });
  return [...out].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/** Kurser fra og med `from` (ISO-dato) i kroner. */
export async function fetchHistory(symbol: string, from: string, http: Fetch = fetch): Promise<History> {
  if (!SYMBOL.test(symbol)) throw new PriceError('Ugyldigt papir.', 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new PriceError('Ugyldig startdato.', 400);
  const c = await chart(http, symbol, from);
  let cur = c.meta.currency ?? 'DKK';
  let scale = 1;
  // London m.fl. noterer i pence/cents (GBp, ZAc, ILA).
  if (cur === 'GBp' || cur === 'GBX') { cur = 'GBP'; scale = 0.01; }
  if (cur === 'ZAc') { cur = 'ZAR'; scale = 0.01; }
  const raw = closes(c);
  let fx: (date: string) => number | undefined = () => 1;
  if (cur !== 'DKK') {
    if (!/^[A-Z]{3}$/.test(cur)) throw new PriceError(`Ukendt valuta: ${cur}`);
    const rates = closes(await chart(http, `${cur}DKK=X`, from));
    if (!rates.length) throw new PriceError(`Ingen valutakurs ${cur}/DKK.`);
    fx = (date) => {
      // Seneste kurs på eller før datoen (valutamarkedet holder åbent på andre dage end børsen).
      let lo = 0, hi = rates.length - 1, hit: number | undefined;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (rates[m][0] <= date) { hit = rates[m][1]; lo = m + 1; } else hi = m - 1; }
      return hit ?? rates[0][1];
    };
  }
  const days: [string, number][] = [];
  for (const [d, v] of raw) {
    const r = fx(d);
    if (r) days.push([d, Math.round(v * scale * r * 100)]);
  }
  return { symbol: c.meta.symbol || symbol, name: c.meta.longName || c.meta.shortName || symbol, currency: cur, exchange: c.meta.fullExchangeName, days };
}

export interface Intraday {
  symbol: string;
  currency: string;
  /** Sidste lukkekurs før dagen (øre, DKK) – udgangspunktet for dagens ændring. */
  prevClose?: number;
  /** [ISO-tidspunkt, kurs i øre (DKK)] hvert 5. minut i seneste handelsdag. Gemmes ikke – kun til grafen. */
  points: [string, number][];
}

/** Dagens kurser (seneste handelsdag) hvert 5. minut – til "1 dag" i grafen. */
export async function fetchIntraday(symbol: string, http: Fetch = fetch): Promise<Intraday> {
  if (!SYMBOL.test(symbol)) throw new PriceError('Ugyldigt papir.', 400);
  const j = await getJson(http, `${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m&includePrePost=false`) as
    { chart?: { result?: (Chart & { meta: { chartPreviousClose?: number; previousClose?: number } })[] | null } };
  const c = j.chart?.result?.[0];
  if (!c) throw new PriceError('Ingen kurser i dag for papiret.', 404);
  let cur = c.meta.currency ?? 'DKK', scale = 1;
  if (cur === 'GBp' || cur === 'GBX') { cur = 'GBP'; scale = 0.01; }
  if (cur === 'ZAc') { cur = 'ZAR'; scale = 0.01; }
  let fx = 1;
  if (cur !== 'DKK') {
    if (!/^[A-Z]{3}$/.test(cur)) throw new PriceError(`Ukendt valuta: ${cur}`);
    const r = await getJson(http, `${BASE}/v8/finance/chart/${encodeURIComponent(`${cur}DKK=X`)}?range=5d&interval=1d`) as { chart?: { result?: Chart[] | null } };
    const rc = r.chart?.result?.[0];
    const closesFx = (rc?.indicators.quote[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
    if (!closesFx.length) throw new PriceError(`Ingen valutakurs ${cur}/DKK.`);
    fx = closesFx[closesFx.length - 1];
  }
  const close = c.indicators.quote[0]?.close ?? [];
  const points: [string, number][] = [];
  (c.timestamp ?? []).forEach((t, i) => {
    const v = close[i];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) points.push([new Date(t * 1000).toISOString(), Math.round(v * scale * fx * 100)]);
  });
  const prev = c.meta.chartPreviousClose ?? c.meta.previousClose;
  return { symbol: c.meta.symbol || symbol, currency: cur, prevClose: prev ? Math.round(prev * scale * fx * 100) : undefined, points };
}
