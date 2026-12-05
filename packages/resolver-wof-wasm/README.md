# @mailwoman/resolver-wof-wasm

Browser-side WOF resolver backed by [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm). Drop-in `PlaceLookup` implementation for the browser-side mailwoman demo (Phase B of the demo plan — see [sister-software/mailwoman#98](https://github.com/sister-software/mailwoman/issues/98)).

Pair with [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite)'s `mailwoman-wof-build-slim` CLI to produce a ~35 MB slim distribution suitable for static-asset deployment, then load it from a URL at runtime.

## Status

**v0.1.0 — scaffold + minimal `findPlace`.** Supports text + placetype + country + limit. Full ranking surface (parentId descendant filter, proximity boost, bbox hard filter, population weighting) lands in v0.2.0 once the shared query builder is extracted from `@mailwoman/resolver-wof-sqlite`.

## Quick start

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

// Load the slim DB. Either fetch from a URL or pass raw Uint8Array bytes.
const { db } = await loadSlimWOFDatabase({
	source: "/static/wof-hot.db", // or a Uint8Array from bundler import
	wasmURL,
})

using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

for (const m of matches) {
	console.log(m.id, m.name, m.lat, m.lon, "score:", m.score)
}
```

## Load strategies

`loadSlimWOFDatabase` fetches the whole DB and opens it in memory via `sqlite3_deserialize`. For the ~35 MB default slim build that's a one-RTT transfer + a one-shot in-memory open — typically sub-second on broadband, and after that every query is in-process WASM.

A database too large to hold in memory is read by HTTP range requests. `openRangeDatabase` from `@mailwoman/resolver-wof-wasm/httpvfs/database` starts a worker that runs `@sqlite.org/sqlite-wasm` over a read-only VFS, and each read fetches one 64 KiB chunk of the remote file.

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)
```

The second argument is a same-origin directory that holds the worker script and the sqlite-wasm runtime. `stageSQLiteRuntimeAssets` from `@mailwoman/resolver-wof-wasm/host-assets` copies those files into it at build time. The server must answer `Range` requests with `206` and a `Content-Range` header.

The lookups in `httpvfs/` take the returned `RangeDatabase`: `WOFCandidateTableLookup` for place names, `AddressKeyPointLookup` (from `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup`) and `HTTPVFSInterpolator` for street addresses, and `searchPOICategory` for points of interest.

## Bundle the package

This package ships compiled TypeScript only. The `@sqlite.org/sqlite-wasm` runtime (`.wasm` + worker JS) is a peer asset your bundler needs to serve. For Vite:

```ts
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"
```

For webpack: use `asset/resource` rules on the `.wasm` extension and pass the resolved URL via the `wasmURL` option.

## Which pin the browser shows

`browser-cascade.ts` ranks the resolved places and shows the top one. Most of that table is the demo's own judgment and deliberately **not** `PLACETYPE_SPECIFICITY` — `neighbourhood` sits below `locality` here because that's the pin a viewer wants, where the shared scale ranks it above because it covers less ground.

One rung isn't the demo's to decide: where a **postcode** sits against the locality. That has a single answer, it comes from `@mailwoman/codex`, and both routes to it are read here exactly as the Node ladder reads them — an exact hit on a unit-grade code (`isUnitGradePostcodeHit`), or an address system whose area-grade codes are finer than its localities (`areaPostcodeLeadsLocality`).

Otherwise an area-grade postcode ranks **below the whole locality tier**, `{locality, borough, localadmin}`, not below the `locality` placetype by itself. A rank between them placed the postcode where the CLI returns the town on 20.2% of a US panel, and the town was closer on 65.6% of those rows. For example, `344 East Sheldon Rd, Sheldon, VT 05450` read 10.73 km from its ZIP centroid and 1.49 km from Sheldon. New England civil towns are `localadmin` in Who's On First, so the tier has three members and not one.

If you change this table, change it against the Node ladder. The two sides agreed on constants for a whole release once while the formula underneath them diverged.

## Why not extend `WOFSQLitePlaceLookup`?

`WOFSQLitePlaceLookup` is hard-bound to `node:sqlite` (the Node 22+ built-in). A subclass across the Node/WASM line would drag Node-only types into a browser package. We chose composition over inheritance: both classes implement the same `PlaceLookup` interface and (v0.2.0+) call the same shared query builder, but stay independently importable.

## License

AGPL-3.0-only (mirrors the rest of the mailwoman tree).
