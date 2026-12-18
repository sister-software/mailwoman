<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/tiger

Parsen und Formatieren von US-Census-GEOIDs, Validieren von FIPS-Codes für Bundesstaaten und Territorien, Erzeugen von TIGER/Line-Shapefile-Pfaden und Abrufen nationaler Census-Gazetteer-Dateien mit vollständigen TypeScript-Typen.

## Installation

```sh
npm install @mailwoman/tiger
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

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

## Funktionen

- **GEOID-Parsing und -Formatierung:** `parseGeoID`, `parseFIPSBlockGeoID`, `parseFIPSTractGeoID`, `formatGeoID` und `isGeoIDComponent` verarbeiten Kennungen für Bundesstaaten, Countys, County-Untergliederungen, Zensusbezirke (Tracts), Blockgruppen und 15-stellige Zensusblöcke mit gebrandeten TypeScript-Typen.
- **Verzeichnisse für US-Bundesstaaten und -Territorien:** Exportiert `FIPSStateCode`, `FIPSTerritoryCode`, `AdminLevel1Code`, `StateAbbreviation`, `TerritoryAbbreviation`, `StateName` sowie Typ-Prädikate (`isStateFIPSCode`, `isStateAbbreviation`, `isStateLevelAbbreviation`).
- **TIGER-Metadatentabellen:** Enthält typisierte MAF/TIGER Feature Class Codes (`class-code`), Legal/Statistical Area Descriptions (`legal-statistical-area`) und Funktionsstatus-Codes (`functional-status`).
- **TIGER/Line-Dateimanifeste:** Erzeugt kanonische Archivpfade des Census Bureau und bundesstaatsbezogene Shapefile-Manifeste über `TIGERStateLevelFileName`, `TIGERStateLevelZIPPath`, `TIGERNationZIPPath`, `TIGERStateManifest` und `parseTIGERRelease`.
- **Download- und Gazetteer-SDK (`@mailwoman/tiger/sdk/*`):** Lädt TIGER/Line-Shapefiles herunter und parst nationale US-Census-Gazetteer-Dateien (`place`, `cousubs` und `cbsa`) mit GNIS- und GEOID-Konkordanzen.

## Quellenangabe

TIGER/Line Shapefiles und Gazetteer Files des US Census Bureau sind Werke der Regierung der Vereinigten Staaten und gemäß 17 U.S.C. § 105 gemeinfrei.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Quelltext-Weitergabepflichten auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
