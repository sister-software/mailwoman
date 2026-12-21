<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-sqlite/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/resolver-wof-sqlite

A fast SQLite [Who's On First](https://whosonfirst.org/) gazetteer backend for Node.js. It resolves place queries over pre-built candidate tables (`candidate.db`), and includes FST v7 place matchers, polygon containment, reverse geocoding, and keyed address-point readers.

## Install

```sh
npm install @mailwoman/resolver-wof-sqlite
```

Requires Node.js 22 or newer for built-in `node:sqlite`.

## Quick start

```ts
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFCandidateTableLookup({
	databasePath: "/path/to/candidate.db",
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

## Geographic filters and typo recovery

`WOFCandidateTableLookup` answers administrative places, exonyms, postal-city aliases, and postcodes from a single `candidate.db` file with clustered `name_key` probes, SymSpell 1-delete (`candidate_del1`) typo recovery, and optional `near` / `bias` / `bbox` filtering.

```ts
const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

## Build `place_bbox` for reverse geocoding

Upstream Who's On First SQLite distributions omit the `place_bbox` R*Tree index required by `WOFReverseGeocoder` and `placesIntersecting`. `mailwoman gazetteer build admin` creates these indexes automatically, or you can build them programmatically:

```ts
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/admin-global-priority.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

## Additional capabilities

| Export / subpath                                           | Role                                                                       |
| ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| `WOFCandidateTableLookup`                                  | Single-probe lookup over pre-built candidate tables (`candidate.db`)       |
| `WOFReverseGeocoder`                                       | Point-in-polygon and bounding-box reverse geocoding                        |
| `WOFPolygonStore` (`./polygon-store`)                      | Cached GeoJSON polygon geometry lookups and `containsPoint`                |
| `placesIntersecting` (`./extent`)                          | Bounding-box and polygon extent intersection with coverage shares          |
| `resolvePlacePopulations` (`./population`)                 | Canonical population lookups with vintage provenance                       |
| `@mailwoman/resolver-wof-sqlite/fst`                       | FST v7 reader and serializer for offline autocomplete and decoder priors   |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | Async keyed address-point reader shared across Node, browsers, and Workers |

Each `WOFCandidateTableLookup` owns one serialized `node:sqlite` connection. For concurrent servers, create one lookup per worker or pool slot.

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
