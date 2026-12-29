/**
 * Kommuneskat og kirkeskat for alle kommuner – hentes af Finstate-serveren på din egen computer fra Danmarks Statistiks
 * åbne API (tabel PSKAT). Der sendes kun, hvilke år der spørges om – ingen af dine data.
 */

type Fetch = typeof fetch;

export class StatbankError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) { super(message); this.status = status; }
}

/** År → kommune → [kommuneskat, kirkeskat] (procent). */
export type KommuneTable = Record<string, Record<string, [number, number]>>;

/** Fortolker PSKAT i BULK-format: "OMRÅDE;SKATPCT;TID;INDHOLD". Regioner, landsdele og Christiansø springes over. */
export function parsePskat(csv: string): { years: KommuneTable; avg: Record<string, [number, number]> } {
  const years: KommuneTable = {};
  const avg: Record<string, [number, number]> = {};
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  for (const line of lines.slice(1)) {
    const [area, kind, year, value] = line.split(';');
    if (!area || !year || !value || /^(region|landsdel)/i.test(area) || area === 'Christiansø') continue;
    const v = Number(value.replace(',', '.'));
    if (!Number.isFinite(v)) continue;
    const idx = /^kommunal/i.test(kind) ? 0 : /^kirke/i.test(kind) ? 1 : -1;
    if (idx < 0) continue;
    const target = area === 'Hele landet' ? (avg[year] ??= [NaN, NaN]) : ((years[year] ??= {})[area] ??= [NaN, NaN]);
    if (idx === 0) target[0] = v; else target[1] = v;
  }
  // Kun år, hvor alle kommuner har begge satser.
  for (const [y, m] of Object.entries(years)) {
    if (Object.values(m).some(([a, b]) => !Number.isFinite(a) || !Number.isFinite(b)) || Object.keys(m).length < 90) { delete years[y]; delete avg[y]; }
  }
  return { years, avg };
}

export async function fetchKommuneskat(years: number[], http: Fetch = fetch): Promise<{ years: KommuneTable; avg: Record<string, [number, number]> }> {
  const ys = [...new Set(years)].filter((y) => Number.isInteger(y) && y >= 2007 && y <= 2100).map(String);
  if (!ys.length) throw new StatbankError('Ingen gyldige år.', 400);
  const body = { table: 'PSKAT', format: 'BULK', lang: 'da', variables: [{ code: 'OMRÅDE', values: ['*'] }, { code: 'SKATPCT', values: ['KOM', 'KIRKE'] }, { code: 'Tid', values: ys }] };
  let r: Response;
  try {
    r = await http('https://api.statbank.dk/v1/data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new StatbankError('Kunne ikke hente fra Danmarks Statistik – tjek internetforbindelsen.');
  }
  // Et år, der ikke findes endnu, giver en fejl fra API'et – så findes satserne ikke endnu.
  if (r.status === 400) throw new StatbankError(`Danmarks Statistik har ikke satserne for ${ys.join(', ')} endnu.`, 404);
  if (!r.ok) throw new StatbankError(`Danmarks Statistik svarede ${r.status}.`);
  return parsePskat(await r.text());
}
