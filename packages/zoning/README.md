<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/zoning/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/zoning

Query Ireland's adopted local authority zoning plans at any coordinate. This package provides an H3-indexed SQLite reader and local build pipeline for `zoning-ireland.db`, returning each authority's verbatim statutory zone code, national Generalised Zoning Type crosswalk, plan metadata, and validity window.

## Install

```sh
npm install @mailwoman/zoning
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## Capabilities

- **Presence-only readings (`designated` vs. `unknown`):** Returns `designated` when one or more adopted plan polygons contain the point, or `unknown` otherwise. A missing polygon never asserts that land is unzoned. Only an explicit unzoned polygon sets `unzoned: true`.
- **Verbatim local codes plus per-polygon crosswalks:** Preserves each local authority's statutory `localCode` alongside the national `IE-GZT` generic code (`crosswalk`), because one local code can map to multiple generic types across polygons.
- **Full plan metadata and overlaps:** Returns every overlapping polygon when a Local Area Plan overlays a Development Plan, together with `plan.level` (`DP`, `LAP`, `SDZ`), `validFrom`, `validTo`, and `currentPlan`.
- **Coverage across Ireland:** Represents 30 of the Republic of Ireland's 31 local authorities from the national MyPlan.ie export (Donegal County Council isn't included in the published export).

## Build the database

Build and verify `zoning-ireland.db` locally with the [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI:

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## Data licensing and attribution

This npm package ships code only. Built `zoning-ireland.db` databases are **local-build-only** (`tier: build-local`, `license: NOASSERTION`) and are not redistributed because published MyPlan.ie and `data.gov.ie` notices reference third-party copyright (`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`).

The Department of Housing, Local Government and Heritage states that Generalised Zoning Types data are not legal definitions of statutory local authority zoning. Always verify binding zoning extents directly with the relevant local authority.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
