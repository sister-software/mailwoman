<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/gazetteer/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/gazetteer

Read Who's On First (WOF) records, compare placetype specificity, walk multi-branch administrative hierarchies, and build the geographic layers that power Mailwoman's geocoder.

For runtime SQLite place queries, see [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite). For address span resolution, see [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver).

## Install

```sh
npm install @mailwoman/gazetteer
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

### Compare placetypes

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

Higher specificity ranks denote finer geographic units. Both comparison helpers return `null` when either placetype is unranked.

### Read a local WOF record

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec` and the core record types (`WOFFeature`, `WOFProperties`, `ParsedWOFPlacetype`) are exported from the package root as well as `@mailwoman/gazetteer/whosonfirst/placetypes/admin`.

### Walk multi-branch hierarchies

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## Build gazetteer databases

The build pipelines under `@mailwoman/gazetteer/tools/*` are exposed through the [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI:

| Command                               | Purpose                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| `mailwoman gazetteer inspect sync`    | Clone or refresh Who's On First data repositories under the configured root.         |
| `mailwoman gazetteer build admin`     | Ingest WOF, Overture, and GeoNames administrative data, enrich, index, and verify.   |
| `mailwoman gazetteer build candidate` | Build the candidate database from administrative and supplementary layers.           |
| `mailwoman gazetteer build fts`       | Build SQLite full-text search indexes.                                               |
| `mailwoman gazetteer build fst`       | Build compact FST v7 finite-state name indexes (full and slim decoder-only formats). |
| `mailwoman gazetteer verify`          | Verify a built gazetteer database against manifest and structural checks.            |

Set `MAILWOMAN_DATA_ROOT` to choose where built databases live.

## Data attribution

This package ships code only. Built gazetteer databases combine upstream open datasets including Who's On First, GeoNames, and Overture Maps, each with its own license and attribution requirements recorded in every database's `layer_manifest`.

## Related packages

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) resolves parsed address spans against gazetteer candidates.
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) queries SQLite place databases in Node.js.
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) provides the browser SQLite backend.
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) supplies country reference data and address conventions.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
