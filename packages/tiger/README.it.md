<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/tiger

Analizza e formatta i GEOID del censimento statunitense (US Census), convalida i codici FIPS di Stati e territori, costruisci percorsi per shapefile TIGER/Line e scarica i file nazionali del dizionario geografico del censimento con tipi TypeScript completi.

## Installazione

```sh
npm install @mailwoman/tiger
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

```ts
import { FIPSStateCode, formatGeoID, parseGeoID, StateName, TIGERLevel, TIGERStateLevelZIPPath } from "@mailwoman/tiger"

const parsed = parseGeoID("482012231001050")
console.log(parsed?.state_code, parsed?.county_code, parsed?.tract_code, parsed?.block_code)
// "48" "201" "223100" "1050"

console.log(formatGeoID(parsed!)) // "482012231001050"
console.log(StateName.TX, FIPSStateCode.TX) // "Texas" "48"

const zipPath = TIGERStateLevelZIPPath(FIPSStateCode.TX, TIGERLevel.Tract, 2023)
// "/geo/tiger/TIGER2023/TRACT/tl_2023_48_tract.zip"
```

## Funzionalità

- **Parsing e formattazione dei GEOID:** `parseGeoID`, `parseFIPSBlockGeoID`, `parseFIPSTractGeoID`, `formatGeoID` e `isGeoIDComponent` gestiscono identificatori di Stato, contea, suddivisione di contea, sezione censuaria (tract), gruppo di blocchi e blocco di tabulazione a 15 cifre con tipi TypeScript branded.
- **Registri di Stati e territori statunitensi:** Esporta `FIPSStateCode`, `FIPSTerritoryCode`, `AdminLevel1Code`, `StateAbbreviation`, `TerritoryAbbreviation`, `StateName` e predicati di tipo (`isStateFIPSCode`, `isStateAbbreviation`, `isStateLevelAbbreviation`).
- **Tabelle di metadati TIGER:** Include i MAF/TIGER Feature Class Codes tipizzati (`class-code`), le Legal/Statistical Area Descriptions (`legal-statistical-area`) e i codici di stato funzionale (`functional-status`).
- **Manifest di file TIGER/Line:** Genera percorsi di archivio canonici del Census Bureau e manifest di shapefile per singolo Stato tramite `TIGERStateLevelFileName`, `TIGERStateLevelZIPPath`, `TIGERNationZIPPath`, `TIGERStateManifest` e `parseTIGERRelease`.
- **SDK di download e dizionario geografico (`@mailwoman/tiger/sdk/*`):** Scarica shapefile TIGER/Line e analizza i file nazionali del dizionario geografico del censimento statunitense (`place`, `cousubs` e `cbsa`) con concordanze GNIS e GEOID.

## Attribuzione dei dati

I file TIGER/Line Shapefiles e Gazetteer Files dello US Census Bureau sono opere del governo degli Stati Uniti e sono di pubblico dominio ai sensi di 17 U.S.C. § 105.

## Licenza

Doppia licenza ai sensi di `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
