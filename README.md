# Finstate

Personligt financial statement (årligt – Regnskab kan også vise et halvår) – dobbelt bogholderi, 100 % lokalt i browseren.

```bash
npm install
npm start        # åbner http://127.0.0.1:5173
npm run demo     # demo med fiktive data på http://127.0.0.1:5190 – rører ikke dine rigtige data
npm test         # tests af regnskabsmotoren
```

> **Automatisk bankimport (Enable Banking):** under *Importér* kan du hente transaktioner direkte fra banken i stedet for
> CSV-filer. Opret din egen gratis app hos Enable Banking (Control Panel → Applications; gratis til dine egne konti og
> personlig brug), tilføj `http://127.0.0.1:5173/api/bank/callback` som redirect URL, aktivér den ved at knytte dine konti, og
> vælg .pem-filen i Finstate. Nøglen gemmes krypteret i datamappen (`bank.json`) og sendes aldrig til browseren; Finstate
> underskriver selv forespørgslerne. Du logger ind med MitID hos banken, og adgangen gælder typisk op til 180 dage.
> Kun bogførte transaktioner hentes, og det er sikkert at hente samme periode igen – intet importeres to gange.
> Kræver Finstate på din egen computer (`npm start` / Mac-appen) – ikke demoen eller data i browseren.

> **Demo til fremvisning:** `npm run demo` starter den samme app på sin egen port (5190) med fem års fiktive financial
> statements (2022–2026) – abonnementer, mål, kurtage, afstemning, overførsler, versioner og indsigter har alle noget at vise.
> Øverst står en lilla markering *Demo · fiktive data*. Alt ligger kun i hukommelsen i fanen: intet gemmes, serveren svarer
> ikke på et eneste `/api`-kald, og datamappen (`~/Documents/Finstate`) bliver hverken læst eller ændret. Genindlæs siden
> (eller tryk *Nulstil*) for at starte forfra. Kan køre samtidig med `npm start`.

> **Lokalt: intet login. På netværket: login med 2FA.** Med `npm start` kører Finstate kun på din computer (127.0.0.1), og der er
> intet login. Data gemmes stadig **krypteret** (AES-256-GCM) i `~/Documents/Finstate/` (anden mappe: `FINSTATE_DIR=/sti npm start`
> – altid uden for projektet); nøglen ligger i `local.key` i samme mappe og kan kun læses af din bruger.
> Kører Finstate på netværket (`npm run serve`, fx på en Raspberry Pi), kræves adgangskode + 2FA-app (Google Authenticator,
> 1Password …); login holder i 4 uger pr. enhed. Når login sættes op, låser det samme nøgle op, og `local.key` slettes – så data
> kun kan læses med adgangskode + 2FA. Åbner du en mappe med login lokalt (fx en backup fra Pi'en), låser du den op én gang.
> `FINSTATE_LOGIN=on|off` overstyrer standarden. Glemmer du adgangskoden til en mappe uden `local.key`, kan data ikke gendannes.
>
> **Versioner** (knappen øverst): gem en navngiven milepæl, se hvad der er ændret siden, og gå tilbage.
>
> **Navigation:** siden står i adresselinjen (fx `#/settings/categories`), så browserens frem/tilbage og genindlæsning
> virker overalt. "Gå til →" og "Vis →" fører direkte hen til det, der mangler, og fremhæver det tydeligt, indtil du klikker
> et andet sted.
>
> **Raspberry Pi:** `npm run build && npm run serve` kører Finstate som selvstændig server. Se
> [deploy/RASPBERRY-PI.md](deploy/RASPBERRY-PI.md) for sikker opsætning **kun på hjemmenetværket** (HTTPS, firewall, afviser alt udefra),
> systemd og backup til din computer (`scripts/backup-from-pi.sh`).
> Med `FINSTATE_DATA=client` (standard i `deploy/finstate.service`) viser Pi'en kun appen, og **dine data bliver på den computer,
> du åbner siden fra** – i en mappe, du vælger (fx `Dokumenter/Finstate`, krypteret), eller i browseren. Intet data sendes til Pi'en.

> **Mac: Finstate som app med ikon** – uden terminal. Kør én gang i projektmappen på din Mac:
> `npm run mac:app`. Så ligger **Finstate** i `~/Applications` (træk den gerne til Dock). Dobbeltklik starter Finstate
> usynligt i baggrunden på din egen computer (127.0.0.1, intet login) og åbner den i sit eget vindue i Chrome, Edge eller
> Brave (ellers i din standardbrowser). Data ligger krypteret i `~/Documents/Finstate` – samme mappe som `npm start`.
> Afslut via Dock (højreklik → Afslut). Kræver Node 22 på Mac'en.
> **Opdatering:** dobbeltklik på **Opdater Finstate** (ligger ved siden af Finstate) – den henter den nyeste version
> (`git pull`), installerer nye pakker, hvis der er nogen, bygger og genstarter Finstate. Uden terminal; en besked viser,
> hvad der er nyt. Har du ændret i projektet selv, opdaterer den ikke (så intet går tabt). I terminalen: `npm run mac:update`.
> Har du også Finstate åbent fra Raspberry Pi'en med samme mappe, så luk det ene, før du bruger det andet.

> **Mål** (under *Dagligt budget*): skriv dine opsparingsmål ind – rejse, ferie, buffer, bil … – med beløb (eller poster),
> dato, hvad du allerede har sparet, og hvad du kan spare pr. måned. Finstate viser, hvad det kræver pr. måned, hvornår du når
> det med din plan, og om det er realistisk i forhold til det, du i snit har tilbage hver måned i dine bankdata. Kun
> planlægning – der flyttes ingen penge, og regnskabet påvirkes ikke.

> **Dagligt budget – abonnementer & regninger** (i menuen under *Dagligt budget*): adskilt fra financial statementet og
> uden periode. Finstate finder selv dine faste træk (samme modtager med fast rytme – måned, kvartal, halvår eller år – og
> nogenlunde samme beløb) og viser dem i en kalender med ✓ for betalte, næste store regning og de næste 12 måneder.
> Har den taget fejl, så ret abonnementet eller skjul det; mangler der et, så tilføj det. Kun dine rettelser gemmes.

## Privatliv
- Ingen server, intet login, ingen analytics. En Content-Security-Policy i `index.html` forhindrer siden i at
  sende data nogen steder hen (kun dev-serverens egen websocket er tilladt).
- Data ligger krypteret i datamappen – intet gemmes i browseren. Serveren svarer kun Finstate selv (127.0.0.1 eller navne i `FINSTATE_ALLOWED_HOSTS`; Host/Origin tjekkes), kræver login til alt andet end selve login'et, spærrer efter gentagne forkerte forsøg og nægter en datamappe inde i projektet. Ukrypterede eksporter indeholder bankdata – `.gitignore` udelukker `*.csv` og backups.
- Demodata og eksempelkategorier er opdigtede. En lokal pre-commit-hook (`scripts/pre-commit`) kan blokere egne
  private ord fra en ikke-versioneret `.private-terms`-fil.

## Arbejdsgang
Start altid med en periode (H1, H2, helår eller egne datoer) øverst i menuen. Kategoritræet er fælles for alle perioder.

1. **Importér** CSV fra hver konto (overlap er ufarligt – dubletter genkendes på hash). Importerede filer kan ses og fjernes igen.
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
