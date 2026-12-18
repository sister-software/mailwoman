# @mailwoman/core

The runtime backbone for the [Mailwoman](https://mailwoman.post) address parser. It provides the staged pipeline coordinator, BIO-to-tree decoder, serializers, tokenization primitives, and data-root path resolution.

Most applications install the top-level [`mailwoman`](https://www.npmjs.com/package/mailwoman) package directly. Use `@mailwoman/core` when you assemble custom parsing pipelines or build tooling around decoded `AddressTree` values.

## Install

```sh
npm install @mailwoman/core
```

## Quick start

Decode labeled BIO tokens into a structured `AddressTree` and serialize it to JSON:

```ts
import { buildAddressTree, decodeAsJSON } from "@mailwoman/core/decoder"

const tree = buildAddressTree("1600 Amphitheatre Pkwy, Mountain View, CA 94043", [
	{ piece: "1600", label: "B-house_number", start: 0, end: 4, confidence: 0.99 },
	{ piece: "Amphitheatre", label: "B-street", start: 5, end: 17, confidence: 0.98 },
	{ piece: "Pkwy", label: "I-street", start: 18, end: 22, confidence: 0.97 },
	{ piece: "Mountain", label: "B-locality", start: 24, end: 32, confidence: 0.99 },
	{ piece: "View", label: "I-locality", start: 33, end: 37, confidence: 0.99 },
	{ piece: "CA", label: "B-region", start: 39, end: 41, confidence: 0.99 },
	{ piece: "94043", label: "B-postcode", start: 42, end: 47, confidence: 0.99 },
])

console.log(decodeAsJSON(tree))
```

Compose your own runtime stages with `runPipeline`:

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## Subpath exports

| Subpath                        | Purpose                                                                                                     |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`, stage runners, `RequestContext`, fault tracking, and pipeline types                          |
| `@mailwoman/core/decoder`      | `buildAddressTree`, `decodeAsJSON`, `decodeAsTuples`, `decodeAsXML`, `createCalibrator`, and `validateTree` |
| `@mailwoman/core/tokenization` | `Span`, `Graph`, `TextFragment`, and span normalization helpers                                             |
| `@mailwoman/core/resolver`     | `ResolverBackend`, `ResolveOpts`, `ResolvedPlace`, and place-ID codecs                                      |
| `@mailwoman/core/data-root`    | Environment-aware path builders for data, cache, and temporary roots                                        |
| `@mailwoman/core/layers`       | Spatial layer manifest schemas and provenance helpers                                                       |
| `@mailwoman/core/types`        | `Classification`, `ClassificationsMatchMap`, and shared mapping types                                       |

## Data roots

`@mailwoman/core/data-root` separates data into four roots so builds, caches, and snapshots stay isolated:

| Kind            | Environment variable   | Role                                                   |
| --------------- | ---------------------- | ------------------------------------------------------ |
| Temporary       | `MAILWOMAN_TEMP_ROOT`  | Ephemeral build staging files                          |
| Current source  | `MAILWOMAN_CACHE_ROOT` | Re-fetchable upstream sources and download caches      |
| Snapshot source | `MAILWOMAN_DATA_ROOT`  | Dated, read-only upstream snapshots under `snapshots/` |
| Built artifact  | `MAILWOMAN_DATA_ROOT`  | Reproducible gazetteer, address, and corpus artifacts  |

## Related

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — the full CLI and high-level parser API
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — deterministic input normalization
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — neural classifier runtime for Node, browsers, and Workers
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
