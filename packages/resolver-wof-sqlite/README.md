<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/resolver-wof-sqlite

A fast SQLite [Who's On First](https://whosonfirst.org/) gazetteer backend for Node.js. It resolves place queries with FTS5, R*Tree bounding boxes, and candidate tables, and includes FST v7 place matchers, polygon containment, reverse geocoding, and keyed address-point readers.

## Install

```sh
npm install @mailwoman/resolver-wof-sqlite
```

Requires Node.js 22 or newer for built-in `node:sqlite`.

## Quick start

```ts
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFSQLitePlaceLookup({
	databasePath: "/path/to/whosonfirst-data-admin-us-latest.db",
	buildFTS: true,
})

const candidates = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
})

for (const place of candidates) {
	console.log(place.id, place.name, place.lat, place.lon, place.score)
}
```

## Multi-database routing and geographic filters

Pass an array of database paths to attach administrative and postal databases on one connection. Queries route automatically by placetype based on derived schema names (`admin_*`, `postalcode_*`), or you can assign explicit `schemaName` and `placetypes` entries.

```ts
using lookup = new WOFSQLitePlaceLookup({
	databasePath: ["/data/whosonfirst-data-admin-us-latest.db", "/data/whosonfirst-data-postalcode-us-latest.db"],
})

const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

Filter results with `near` for distance boosting and optional radius cutoffs, or pass `bbox` for R*Tree bounding-box intersection. Bare query tokens match phrases, and a trailing `*` runs an FTS5 prefix search (such as `"902*"`).

## Build the FTS5 index

Upstream Who's On First SQLite distributions omit an FTS5 index. Build `place_search` and `place_bbox` once with `mailwoman gazetteer build fts <path>` or programmatically:

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup` checks on construction that any database carrying an `spr` table also has a `place_search` table and a routable schema name, failing early instead of returning silent empty results.

## Additional capabilities

| Export / subpath                                           | Role                                                                       |
| ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| `WOFCandidateTableLookup`                                  | Single-probe lookup over pre-built candidate tables                        |
| `WOFReverseGeocoder`                                       | Point-in-polygon and bounding-box reverse geocoding                        |
| `WOFPolygonStore` (`./polygon-store`)                      | Cached GeoJSON polygon geometry lookups and `containsPoint`                |
| `placesIntersecting` (`./extent`)                          | Bounding-box and polygon extent intersection with coverage shares          |
| `resolvePlacePopulations` (`./population`)                 | Canonical population lookups with vintage provenance                       |
| `@mailwoman/resolver-wof-sqlite/fst`                       | FST v7 reader and serializer for offline autocomplete and decoder priors   |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | Async keyed address-point reader shared across Node, browsers, and Workers |

Each `WOFSQLitePlaceLookup` owns one serialized `node:sqlite` connection. For concurrent servers, create one lookup per worker or pool slot.

## Data attribution

Who's On First data is licensed under [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/). Applications that display resolved Who's On First results must include attribution such as:

> Place data from [Who's On First](https://whosonfirst.org/) © Mapzen and contributors, CC-BY 4.0.

## Related

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — tree-level ranking and coherence engine
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — browser WebAssembly counterpart
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — typed Kysely SQLite client
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license). Who's On First data is separately licensed under CC-BY 4.0.
