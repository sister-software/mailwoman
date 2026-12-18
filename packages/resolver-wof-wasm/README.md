# @mailwoman/resolver-wof-wasm

A browser-side Who's On First place resolver powered by [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm). Query hosted multi-gigabyte SQLite databases directly from the browser using multiplexed HTTP byte-range requests, or open smaller databases in memory.

## Install

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## Quick start

Open a hosted candidate database over HTTP `Range` requests with `openRangeDatabase` and query it through `WOFCandidateTableLookup`:

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

lookup.close()
```

The second argument to `openRangeDatabase` is a same-origin directory containing the staged SQLite runtime files (`range-worker.js`, `fetch-helper.js`, and `@sqlite.org/sqlite-wasm`). Call `stageSQLiteRuntimeAssets` from `@mailwoman/resolver-wof-wasm/host-assets` during your build to copy those files into place. The database host must answer `Range` requests with `206 Partial Content` and `Content-Range`.

## Load strategies

- **Byte-range reads (`openRangeDatabase`):** Multiplexes open databases through one shared Web Worker per staged runtime URL, backed by a 64 MiB LRU chunk cache in 64 KiB chunks. When cross-origin isolation (`COOP` and `COEP`) is enabled, a nested fetch helper streams range reads asynchronously over `SharedArrayBuffer`. When the last handle closes, the shared worker terminates and releases its WebAssembly heap.
- **Whole-file worker reads (`openWholeDatabase`):** Fetches a compact database (including `.gz` files) into memory inside the shared worker for single-request offline indexes.
- **Direct in-memory FTS5 (`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`):** Loads a small WOF SQLite file or `Uint8Array` directly into `@sqlite.org/sqlite-wasm` for standalone static deployments:

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## Lookups and hosted clients

| Subpath                                         | Role                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`, `openWholeDatabase`, `rangeWorkerMemory`, `isSQLiteReadFailure` |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` and `makeRangePolygonLookup`                               |
| `@mailwoman/resolver-wof-wasm/host-assets`      | `stageSQLiteRuntimeAssets` build helper for Vite and static hosts                    |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | Browser pin-selection cascade aligned with `@mailwoman/codex` postcode tiers         |
| `@mailwoman/resolver-wof-wasm/remote/*`         | Typed HTTP clients for hosted autocomplete, geometry, POI, and street routes         |

## Related

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — tree-level resolution and coherence passes
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Node.js SQLite counterpart
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license). Who's On First data is separately licensed under CC-BY 4.0.
