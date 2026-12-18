<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/resolver/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/resolver

Resolve parsed `AddressTree` spans to real places, coordinates, and administrative ancestry. `@mailwoman/resolver` owns candidate ranking, geographic coherence checks, and specificity ordering while staying independent of any specific database or transport.

## Install

```sh
npm install @mailwoman/resolver
```

## Quick start

Pair `createWOFResolver` with any `ResolverBackend`, such as [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) in Node or [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) in the browser:

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFSQLitePlaceLookup({ databasePath: "/path/to/admin.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree` returns a new `AddressTree` where matched nodes include `lat`, `lon`, a source-prefixed `placeID` (such as `wof:85940195`), and resolver metadata. Unmatched spans stay untouched.

## Backend-agnostic design

`createWOFResolver` accepts any object that satisfies `ResolverBackend` from `@mailwoman/core/resolver`. Use `RemoteResolver` from `@mailwoman/resolver` to delegate tree resolution over HTTP when a local gazetteer is unavailable.

Two invariants hold across every backend:

- **Missing coordinates stay absent.** Unlocated gazetteer records (`0, 0`) never stamp `lat` or `lon`, so `node.lat != null` always indicates a real position.
- **Unresolved spans stay unresolved.** The resolver never invents a centroid or discards a parsed span that fails lookup.

## Coherence and ranking

Independent per-span resolution produces geographic mismatches across homonyms. The resolver runs tree-wide passes to keep answers coherent:

| Subpath                                          | Role                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | Top-down `createWOFResolver` tree walk                                          |
| `@mailwoman/resolver/admin/winner`               | `adminLadderForNodes` and `resolvedSpecificity` for selecting the winning place |
| `@mailwoman/resolver/admin/containment`          | Partition candidates by administrative containment                              |
| `@mailwoman/resolver/postcode/country-coherence` | Verify postcode shape agreement with the inferred country                       |
| `@mailwoman/resolver/postcode/shape-coherence`   | Exclude implausible postcode spans against country syntax                       |
| `@mailwoman/resolver/span-rescore`               | Use resolved neighbors as evidence for ambiguous spans                          |
| `@mailwoman/resolver/street/evidence`            | Rank localities using street-level matches                                      |
| `@mailwoman/resolver/plausibility`               | Detect resolved coordinates outside the expected country                        |
| `@mailwoman/resolver/remote-resolver`            | `RemoteResolver` HTTP client                                                    |

Postcode specificity adapts to each country's postal system: unit-grade postcodes (such as GB unit postcodes, Dutch PC6, and Canadian urban LDUs) and fine German postcodes rank ahead of localities, while coarser area postcodes rank below them.

## Related

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — SQLite Who's On First backend for Node.js
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — browser Who's On First backend over WebAssembly and HTTP ranges
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `AddressTree` and `ResolverBackend` types
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
