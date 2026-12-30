# Finstate

Personligt financial statement (årligt – Regnskab kan også vise et halvår) – dobbelt bogholderi på din egen computer, med valgfri krypteret synkronisering via dit eget Google Drev.

```bash
npm install
npm start        # åbner http://127.0.0.1:5173
npm run build:phone  # telefon-udgaven (dist-phone)
npm run demo     # demo med fiktive data på http://127.0.0.1:5190 – rører ikke dine rigtige data
npm test         # tests af regnskabsmotoren
```

> **Automatisk bankimport (Enable Banking):** under *Importér* kan du hente transaktioner direkte fra banken i stedet for
> CSV-filer. Opret din egen gratis app hos Enable Banking (Control Panel → Applications; gratis til dine egne konti og
> personlig brug), tilføj `http://127.0.0.1:5173/api/bank/callback` som redirect URL, aktivér den ved at knytte dine konti, og
> vælg .pem-filen i Finstate. Nøglen gemmes krypteret i datamappen (`bank.json`) og sendes aldrig til browseren; Finstate
> underskriver selv forespørgslerne. Du logger ind med MitID hos banken, og adgangen gælder typisk op til 180 dage.
> Kun bogførte transaktioner hentes, og det er sikkert at hente samme periode igen – intet importeres to gange.
> Kræver Finstate på din egen computer (`npm start` / Mac-appen) – ikke demoen.

> **Lønseddel → opdeling:** Åbn *Opdel* på en lønindbetaling og vælg *Udfyld fra lønseddel (PDF)*. Lønsedlen læses
> lokalt i browseren (pdf.js) – A-skat, AM-bidrag, ATP, egen pension og andre træk bliver dele, og resten er lønnen før
> skat. Finstate tjekker, at "til udbetaling" passer med indbetalingen, og viser arbejdsgiverens pension og optjent
> ferietillæg til orientering. Testet på Danløn, Shine Salary og Dataløn (månedsløn og 14-dages fra 2024, nyeste udgave og
> den engelske fra 2025) – genskabt efter deres offentlige eksempler – og en lønseddel uden fortegn. Skattefri beløb (fx kilometerpenge) bliver en indtægt for sig. Kun PDF'er med tekst – ikke scanninger.

> **Lønsedler** (i menuen): se alle gemte lønsedler (periode, løn før skat, udbetalt – klik 📎 for at åbne), og træk nye
> ind. Finstate foreslår den indbetaling, lønsedlen hører til (omkring udbetalingsdagen og helst med præcis det udbetalte
> beløb – eller samme løn før skat, hvis lønnen allerede er opdelt), og åbner Opdel med det hele udfyldt. Opdelingen
> sammenlignes løbende med lønsedlen: slettes eller ændres en del, står der præcis hvad, og du skal bekræfte, før den gemmes.
>
> **Lønsedlen gemmes på transaktionen:** når du har brugt en lønseddel i *Opdel*, gemmes PDF'en krypteret i datamappen
> (`attachments/`) og vises som 📎 på transaktionen – klik for at åbne den igen. Den kommer også med i backuppen.
>
> **Brutto eller netto i Regnskab:** for hovedkategorier, der deler transaktion med andre indtægter/udgifter (fx løn og
> skat i en opdeling), kan du vælge *Brutto* (løn før skat, skatten for sig) eller *Netto* (skatten trukket fra lønnen).
> Resultatet og balancen er de samme – kun opstillingen ændres.

> **Demo til fremvisning:** `npm run demo` starter den samme app på sin egen port (5190) med fem års fiktive financial
> statements (2022–2026) – abonnementer, mål, kurtage, afstemning, overførsler, versioner og indsigter har alle noget at vise.
> Øverst står en lilla markering *Demo · fiktive data*. Alt ligger kun i hukommelsen i fanen: intet gemmes, serveren svarer
> ikke på et eneste `/api`-kald, og datamappen (`~/Documents/Finstate`) bliver hverken læst eller ændret. Genindlæs siden
> (eller tryk *Nulstil*) for at starte forfra. Kan køre samtidig med `npm start`.

