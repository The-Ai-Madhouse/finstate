/**
 * Lønsedler til tests – genskabt efter de offentlige eksempler fra lønsystemerne (fiktive personer og tal):
 *  · Dataløn: "Sådan læser du din lønseddel" (dataloen.dk, månedslønnet, februar 2024)
 *  · Shine Salary: eksemplet på salary.dk ("Hvad er en lønseddel?", februar 2020)
 *  · Fagforening (Det Faglige Hus): fiktiv lønseddel uden fortegn på trækkene
 * Hver række: [x, tekst] pr. kolonne – så testen kan lave en rigtig PDF med kolonnerne samme sted som originalen.
 */
export type Row = [number, string][];

export const DATALON: Row[] = [
  [[420, 'VISMA | DataLøn']],
  [[60, 'Ella Lønsum'], [380, 'DataLøn']],
  [[60, 'Løn Allé 24']],
  [[60, '1799 København V'], [380, 'CVR-nr. XXXXXXXX']],
  [[60, 'Medarbejder nr.'], [140, 'XXXX']],
  [[60, 'CPR. nr.'], [140, 'XXXXXX-XXXX']],
  [[60, 'Lønkonto'], [140, 'XXXX XXXXXXXXXX'], [420, 'Lønseddel']],
  [[60, 'LØNPERIODE'], [230, 'UDBETALINGSDATO'], [430, 'TIL UDBETALING']],
  [[60, 'Februar 2024'], [230, '19.02.2024'], [430, '30.239,36 kr.']],
  [[60, '01.02.2024 - 29.02.2024']],
  [[80, 'Beskrivelse'], [300, 'Grundlag'], [390, 'Sats'], [470, 'Total']],
  [[60, '0001'], [80, 'Arbejdstimer'], [300, '160,33']],
  [[60, '0002'], [80, 'Ferieberettiget løn'], [470, '50.000,00']],
  [[60, '002X'], [80, 'Store bededagstillæg med pension'], [470, '247,50']],
  [[80, 'Pension, medarbejderprocent'], [300, '50.247,50'], [390, '4,5%'], [470, '-2.261,14']],
  [[80, 'ATP-bidrag af løn'], [470, '-99,00']],
  [[60, '007L'], [80, 'Beskatning af sundhedsforsikring'], [470, '83,76']],
  [[80, 'AM-bidrag'], [300, '47.971,12'], [390, '8%'], [470, '-3.838,00']],
  [[80, 'A-skat'], [300, '36.340,00'], [390, '38%'], [470, '-13.810,00']],
  [[95, 'A-Indkomst'], [300, '44.133,12']],
  [[95, 'Skattefradrag (Hovedkort)'], [300, '7.784,00']],
  [[80, 'Sundhedsforsikring udligning'], [470, '-83,76']],
  [[80, 'Til udbetaling'], [470, '30.239,36']],
  [[80, 'Pension overføres til (50000109)'], [470, '6.783,42']],
  [[95, 'Virksomhedsprocent (9,00%)'], [300, '4.522,28']],
  [[95, 'Medarbejderbidrag'], [300, '2.261,14']],
  [[80, 'Ferietillæg, opsparet'], [300, '50.331,26'], [390, '1%'], [470, '503,32']],
  [[80, 'Store bededagstillæg, opsparet'], [300, '55.000,84'], [390, '0,45%'], [470, '247,50']],
  [[60, 'FERIEDAGE'], [160, 'Optjent'], [210, 'Afholdt'], [250, 'Rest'], [290, 'SALDI'], [470, 'År til dato']],
  [[60, 'Lovpligtige, indeværende år'], [160, '12,48'], [210, '0,00'], [250, '12,48'], [290, 'Arbejdstimer'], [470, '320,66']],
  [[60, 'FERIEPENGE'], [160, 'I perioden'], [230, 'I ferieåret'], [290, 'AM-bidrag, samlet'], [470, '11.064,00']],
  [[60, 'Feriepengegrundlag'], [160, '50.331,26'], [230, '315.180,39'], [290, 'ATP, medarbejderbidrag'], [470, '198,00']],
  [[60, 'Feriepengeopsparing'], [160, '6.291,41'], [230, '39.397,56'], [290, 'A-skat, samlet'], [470, '42.428,00']],
  [[60, 'Ferietillæg'], [160, '3.151,81'], [210, '0,00'], [250, '3.151,81'], [290, 'Pension, virksomhedsbidrag'], [470, '9.044,73']],
  [[260, 'Bilag nr. 69'], [470, 'Side 1 af 1']],
];

