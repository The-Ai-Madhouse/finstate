/** Import: hvilken kolonne i filen indeholder hvad – fælles for bankfiler og depot-eksporter. */
import { useState } from 'react';
import { isCompleteMapping, type ParsedSheet } from '../../domain/csv';
import type { ColumnMapping } from '../../domain/types';
import { InfoBox, SearchCombo } from './common';

/** En fil, der er valgt, men endnu ikke importeret. */
export interface Pending {
  key: string;
  fileName: string;
  sheet: ParsedSheet;
  mapping: Partial<ColumnMapping>;
  accountId?: string;
  /** Perioden filen dækker (standard: første til sidste transaktion i filen). */
  from?: string;
  to?: string;
}

const FIELDS: { k: keyof ColumnMapping; label: string; required?: boolean; help: string }[] = [
  { k: 'date', label: 'Dato', required: true, help: 'Bogføringsdato' },
  { k: 'amount', label: 'Beløb', required: true, help: 'Negativt = penge ud' },
  { k: 'balance', label: 'Saldo', help: 'Bruges til automatisk afstemning' },
  { k: 'note', label: 'Din kommentar', help: 'Gemmes som note på transaktionen' },
  { k: 'category', label: 'Bankens hovedkategori', help: 'Kun til forslag' },
  { k: 'subcategory', label: 'Bankens underkategori', help: 'Kun til forslag' },
  { k: 'accountName', label: 'Kontonavn eller depot', help: 'Vælger kontoen automatisk' },
  { k: 'fee', label: 'Kurtage/gebyr', help: 'Værdipapirhandel: kurtagen skilles fra købsprisen' },
];

export function ColumnSection({ step, sheet, mapping, onChange }: { step: number; sheet: ParsedSheet; mapping: Partial<ColumnMapping>; onChange: (m: Partial<ColumnMapping>) => void }) {
  const complete = isCompleteMapping(mapping);
  const [showCols, setShowCols] = useState(!complete);
  const [showFile, setShowFile] = useState(false);
  const colName = (i?: number) => (i === undefined ? undefined : sheet.header[i] || `Kolonne ${i + 1}`);
  const setCol = (k: keyof ColumnMapping, v: string) => {
    const m = { ...mapping };
    if (k === 'text') m.text = v === '' ? [] : [Number(v)];
    else if (v === '') delete m[k];
    else (m as Record<string, number>)[k] = Number(v);
    onChange(m);
  };
  const colSelect = (k: keyof ColumnMapping, value: number | undefined, optional: boolean) => (
    <SearchCombo className="sm" options={sheet.header.map((h, i) => ({ id: String(i), label: h || `Kolonne ${i + 1}`, hint: sheet.rows[0]?.[i] ? `· fx ${sheet.rows[0][i].slice(0, 24)}` : undefined }))}
      value={value === undefined ? undefined : String(value)} allowClear={optional ? '— bruges ikke —' : undefined} placeholder="— vælg —"
      searchPlaceholder="Søg kolonne…" ariaLabel={`Kolonne: ${k}`} emptyText="Ingen kolonne matcher" onChange={(id) => setCol(k, id ?? '')} />
  );
  const detected = [
    ['Dato', colName(mapping.date)],
    ['Tekst', mapping.text?.map(colName).join(' + ')],
    ['Beløb', colName(mapping.amount)],
    ['Saldo', colName(mapping.balance)],
    ['Kommentar', colName(mapping.note)],
    ['Kurtage', colName(mapping.fee)],
  ].filter(([, v]) => v);
  return (
    <>
      <div className="section-label">{step} · Hvad står i filens kolonner?</div>
      {complete && !showCols ? (<>
        <div className="row" style={{ marginBottom: 12 }}>
          <span className="chip user">Genkendt automatisk ✓</span>
          <span className="small ink2">{detected.map(([k, v]) => `${k}: ${v}`).join(' · ')}</span>
          <button className="btn sm ghost" onClick={() => setShowCols(true)}>Ret kolonner</button>
          <button className="btn sm ghost" onClick={() => setShowFile((x) => !x)} aria-expanded={showFile}>{showFile ? 'Skjul filen ▴' : `Vis filens ${sheet.rows.length} rækker ▾`}</button>
        </div>
        {showFile && <FileRows sheet={sheet} />}
      </>) : (
        <>
          <InfoBox label="Hvad er kolonnevalget?">
            Her fortæller du kun Finstate, <b>hvilken kolonne i filen der indeholder hvad</b> – det har intet med din kategorisering at gøre.
            Det huskes til næste gang, du importerer en fil i samme format.
          </InfoBox>
          <div className="row" style={{ marginBottom: 12, alignItems: 'flex-start' }}>
            <label className="field">Tekst {colSelect('text', mapping.text?.[0], false)}<span className="muted">Posteringsteksten</span></label>
            {FIELDS.map((f) => (
              <label key={f.k} className="field">{f.label} {colSelect(f.k, mapping[f.k] as number | undefined, !f.required)}<span className="muted">{f.help}</span></label>
            ))}
          </div>
          <FileRows sheet={sheet} />
        </>
      )}
    </>
  );
}

/** Hele filen, som den står – alle rækker, med lodret scroll og faste kolonneoverskrifter. */
function FileRows({ sheet }: { sheet: ParsedSheet }) {
  return (
    <div className="table-wrap import-scroll" style={{ marginBottom: 12 }}>
      <table>
        <thead><tr><th className="muted">#</th>{sheet.header.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>
          {sheet.rows.map((r, i) => <tr key={i}><td className="small muted num">{i + 1}</td>{r.map((c, j) => <td key={j} className="small ellipsis" style={{ maxWidth: 220 }}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
