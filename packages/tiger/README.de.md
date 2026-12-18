<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
