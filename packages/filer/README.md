<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/filer/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
