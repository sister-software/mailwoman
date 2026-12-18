<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/filer

Resolve and cross-reference US broadband and telecommunications filers across FCC Registration Numbers (FRNs), Form 499 filer IDs, BDC provider IDs, and corporate holding families as of any date.

## Install

```sh
npm install @mailwoman/filer
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

```ts
import { familyRollup, filerLookup, toFRN, type FilerDatabase } from "@mailwoman/filer"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient<FilerDatabase>("/path/to/filer.db", { readOnly: true })

const frn = toFRN("0001753557")

if (frn) {
	const result = await filerLookup(db, { frn, asOf: "2026-01-01" })
	console.log(result.identifiers, result.cluster, result.families)

	const families = await familyRollup(db, { nodeID: result.node.node_id, asOf: "2026-01-01" })
	console.log(families)
}
```

## Capabilities

- **Cross-identifier lookup (`filerLookup`):** Queries by exact `frn`, `form499ID`, or `bdcProviderID`, returning linked same-entity identifiers, latest attributes, authoritative clusters, and derived `primary_frn`.
- **Authoritative vs. inferred separation:** Keeps official FCC Form 499 and BDC same-entity relationships strictly separate from name-matched or SEC Exhibit 21 inferred links (`inferred_links`), never conflating the two.
- **Temporal `asOf` scoping:** Evaluates half-open validity intervals (`valid_from` through `valid_to`) on every edge and membership so lookups reconstruct the exact filer graph in force on a historical date.
- **Corporate family rollups (`familyRollup`):** Inspects holding, parent, subsidiary, and management relationships independently of entity clusters while preserving every source display name and distinct member count.
- **Branded FRN utilities (`toFRN`, `isFRN`, `pickPrimaryFRN`):** Validates and zero-pads 10-digit FCC Registration Numbers and selects a primary FRN from recent Form 499 filings.
- **Database build SDK (`@mailwoman/filer/sdk/*`):** Ingests FCC Form 499 filer records, BDC provider lists, and SEC Exhibit 21 disclosures into a sealed, provenance-tracked `filer.db` SQLite crosswalk.

## Data attribution

Source records come from public US government filings published by the Federal Communications Commission (Form 499 Filer Database and Broadband Data Collection Provider List) and the US Securities and Exchange Commission (EDGAR Exhibit 21).

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
