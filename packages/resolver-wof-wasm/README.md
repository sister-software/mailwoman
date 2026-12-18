<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver-wof-wasm/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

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
