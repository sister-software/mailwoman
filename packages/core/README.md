<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/core/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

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
