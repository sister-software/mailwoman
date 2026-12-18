# @mailwoman/tiger

Parse and format US Census GEOIDs, validate state and territory FIPS codes, build TIGER/Line shapefile paths, and fetch Census national gazetteer files with full TypeScript types.

## Install

```sh
npm install @mailwoman/tiger
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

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

## Capabilities

- **GEOID parsing and formatting:** `parseGeoID`, `parseFIPSBlockGeoID`, `parseFIPSTractGeoID`, `formatGeoID`, and `isGeoIDComponent` handle state, county, county subdivision, tract, block group, and 15-digit tabulation block identifiers with branded TypeScript types.
- **US state and territory registries:** Exports `FIPSStateCode`, `FIPSTerritoryCode`, `AdminLevel1Code`, `StateAbbreviation`, `TerritoryAbbreviation`, `StateName`, and type predicates (`isStateFIPSCode`, `isStateAbbreviation`, `isStateLevelAbbreviation`).
- **TIGER metadata tables:** Includes typed MAF/TIGER Feature Class Codes (`class-code`), Legal/Statistical Area Descriptions (`legal-statistical-area`), and functional status codes (`functional-status`).
- **TIGER/Line file manifests:** Generates canonical Census Bureau archive paths and per-state shapefile manifests via `TIGERStateLevelFileName`, `TIGERStateLevelZIPPath`, `TIGERNationZIPPath`, `TIGERStateManifest`, and `parseTIGERRelease`.
- **Download and gazetteer SDK (`@mailwoman/tiger/sdk/*`):** Fetches TIGER/Line shapefiles and parses US Census national gazetteer files (`place`, `cousubs`, and `cbsa`) with GNIS and GEOID concordances.

## Data attribution

US Census Bureau TIGER/Line Shapefiles and Gazetteer Files are works of the United States Government and are in the public domain under 17 U.S.C. § 105.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