> **Kun på din computer, intet login.** Med `npm start` kører Finstate kun på din computer (127.0.0.1), og der er intet login.
> Data gemmes **krypteret** (AES-256-GCM) i `~/Documents/Finstate/` (anden mappe: `FINSTATE_DIR=/sti npm start` – altid uden
> for projektet); nøglen ligger i `local.key` i samme mappe og kan kun læses af din bruger.
> Har en mappe et login (adgangskode + 2FA, fx fra en ældre backup), låser du den op én gang. `FINSTATE_LOGIN=on` kræver login
> hver gang. Glemmer du adgangskoden til en mappe uden `local.key`, kan data ikke gendannes.
>
> **Versioner** (knappen øverst): gem en navngiven milepæl, se hvad der er ændret siden, og gå tilbage.
>
> **Flere enheder:** forbind dit eget Google Drev under Indstillinger → Backup & data. Se [Google Drev](#google-drev--flere-enheder).
>
> **Navigation:** siden står i adresselinjen (fx `#/settings/categories`), så browserens frem/tilbage og genindlæsning
> virker overalt. "Gå til →" og "Vis →" fører direkte hen til det, der mangler, og fremhæver det tydeligt, indtil du klikker
> et andet sted.

> **Mac: Finstate som app med ikon** – uden terminal. Kør én gang i projektmappen på din Mac:
> `npm run mac:app`. Så ligger **Finstate** i `~/Applications` (træk den gerne til Dock). Dobbeltklik starter Finstate
> usynligt i baggrunden på din egen computer (127.0.0.1, intet login) og åbner den i **sit eget vindue** – en rigtig Mac-app
> (Swift + WebKit), så cmd+tab og klik i Dock viser vinduet, og **cmd+Q afslutter Finstate helt** (også serveren). Data ligger
> krypteret i `~/Documents/Finstate` – samme mappe som `npm start`. Kræver Node 22 og Xcodes kommandolinjeværktøjer
> (`xcode-select --install`); uden dem laves en enklere app, der åbner Finstate i et Chrome-, Edge- eller Brave-vindue
> (afslut den via Dock → højreklik → Afslut).
> **Lås med Touch ID:** Finstate åbnes kun, når du har godkendt med Touch ID (eller din Mac-adgangskode) – ligesom andre apps –
> og låses igen efter 15 minutter uden aktivitet (eller med *🔒 Lås* øverst). Så længe den er låst, kan hverken en anden fane
> eller et andet program hente dine data fra Finstate. Touch ID kræver Xcodes kommandolinjeværktøjer (`xcode-select --install`);
> uden dem spørger Finstate om Mac-adgangskoden. Andet antal minutter: skriv tallet i
> `~/Library/Application Support/Finstate/lock-minutes`. Slå låsen fra: lav filen `no-lock` samme sted. Slå også **FileVault**
> til, så dine data er krypteret, hvis Mac'en bliver stjålet.
> **Opdatering:** dobbeltklik på **Opdater Finstate** (ligger ved siden af Finstate) – den henter den nyeste version
> (`git pull`), installerer nye pakker, hvis der er nogen, bygger og genstarter Finstate. Uden terminal; en besked viser,
> hvad der er nyt. Har du ændret i projektet selv, opdaterer den ikke (så intet går tabt). I terminalen: `npm run mac:update`.

> **Mål** (under *Dagligt budget*): skriv dine opsparingsmål ind – rejse, ferie, buffer, bil … – med beløb (eller poster),
> dato, hvad du allerede har sparet, og hvad du kan spare pr. måned. Finstate viser, hvad det kræver pr. måned, hvornår du når
> det med din plan, og om det er realistisk i forhold til det, du i snit har tilbage hver måned i dine bankdata. Kun
> planlægning – der flyttes ingen penge, og regnskabet påvirkes ikke.

> **Dagligt budget – abonnementer & regninger** (i menuen under *Dagligt budget*): adskilt fra financial statementet og
> uden periode. Finstate finder selv dine faste træk (samme modtager med fast rytme – måned, kvartal, halvår eller år – og
> nogenlunde samme beløb) og viser dem i en kalender med ✓ for betalte, næste store regning og de næste 12 måneder.
> Har den taget fejl, så ret abonnementet eller skjul det; mangler der et, så tilføj det. Kun dine rettelser gemmes.

## Google Drev – flere enheder

Nuværende data, alle versioner og bilag (fx lønsedler) ligger i mappen `Finstate` i dit eget Drev. Hver computer har en fuld lokal kopi og virker også uden internet.

**Klient-id (én gang, ca. 5 min.)** – Finstate har ingen fælles server, så du giver selv adgang. Tryk *Forbind Google Drev*, så viser Finstate hvert trin
med link og de knapper, du skal trykke på. Kort fortalt:

1. [Opret et projekt](https://console.cloud.google.com/projectcreate) med navnet "Finstate".
2. [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) → *Enable*.
3. [Google Auth Platform](https://console.cloud.google.com/auth/overview) → *Get started* → navn og e-mail → *External* → *Create*.
4. [Audience](https://console.cloud.google.com/auth/audience) → *Publish app*. Ellers udløber adgangen efter 7 dage.
5. [Clients](https://console.cloud.google.com/auth/clients) → *Create client* → **TVs and Limited Input devices**. Gem Client ID og Client secret i din
   adgangskodeapp – hemmeligheden vises kun én gang.

**Første enhed:** Indstillinger → Backup & data → *Forbind Google Drev*. Godkend med den viste kode, og vælg en adgangskode til Drev.
**Næste enhed:** samme sted, med samme klient-id, Google-konto og adgangskode til Drev. Så hentes alt.

- Ændringer sendes efter få sekunder. Åbne enheder henter nyt hvert 30. sekund, og når vinduet får fokus.
- Er data ændret to steder på én gang, vælger du udgave. Den fravalgte gemmes under Versioner; de to udgaver flettes ikke.
- Alt krypteres, før det sendes, med en nøgle, der er låst med din adgangskode til Drev (`key.json` i mappen). Google kender ikke adgangskoden – men den, der får
  adgang til din Google-konto, kan forsøge at gætte den, så vælg en lang en. Glemmer du den, kan du ikke forbinde flere enheder; data på dine computere påvirkes ikke.
- Finstate har kun adgang til filer, den selv har lavet (`drive.file`). Adgangen gemmes krypteret i `drive.json` i datamappen.
- Bankforbindelsen (`bank.json`) sendes ikke – den sættes op på hver enhed.

### På telefonen

Hele Finstate på telefonen – også når computeren er slukket. Telefonen synkroniserer direkte med dit Drev og låser data op hos sig selv. På en bred skærm vises den
almindelige udgave med sidemenu, så linket kan også åbnes i browseren på en anden computer.

Bankforbindelsen, nye aktiekurser og kommunesatser hentes stadig på computeren (tjenesterne tillader det ikke fra en webside) – resultatet kommer med over.

1. Indstillinger → Backup & data → **Brug på telefonen**, og scan QR-koden med telefonens kamera.
2. Læg siden på hjemmeskærmen, og skriv din adgangskode til Drev.

- QR-koden indeholder adgangen til Finstates mappe i Drev, låst med din adgangskode til Drev. Del den ikke.
- En krypteret kopi af data ligger på telefonen, så appen også virker uden net; ændringer sendes, når der er net igen. Er der rettet begge steder, vælger du, og den fravalgte udgave gemmes som en version. Vælger du *Husk på denne telefon*, gemmes nøglen, så browseren kan bruge den, men ikke vise den.
- **Mistet telefon:** fjern Finstates adgang på din Google-konto (Sikkerhed → tredjepartsapps), og forbind computeren igen.
- Selve siden (kun kode, ingen data) bygges med `npm run build:phone` og udgives på GitHub Pages af `.github/workflows/telefon.yml`. Det sker først, når Pages er slået til:
  Settings → Pages → Source: *GitHub Actions*, og branchen skal være tilladt under Settings → Environments → *github-pages*.

## Privatliv
- Ingen analytics og ingen fremmed server. Kun hvis du selv forbinder Google Drev, sender Finstates lokale server de krypterede filer dertil. En Content-Security-Policy i `index.html` forhindrer siden i at
  sende data andre steder hen (kun dev-serverens egen websocket er tilladt).
- Data ligger krypteret i datamappen – intet gemmes i browseren (kun telefon-udgaven har en krypteret kopi dér). Serveren svarer kun Finstate selv (127.0.0.1 eller navne i `FINSTATE_ALLOWED_HOSTS`; Host/Origin tjekkes), kræver login til alt andet end selve login'et, spærrer efter gentagne forkerte forsøg og nægter en datamappe inde i projektet. Ukrypterede eksporter indeholder bankdata – `.gitignore` udelukker `*.csv` og backups.
- Demodata og eksempelkategorier er opdigtede. En lokal pre-commit-hook (`scripts/pre-commit`) kan blokere egne
  private ord fra en ikke-versioneret `.private-terms`-fil.

## Arbejdsgang
Start altid med en periode (H1, H2, helår eller egne datoer) øverst i menuen. Kategoritræet er fælles for alle perioder.

1. **Importér** CSV fra hver konto (overlap er ufarligt – dubletter genkendes på hash). Importerede filer kan ses og fjernes igen.
   Et depot har sit eget navn, og værdipapirerne står under det på balancen. Et aktiv, du allerede har, lægges i et depot under *Detaljer* → *Ligger i depotet*.
   En **depot-eksport fra Nordnet** må gerne rumme flere depoter: filen deles op efter depotnummeret, og hvert depot får sine egne likvide midler (kontoen med transaktionerne) og sin egen beholdning. Køb og salg bogføres som flytninger mellem de to, udbytte som indtægt. Se depoterne under **Værdipapirer**.
2. **Kategorisér** – gennemgang eller grupperet, med faste filtre (tekst/noter, beløb, dato, konto, kategori, type) og sortering; "Lignende" giver samme kategori til flere på én gang, "Opdel" deler et beløb, og "⇄ Par" parrer to transaktioner (fx et udlæg og indbetalingen) – går de ikke op, vælger man, hvor resten hører hjemme.
3. **Overførsler** – interne overførsler parres på tværs af konti. Under **Afstemning** ses det, du har valgt at afstemme i perioden: poster (fx en person) og parrede transaktioner – og om det går op.
4. **Aktiver & passiver** – alle poster i ét samlet billede. Hver post har en valgfri egen type og enten
   *følger overførsler* eller *tastes selv*. Poster og kommentarer kopieres fra forrige periode.
5. **Regnskab** – resultat & balance med sammenligning; klik på et beløb for at se, hvad det består af; CSV-eksport.
6. **Slideshow** – genereret ud fra tallene med redigerbare kommentarer; præsentér eller gem som PDF.

## Design
Alt bliver til posteringer (`src/domain/ledger.ts`). Balancekonti: poster (`acc:<id>`) og `transit` (Penge undervejs).
Egenkapitalkonti: kategorier + `opening`. Hver hændelse er i balance, så **Δ egenkapital = resultat** gælder per konstruktion – og:

- en intern overførsel uden modpost i perioden står automatisk som *Penge undervejs*, og nulstilles når modposten lander;
- en post står som aktiv ved positiv saldo og som passiv ved negativ;
- poster der tastes selv: *uforklaret ændring = ny værdi − gammel værdi − overførsler* bogføres som afkast/renter (kan specificeres);
- kategorier er indtægt, udgift eller *begge veje* (fx renter): positivt beløb er indtægt, negativt udgift.
- kategoritræet kan have underkategorier i vilkårlig dybde; en kategoris beløb er summen af hele dens undertræ.

Klassifikation (`src/domain/classify.ts`), i prioriteret rækkefølge:
dit valg → regel → konto-alias → beløbsmatch mellem egne konti → bankmapping → bankens nøgleord.
Regler er en avanceret funktion, der er slået fra, til man slår den til under Indstillinger → Regler. Alle indbyggede
forslag kan ses og slås fra samme sted. Forslag fra banken skal godkendes i Kategorisér. Beløb er heltal i øre.

| Mappe | Indhold |
|---|---|
| `src/domain` | Ren TypeScript uden React: parsing, klassifikation, bogføring, kontroller, tekstforslag, backup |
| `src/store` | Zustand-store med localStorage-persist + handlinger |
| `src/ui` | React-visninger og SVG-diagrammer |
