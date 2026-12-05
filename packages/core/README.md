# @mailwoman/core

**The foundation of the Mailwoman address parser** — types, tokenization,
classification primitives, solver, decoder, and the staged pipeline coordinator.
It ships about 9 MB of provenance-tracked reference dictionaries (libpostal, Who's On First,
and chromium-i18n) consumed by the resolver and classifiers.

```ts
import { createRuntimePipeline, AddressParser, ComponentTag, Classification, Span } from "@mailwoman/core"

const pipeline = createRuntimePipeline({ locale: "en-US" })
const result = pipeline.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
```

## What's inside

| Module                | Purpose                                                                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **`types/`**          | Core type system: `ComponentTag`, `Span`, `Classification`, `ClassificationMap`, `LocaleTag`                                              |
| **`tokenization/`**   | Tokenizer primitives, whitespace/punctuation rules, token classification                                                                  |
| **`classification/`** | `Classification` data structure, `ClassificationMap`, span overlap resolution                                                             |
| **`decoder/`**        | Span proposal → tree projection, BIO decoding, reconcile/merge strategies, confidence calibration                                         |
| **`pipeline/`**       | `createRuntimePipeline` — the staged pipeline coordinator that wires normalize → query-shape → `locale-hint` → ... → classifier → decoder |
| **`solver/`**         | Rule-based solver (the v0 rules engine), `Solution`, `Solver`                                                                             |
| **`parser/`**         | `AddressParser` — high-level parse entry point (consumed by `mailwoman` CLI)                                                              |
| **`resources/`**      | ~9 MB of shipped reference data: libpostal dictionaries, WOF place data, chromium-i18n address formats                                    |

## Key exports

```ts
// Types
export type { ComponentTag, Span, Classification, ClassificationMap, LocaleTag }

// Pipeline
export { createRuntimePipeline, type RuntimePipeline, type PipelineOpts }

// Classification
export { Classification, ClassificationMap }
export { treeToClassification, classificationToTree }

// Decoder
export { decodeBioSpans, viterbiDecode, reconcileSpans }
export { createCalibrator, type Calibrator } // isotonic confidence calibration

// Solver (v0 rules)
export { Solver, Solution }

// Tokenization
export { tokenize, Token, TokenClass }

// Resources
export { loadDictionary, getAvailableLanguages }
```

## Pipeline architecture

Mailwoman's runtime pipeline is a staged coordinator that chains pure-function
stages with typed handoffs:

```
normalize → query-shape → locale-hint → kind-classifier → phrase-grouper → classifier → decoder
```

Each stage is published as its own `@mailwoman/*` package and wired together by
the pipeline coordinator in this package. The design ensures every stage is
independently testable, benchmarkable, and replaceable.

## Reference data

This package ships immutable, provenance-tracked dictionaries consumed by the
resolver and rule-based classifiers:

- **libpostal** — multilingual street types, place names, directional/ordinal tokens
- **Who's On First** — place hierarchy and geography
- **chromium-i18n** — per-country address format templates

The dictionaries are ~9 MB total and are loaded lazily.

## Where data lives

`@mailwoman/core/data-root` resolves four kinds of data, and each kind has one root.

| Kind            | Root                                                 | What it promises                                                         | Examples                                        |
| --------------- | ---------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------- |
| Temporary       | `$MAILWOMAN_TEMP_ROOT`                               | The system may remove it at any time, including on reboot                | A build's staging database                      |
| Current source  | `$MAILWOMAN_CACHE_ROOT/sources/<source>/`            | A fetch brings it up to date, and clearing it costs a fetch              | OpenAddresses runs, Who's On First clones, BAN  |
| Snapshot source | `$MAILWOMAN_DATA_ROOT/snapshots/<source>/<vintage>/` | A dated pull, read-only once written, beside the vintages that follow it | An Overture release, a monthly register extract |
| Built artifact  | `$MAILWOMAN_DATA_ROOT`                               | A build reproduces it at the cost of compute                             | Gazetteer and address databases, corpora        |

`mailwoman corpus fetch` writes each source under its kind's root. A snapshot fetch refuses to replace a
vintage already on disk unless you state the vintage with `--vintage` and pass `--force`. A forced fetch
that fails leaves the existing vintage in place.

A build writes its staging database under `$MAILWOMAN_TEMP_ROOT` and moves only finished files under the
data root. A RAM-backed `/tmp`, the default on some Linux distributions, holds as much as memory allows,
so point `$MAILWOMAN_TEMP_ROOT` at a disk when a build's staging is larger than that.

Any subdirectory of the data root or the cache root may be a symbolic link to another volume, such as an
external drive for snapshots and current sources. Mount that volume before a build. The US address-layer
build stops with an error naming its OpenAddresses cache when that directory is missing.

## Related

- [`mailwoman`](../mailwoman) — the user-facing CLI + `AddressParser`
- [`@mailwoman/normalize`](../normalize) — Stage 1 of the pipeline
- [`@mailwoman/neural`](../neural) — neural classifier (ONNX Runtime in Node, Rust WASM `MWN1` kernel in browsers and Workers)
- [What Mailwoman Is](https://mailwoman.post/product)
- [Staged Pipeline Interface](https://github.com/sister-software/mailwoman/blob/main/docs/records/plan/reference/STAGES.mdx)

## License

[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)
