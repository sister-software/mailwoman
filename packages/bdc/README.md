<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/bdc/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
