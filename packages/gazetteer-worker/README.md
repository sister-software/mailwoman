# @mailwoman/gazetteer-worker

This private workspace holds the Cloudflare Worker that answers gazetteer place lookups for the hosted geocoder. It
runs apart from the engine Worker that holds the classifier, because the whole pipeline in one isolate exceeds
the 128 MB Worker memory limit. #2839 records the measurements.

The Worker's default export is a `WorkerEntrypoint`. A caller binds it as a service and calls its methods over RPC
without passing through HTTP rate limiting:

- `findAddressPoint(query)` answers one exact address-point lookup across permissive layers in `PUBLIC_BUCKET`
  (`mailwoman/addresses/<cc>/<version>/...`) and OpenStreetMap rooftop layers in `OSM_PLACES_BUCKET`
  (`osm-planet/${OSM_RELEASE}/address/<cc>/...`) via the shared `@mailwoman/resolver-wof-sqlite/address/keys/` reader
  (`lib/address-points.ts`), honoring `#3515` `sourceOrder` (`registers-first`, `osm-first`, `osm-first-strict`) and
  corroboration. Under `registers-first`, permissive hits incur zero `OSM_PLACES_BUCKET` reads, and countries lacking a
  permissive layer fall through to `OSM_PLACES_BUCKET`.
- `findPlace(query)` answers one query with the candidates of the browser resolver's `WOFCandidateTableLookup`,
  the lookup Earth's local mode runs. The query and the candidates have the shape `MailwomanLookupLike` declares in
  `@mailwoman/resolver-wof-wasm/browser-cascade`, so a caller passes the binding to `runCascade` as its lookup.
- `findLandmarks(name, source)` answers one bare place name from the Wikidata or OpenStreetMap landmark layer, best
  first, with at most 100 rows.
- `findPlaceGeometry(sprID)` returns the simplified Who's On First boundary polygon from `wof-polygons.db`, or `null`
  when absent. Synthetic postcode IDs (`isSyntheticPostcodeID`) short-circuit to `null` without probing R2.
- `autocomplete(query, limit)` returns prefix suggestions from `candidate.db` without downloading FST binaries.
- `findStreets(query)` and `findCrossings(query)` query permissive Great Britain `OS Open Roads` alongside global
  OpenStreetMap `streets.db` per `sourceOrder` (`registers-first`, `osm-first`, `osm-first-strict`) with `#3515`
  corroboration metadata. When a query omits `sourceOrder`, the optional `MAILWOMAN_SOURCE_ORDER` Worker variable sets
  the default ahead of `registers-first` (unrecognized non-empty values return HTTP 500 or throw on RPC).
- `findPOIs(query)` queries OpenStreetMap POIs from `poi-osm.db` by name with optional `near`/`radius`, `place`, or
  `country` scoping (skipping polygon lookup for synthetic postcode `place` IDs).
- `readStats()` reports the R2 read and prepared-statement cache counters of the open candidate database, or `null`
  before the first query.

Its `fetch` handler answers public read routes at `places.mailwoman.post` (`/v1/landmarks`, `/v1/streets`,
`/v1/crossings`, `/v1/pois`, `/v1/place/:id/geometry`, `/v1/autocomplete`, `/v1/place-summary`, `/v1/highlights`)
with per-IP rate limiting (`env.LIMITER`, 120 req/60 s), version-keyed `caches.default` edge caching,
`Access-Control-Allow-Origin: *` on every response, and ODbL attribution (`X-Data-Attribution`, `Link`) plus
`X-OSM-Release` headers whenever OpenStreetMap data contributed to the response. `wrangler.toml` enables Smart Placement
near the EU R2 buckets and disables the `workers.dev` route. The `places` target is registered in
`lib/release-kit/deploy/targets.ts`. See
[`docs/engineering/reference/hosted-and-browser-runtime.mdx`](../../docs/engineering/reference/hosted-and-browser-runtime.mdx).

## Where the layers live

`candidate.db`, `wof-polygons.db`, Wikidata `landmarks.db`, permissive country address-point layers, and permissive
Great Britain `OS Open Roads` `streets.db` stay in the `mailwoman-public` bucket. OpenStreetMap artifacts
(`places-osm.db`, `poi-osm.db`, global `streets.db`, and per-country keyed address-point layers under
`osm-planet/${OSM_RELEASE}/address/<cc>/`) are keyed by `OSM_RELEASE` and stay in the `mailwoman-tiles` bucket at keys
outside the prefixes the tile Worker serves, so this Worker's bounded, rate-limited lookups are the one way to read
them.

## How it reads the databases

SQLite runs as the JSPI build of `@journeyapps/wa-sqlite`, with a read-only VFS whose page reads are R2 range reads of
64 KiB chunks. `candidate.db` keeps up to 256 chunks (16 MiB), and each secondary database opens lazily with a 64-chunk
(4 MiB) LRU cache. Each open database keeps a 64-entry prepared-statement LRU cache (`STATEMENT_CACHE_LIMIT = 64`),
resetting and clearing bindings after every query and finalizing evicted statements.

## Run the tests

The tests run in workerd through `@cloudflare/vitest-plugin`, against local R2 buckets holding small fixture databases
that `vitest.config.ts` builds. The root Vitest sweep excludes this workspace.

```sh
yarn workspace @mailwoman/gazetteer-worker test
```