export const SHINE_SALARY: Row[] = [
  [[40, 'Salary.dk ApS'], [480, 'Salary']],
  [[40, 'Dampfærgevej 8 2.']],
  [[40, '2100 København Ø']],
  [[40, 'CVR : 37628409']],
  [[40, 'Anna Larsen']],
  [[40, 'CPR : XXXXXXXXXX']],
  [[40, 'Løn for perioden 01-02-2020 - 29-02-2020']],
  [[40, 'Beskrivelse'], [340, 'Sats'], [420, 'Enheder'], [500, 'Beløb']],
  [[40, 'Grundløn'], [500, '25.000,00']],
  [[40, 'Værdi af fri telefon'], [260, '241,67']],
  [[40, 'Medarbejderbetalt pension (Velliv)'], [340, '5,00 %'], [420, '25.000,00'], [500, '-1.250,00']],
  [[40, 'ATP medarbejderbidrag'], [340, '33,33 %'], [420, '284,00'], [500, '-94,65']],
  [[40, 'AM bidrag'], [340, '8,00 %'], [420, '23.897,02'], [500, '-1.911,00']],
  [[40, 'Beregning af A-skat']],
  [[40, 'A-indkomst'], [260, '21.986,02']],
  [[40, 'Personligt fradrag'], [260, '-5.500,00']],
  [[40, 'A-skat'], [340, '40,00 %'], [420, '16.486,02'], [500, '-6.594,00']],
  [[40, 'Egenbetaling Frokostordning'], [340, '1,00'], [420, '400,00'], [500, '-400,00']],
  [[40, 'Pension for 01/02 - 29/02']],
  [[40, 'ATP medarbejderbidrag'], [260, '94,65']],
  [[40, 'ATP arbejdsgiverbidrag'], [260, '189,35']],
  [[40, 'ATP i alt'], [260, '284,00']],
  [[40, 'Arbejdsgiverbetalt pension (Velliv)'], [260, '2.500,00']],
  [[40, 'Medarbejderbetalt pension (Velliv)'], [260, '1.250,00']],
  [[40, 'Pension i alt'], [260, '3.750,00']],
  [[40, 'Udbetalt 3546 898776765'], [260, 'Dispositionsdato 28-02-2020'], [500, '14.750,35']],
  [[40, 'Løn i år'], [200, 'Pension i år'], [380, 'Diverse Saldi']],
  [[40, 'Bruttoløn :'], [150, '25.000,00'], [200, 'ATP i alt :'], [320, '284,00'], [380, 'Timer i perioden :'], [500, '160,33']],
  [[40, 'AM-indkomst :'], [150, '23.897,02'], [200, 'Egen pension :'], [320, '1.250,00']],
  [[40, 'AM-bidrag :'], [150, '1.911,00'], [200, 'Firma pension :'], [320, '2.500,00']],
  [[40, 'A-skat :'], [150, '6.594,00'], [200, 'Overgangsåret Feriefond :'], [320, '3.155,21']],
  [[40, 'Udbetalt via Salary :'], [150, '14.750,35']],
  [[40, 'Ferie og fridage 01-02-2020 - 29-02-2020']],
];

