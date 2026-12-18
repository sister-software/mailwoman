<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
