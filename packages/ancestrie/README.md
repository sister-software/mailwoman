# @mailwoman/ancestrie

Seal a ranked token autocomplete trie and its entire parent-child hierarchy into one compact binary file. One prefix walk returns ranked continuations, aliases, payloads, and full containment lineage in Node or the browser, with zero runtime dependencies and no server.

## Install

```sh
npm install @mailwoman/ancestrie
```

## Quick start

Build and seal a binary artifact anywhere — the builder has no Node imports:

```ts
import { Ancestrie, AncestrieBuilder, autocomplete } from "@mailwoman/ancestrie"

const normalizeToken = (t: string) => t.toLowerCase()
const builder = new AncestrieBuilder({ normalizeToken })

builder.add({ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.99 })
builder.add({ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.95 })
builder.add({ tokens: ["new", "york"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })
builder.add({ tokens: ["nyc"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })

const bytes = builder.seal({ metadata: { builtAt: new Date().toISOString() } })
const trie = Ancestrie.from(bytes)

const { suggestions } = autocomplete(trie, ["new", "yor"], { dedupe: true, normalizeToken })
// suggestions[0]: { id: 11, rank: 0.9, chain: [10, 100], payload: { kind: "city" }, … }
```

## Hierarchy queries

At seal time, `AncestrieBuilder` assigns pre-order and post-order interval labels over each entry's primary parent (`parentIDs[0]`), while preserving the full `parentIDs` list verbatim. Containment checks run in O(1) and descendant scans read a contiguous range:

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## Highlights

- **Browser and edge ready** — load directly from `fetch(...).then((r) => r.arrayBuffer())` via `DataView`.
- **Domain-agnostic** — bring your own tokens, IDs, JSON payloads, and `normalizeToken` function.
- **Deterministic builds** — `seal()` produces byte-identical `ANCT` binaries regardless of insertion order.
- **Balanced expansion** — `autocomplete()` handles complete tokens and a partial last token in one pass, capping per-branch expansion so dense subtrees never crowd out higher-ranked siblings.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