export const FAGFORENING: Row[] = [
  [[375, 'Lønseddel']],
  [[78, 'Hans Hansen'], [375, 'Cpr.'], [467, '123456-7890']],
  [[78, 'Paradisæblevej 111'], [375, 'Disp.'], [475, '28/02-2016']],
  [[78, '6831 Åby'], [375, 'Fra'], [475, '01/02-2016']],
  [[375, 'Til'], [475, '28/02-2016']],
  [[81, 'Tekst'], [338, 'Antal'], [387, 'Sats'], [499, 'Beløb']],
  [[66, '1'], [81, 'Månedsløn'], [331, '160,33'], [483, '20.000,00']],
  [[66, '2'], [81, 'Fri telefon'], [495, '225,00']],
  [[66, '3'], [81, 'Bruttoindkomst'], [483, '20.225,00']],
  [[66, '4'], [81, 'ATP, Lønmodtager'], [500, '99,00']],
  [[66, '5'], [81, 'Firmapension medarbejder'], [318, '20.000,00'], [379, '4,00%'], [495, '800,00']],
  [[66, '6'], [81, 'AM-bidragspligtig indkomst'], [483, '19.326,00']],
  [[66, '7'], [81, 'AM-bidrag'], [318, '19.320,00'], [392, '8%'], [488, '1.546,00']],
  [[66, '10'], [81, 'Indeholdt A-skat'], [318, '13.780,00'], [387, '39%'], [488, '5.374,00']],
  [[66, '11'], [81, 'Værdi af fri telefon'], [495, '225,00']],
  [[66, '12'], [81, 'Madordning og personaleforening'], [495, '350,00']],
  [[81, 'Nettoløn overført til konto 1234 1234567890'], [483, '11.831,00']],
  [[81, 'Firmapension, arbejdsgiver'], [318, '20.000,00'], [379, '8,00%'], [488, '1.600,00']],
  [[81, 'Optjent ferietillæg 2016'], [250, '200,00'], [300, '400,00']],
  [[81, 'AM-bidrag'], [250, '1.546,00'], [300, '3.092,00']],
  [[81, 'A-skat'], [250, '5.374,00'], [300, '10.748,00']],
];

