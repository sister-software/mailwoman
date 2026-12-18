<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/bdc

Query FCC Broadband Data Collection (BDC) availability filings by census block or H3 cell, inspect provider speed tiers, and pair filing records with physical telecom infrastructure evidence.

## Install

```sh
npm install @mailwoman/bdc
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## Capabilities

- **Block filing summary (`filingLandscape`, `geoidCellResolver`):** Summarizes distinct provider block counts by technology code and download speed bucket (`under-25`, `25-100`, `100-1000`, `gigabit`) while keeping surveyed blocks distinct from unsurveyed areas.
- **Broadband claim evidence (`plausibilityCheck`, `nearestInfrastructure`):** Combines BDC filing summaries with k-nearest telecom infrastructure POIs (`telecom_exchange`, `telecom_cabinet`, `data_center`, `tower_comms`) and returns an abstention when survey data is unavailable.
- **Dossier integration (`bdcLayerReadings`, `bdcTechnologyLayer`):** Converts block-level cable and fiber filings into dated layer readings for [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier).
- **Typed FCC technologies:** Exports `BroadbandTechnologyCode`, `BroadbandTechnologyCategory`, and category lookup helpers covering DSL, cable, fiber, fixed wireless, and satellite codes.
- **Database builder SDK (`@mailwoman/bdc/sdk/*`):** Fetches, parses, and ingests FCC availability CSVs into a sealed `bdc.db` SQLite layer indexed on 15-digit census block GEOIDs and H3 cells.

## CostQuest Fabric boundary

The FCC BDC Fabric (which maps Broadband Serviceable Location `location_id` values to rooftop points and parcels) is licensed by CostQuest Associates. This package never ingests, ships, or derives data from the Fabric. Every stored `location_id` remains an opaque join key that licensed Fabric users may join against their own copy, while all built-in spatial indexing operates at census-block and H3 granularity.

## Data attribution

Public FCC Broadband Data Collection availability filings are works of the United States Government (Federal Communications Commission).

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
