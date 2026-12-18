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