/** En lille, rigtig PDF (Helvetica, WinAnsi) med rækkerne – som en lønseddel fra et lønsystem. */
export function toPdf(rows: Row[]): Uint8Array {
  const esc = (s: string) => [...s].map((ch) => {
    const c = ch.charCodeAt(0);
    if (ch === '(' || ch === ')' || ch === '\\') return `\\${ch}`;
    return c > 126 ? `\\${c.toString(8).padStart(3, '0')}` : ch;
  }).join('');
  const ops = rows.flatMap((row, i) => row.map(([x, s]) => `BT /F1 9 Tf ${x} ${800 - i * 14} Td (${esc(s)}) Tj ET`)).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

/** Danløn: "Forstå din lønseddel fra A til Z" (danlon.dk, fastlønnet funktionær, oktober 2025) – trækkene i en "Trukket"-kolonne uden minus. */
export const DANLON: Row[] = [
  [[300, 'Restaurant Danlon ApS']],
  [[40, 'Lønsedlen er altid ved hånden med Danlon appen'], [300, 'Engholm Parkvej 8']],
  [[40, 'Hent den i Google Play eller App Store'], [300, '3450 Allerød']],
  [[300, 'CVR:'], [420, 'XXXXXXXX']],
  [[40, 'Kirsten Kristensen'], [310, 'CPR-nummer:'], [430, 'XXXXXXXXXX']],
  [[40, 'Fordvænget 54'], [310, 'Lønperiode:'], [430, '01.10.2025 - 31.10.2025']],
  [[310, 'Medarbejdernummer:'], [430, '10201']],
  [[40, '2800 Kongens Lyngby'], [310, 'Dispositionsdag:'], [430, '31.10.2025']],
  [[310, 'Konto:'], [430, 'NemKonto']],
  [[310, 'Afregningsnummer:'], [430, '3']],
  [[42, 'Tekst'], [330, 'Grundlag'], [400, 'Sats'], [460, 'Udbetalt'], [530, 'Trukket']],
  [[42, 'Grundløn'], [340, '160,33'], [455, '29.500,00']],
  [[42, 'ATP af løn'], [340, '160,33'], [540, '99,00']],
  [[42, 'Pension, 3 (Danica)'], [330, '29.632,75'], [410, '4%'], [530, '1.185,31']],
  [[42, 'AM-indkomst'], [330, '28.215,69']],
  [[42, 'AM-bidrag'], [330, '28.215,69'], [410, '8%'], [530, '2.257,00']],
  [[42, 'A-skat (Fradrag: 6.125,00)'], [330, '19.833,69'], [410, '38%'], [530, '7.537,00']],
  [[42, 'Kilometerpenge (under 20.000 km)'], [340, '684,00'], [400, '3,81'], [460, '2.606,04']],
  [[42, 'Til udbetaling'], [455, '21.027,73']],
  [[42, 'Den samlede faste løn er: 32.497,70']],
  [[42, 'Ferieregnskab'], [180, 'Perioden'], [230, 'Ferieår til dato'], [310, 'Ferieregnskab'], [540, 'Saldo']],
  [[42, 'Afholdte feriedage'], [200, '0,00'], [310, 'Feriedage til afholdelse til og med 31.12.2025'], [540, '2,08']],
  [[42, 'Optjente feriedage 2025'], [200, '2,08'], [260, '4,16']],
  [[42, 'Optjent ferietillæg 2025'], [190, '296,33'], [250, '592,66'], [310, 'Ferietillæg til gode for 2025'], [530, '592,66']],
  [[42, 'Ferieberettigende løn 2025'], [180, '29.632,75'], [245, '59.265,50']],
  [[42, 'Saldo'], [180, 'Perioden'], [250, 'År til dato']],
  [[42, 'AM-indkomst'], [180, '28.215,69'], [245, '85.076,15']],
  [[42, 'Samlet A-skat'], [190, '7.537,00'], [245, '22.761,00']],
  [[42, 'Samlet AM-bidrag'], [190, '2.257,00'], [250, '6.806,00']],
  [[42, 'ATP'], [200, '99,00'], [260, '297,00']],
  [[42, 'Pension, eget bidrag'], [190, '1.185,31'], [250, '3.555,93']],
  [[42, 'Pension, firmabidrag'], [190, '2.370,62'], [250, '7.111,86']],
  [[42, 'Skattefri rejse/befordring'], [190, '2.606,04'], [250, '3.364,23']],
  [[42, 'Timer'], [200, '160,33'], [260, '480,99']],
  [[42, 'Danlon - www.danlon.dk'], [220, 'Udskrevet: 23.11.2026 (Leveret til e-Boks)'], [520, 'Side 1']],
];

/** Dataløn, 14-dages lønnet (dataloen.dk "14dageslonnede.pdf", januar 2024): timeløn, personaletræk, fri telefon, feriepenge til FerieKonto. */
export const DATALON_14: Row[] = [
  // (Logoet er et billede, og arbejdsgiveren hedder noget andet end DataLøn.)
  [[60, 'Lars Lønsen'], [380, 'Bageriet ApS']],
  [[60, 'Lønkonto'], [140, 'XXXX XXXXXXXXXX'], [420, 'Lønseddel']],
  [[60, 'LØNPERIODE'], [230, 'UDBETALINGSDATO'], [430, 'TIL UDBETALING']],
  [[60, 'Uge 03-04 2024'], [230, '31.01.2024'], [430, '2.768,68 kr.']],
  [[60, '15.01.2024 - 28.01.2024']],
  [[80, 'Beskrivelse'], [300, 'Grundlag'], [390, 'Sats'], [470, 'Total']],
  [[60, '0001'], [80, 'Arbejdstimer'], [300, '32,00']],
  [[60, '1213'], [80, 'Normaltimer 1 x sats'], [300, '32,00'], [390, '170,00'], [470, '5.440,00']],
  [[80, 'Arbejdsmarkedspension, medarbejderprocent'], [300, '6.853,03'], [390, '4%'], [470, '-274,12']],
  [[80, 'ATP-bidrag af løn'], [470, '-52,20']],
  [[60, '0042'], [80, 'Fri telefon m.m.'], [470, '123,08']],
  [[80, 'AM-bidrag'], [300, '5.236,76'], [390, '8%'], [470, '-419,00']],
  [[80, 'A-skat'], [300, '4.810,00'], [390, '39%'], [470, '-1.876,00']],
  [[95, 'A-Indkomst'], [300, '4.817,76']],
  [[95, 'Skattefradrag (Bikort)'], [300, '0,00']],
  [[60, '0008'], [80, 'Personale'], [470, '-50,00']],
  [[80, 'Fri telefon m.m. udligning'], [470, '-123,08']],
  [[80, 'Til udbetaling'], [470, '2.768,68']],
  [[80, 'Pension overføres til (01865900)'], [470, '822,36']],
  [[95, 'Virksomhedsprocent (8,00%)'], [300, '548,24']],
  [[95, 'Medarbejderbidrag'], [300, '274,12']],
  [[80, 'Feriepenge overføres til Feriekonto'], [470, '393,39']],
  [[80, 'Søgnehelligdag, opsparet'], [300, '5.563,08'], [390, '12,9%'], [470, '717,64']],
  [[60, 'FERIEPENGE'], [160, 'I perioden'], [230, 'I ferieåret'], [290, 'SALDI'], [470, 'År til dato']],
  [[60, 'Feriepengeopsparing'], [160, '695,39'], [230, '8.237,87'], [290, 'AM-bidrag, samlet'], [470, '1.657,00']],
  [[60, 'A-skat'], [160, '246,00'], [230, '2.932,00'], [290, 'A-skat, samlet'], [470, '7.424,00']],
  [[260, 'Bilag nr. 7'], [470, 'Side 1 af 1']],
];

/** Dataløn, nyeste udgave (dataloen.dk "Sådan læser du din lønseddel", november 2025): "Fradrag efter skat" som træk. */
export const DATALON_2025: Row[] = [
  // (Logoet "DataLøn by VISMA" er et billede – ingen tekst.)
  [[60, 'Medarbejder nr.'], [140, '0001']],
  [[60, 'Lønkonto'], [420, 'Lønseddel']],
  [[60, 'LØNPERIODE'], [230, 'UDBETALINGSDATO'], [430, 'TIL UDBETALING']],
  [[60, 'Uge 43-44 2025'], [230, '11.11.2025'], [430, '9.740,09 kr.']],
  [[60, '20.10.2025 - 02.11.2025']],
  [[80, 'Beskrivelse'], [300, 'Grundlag'], [390, 'Sats'], [470, 'Total']],
  [[60, '0001'], [80, 'Arbejdstimer'], [300, '74,00']],
  [[60, '1213'], [80, 'Normaltimer 1 x sats'], [300, '74,00'], [390, '200,00'], [470, '14.800,00']],
  [[80, 'Arbejdsmarkedspension, medarbejderprocent'], [300, '18.585,26'], [390, '2%'], [470, '-371,71']],
  [[80, 'ATP-bidrag af løn'], [470, '-52,20']],
  [[60, '007L'], [80, 'Beskatning af sundhedsforsikring'], [470, '44,17']],
  [[80, 'AM-bidrag'], [300, '14.420,26'], [390, '8%'], [470, '-1.154,00']],
  [[80, 'A-skat'], [300, '8.180,00'], [390, '42%'], [470, '-3.436,00']],
  [[95, 'A-Indkomst'], [300, '13.266,26']],
  [[95, 'Skattefradrag (Hovedkort)'], [300, '5.083,00']],
  [[60, '0008'], [80, 'Fradrag efter skat 1'], [470, '-46,00']],
  [[80, 'Beskatning af sundhedsforsikring udligning'], [470, '-44,17']],
  [[80, 'Til udbetaling'], [470, '9.740,09']],
  [[80, 'Pension overføres til (01865846)'], [470, '2.416,09']],
  [[95, 'Virksomhedsprocent (11,00%)'], [300, '2.044,38']],
  [[95, 'Medarbejderbidrag'], [300, '371,71']],
  [[80, 'Feriepenge overføres til Feriekonto'], [470, '993,52']],
  [[80, 'Fritvalg, opsparet'], [300, '14.844,17'], [390, '13%'], [470, '1.929,74']],
  [[290, 'SALDI'], [470, 'År til dato']],
  [[290, 'ATP, medarbejderbidrag'], [470, '1.148,40']],
  [[290, 'A-skat, samlet'], [470, '79.641,00']],
  [[260, 'Bilag nr. 331'], [470, 'Side 1 af 1']],
];

/** Dataløn på engelsk (dataloen.dk "How to read your payslip", november 2025). */
export const DATALON_EN: Row[] = [
  // (Logoet "DataLøn by VISMA" er et billede – ingen tekst.)
  [[60, 'Employee No.'], [140, '0001']],
  [[60, 'Account'], [420, 'Payslip']],
  [[60, 'SALARY PERIOD'], [230, 'PAYOUT DATE'], [430, 'TO BE PAID']],
  [[60, 'Uge 45-46 2025'], [230, '25.11.2025'], [430, '9.740,09 kr.']],
  [[60, '03.11.2025 - 16.11.2025']],
  [[80, 'Description'], [300, 'Basis'], [390, 'Rate'], [470, 'Total']],
  [[60, '0001'], [80, 'Working hours'], [300, '74,00']],
  [[60, '1213'], [80, 'Regular hours x rate 1'], [300, '74,00'], [390, '200,00'], [470, '14.800,00']],
  [[80, 'Labour market pension, employee percentage'], [300, '18.585,26'], [390, '2%'], [470, '-371,71']],
  [[80, 'ATP contribution'], [470, '-52,20']],
  [[60, '007L'], [80, 'Health incsurance'], [470, '44,17']],
  [[80, 'Labour market contribution'], [300, '14.420,26'], [390, '8%'], [470, '-1.154,00']],
  [[80, 'A-tax'], [300, '8.180,00'], [390, '42%'], [470, '-3.436,00']],
  [[95, 'A-income'], [300, '13.266,26']],
  [[95, 'Tax deduction'], [300, '5.083,00']],
  [[60, '0008'], [80, 'Net salary deduction 1'], [470, '-46,00']],
  [[80, 'Health incsurance adjustment'], [470, '-44,17']],
  [[80, 'Net pay'], [470, '9.740,09']],
  [[80, 'Pension transferred to (01865846)'], [470, '2.416,09']],
  [[95, 'Company percentage'], [300, '2.044,38']],
  [[95, 'Employee contribution'], [300, '371,71']],
  [[80, 'Vacation allowance transferred to Feriekonto'], [470, '993,52']],
  [[80, 'Free choice, earned'], [300, '14.844,17'], [390, '13%'], [470, '1.929,74']],
  [[290, 'BALANCES'], [470, 'Year to date']],
  [[290, 'Labour market contribution , total'], [470, '27.692,00']],
  [[290, 'ATP, employee contribution'], [470, '1.200,60']],
  [[290, 'A-tax, total'], [470, '83.791,00']],
  [[260, 'Document number 1'], [470, 'Page 1 of 1']],
];

/**
 * Shine Salary med "Lønsaldi" nederst (kolonnerne Periode og Samlet) – og uden en "Udbetalt"-linje i selve tabellen.
 * Bygget efter brugerens beskrivelse af en nyere Shine Salary-lønseddel (samme tal som eksemplet ovenfor).
 */
export const SHINE_SALARY_SALDI: Row[] = [
  [[40, 'Shine Salary'], [440, 'Lønseddel']],
  [[40, 'Løn for perioden 01-02-2020 - 29-02-2020']],
  [[40, 'Beskrivelse'], [340, 'Sats'], [420, 'Enheder'], [500, 'Beløb']],
  [[40, 'Grundløn'], [500, '25.000,00']],
  [[40, 'Medarbejderbetalt pension (Velliv)'], [340, '5,00 %'], [420, '25.000,00'], [500, '-1.250,00']],
  [[40, 'ATP medarbejderbidrag'], [340, '33,33 %'], [420, '284,00'], [500, '-94,65']],
  [[40, 'AM bidrag'], [340, '8,00 %'], [420, '23.897,02'], [500, '-1.911,00']],
  [[40, 'A-skat'], [340, '40,00 %'], [420, '16.486,02'], [500, '-6.594,00']],
  [[40, 'Egenbetaling Frokostordning'], [340, '1,00'], [420, '400,00'], [500, '-400,00']],
  [[40, 'Dispositionsdato 28-02-2020']],
  [[40, 'Lønsaldi'], [300, 'Periode'], [400, 'Samlet'], [460, 'Pension'], [520, 'Periode'], [560, 'Samlet']],
  [[40, 'Bruttoløn'], [290, '25.000,00'], [390, '50.000,00'], [460, 'Egen'], [510, '1.250,00'], [550, '2.500,00']],
  [[40, 'AM-bidrag'], [295, '1.911,00'], [395, '3.822,00'], [460, 'Firma'], [510, '2.500,00'], [550, '5.000,00']],
  [[40, 'A-skat'], [295, '6.594,00'], [390, '13.188,00']],
  [[40, 'Udbetalt'], [290, '14.750,35'], [390, '29.500,70']],
];

/** Studiejob på frikort: ingen A-skat (0,00) – kun AM-bidrag trækkes. */
export const FRIKORT: Row[] = [
  [[40, 'Shine Salary'], [440, 'Lønseddel']],
  [[40, 'Løn for perioden 01-03-2026 - 31-03-2026']],
  [[40, 'Beskrivelse'], [340, 'Sats'], [420, 'Enheder'], [500, 'Beløb']],
  [[40, 'Timeløn'], [340, '150,00'], [420, '20,00'], [500, '3.000,00']],
  [[40, 'AM bidrag'], [340, '8,00 %'], [420, '3.000,00'], [500, '-240,00']],
  [[40, 'A-skat (frikort)'], [340, '0,00 %'], [420, '2.760,00'], [500, '0,00']],
  [[40, 'Udbetalt 3546 898776765'], [260, 'Dispositionsdato 31-03-2026'], [500, '2.760,00']],
];
