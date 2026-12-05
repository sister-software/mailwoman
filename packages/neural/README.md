# @mailwoman/neural

**Neural address classifier** — SentencePiece tokenizer (`@mailwoman/mtf`), ONNX Runtime inference in Node, a custom
Rust `wasm32-simd128` inference kernel (`crates/neural-infer`, `MWN1` weights) for browsers and Cloudflare Workers,
`PSM1`/`GLX1` binary lexicons, and decoder wiring for the Mailwoman address parser.

This is the engine that runs the trained transformer model (shipped separately
as `@mailwoman/neural-weights-en-us` and locale overlays).
It handles tokenization, ONNX and Rust WASM inference, soft-feature injection (anchor,
gazetteer), Viterbi decoding, and the `ProposalClassifier` / `ProductionScorer`
high-level APIs.

```ts
import { createScorer, loadTokenizer, loadModel } from "@mailwoman/neural"

// Load a weights bundle (model.onnx + tokenizer.model + model-card.json)
const scorer = await createScorer({
	weightsPath: "path/to/neural-weights-en-us",
})
const result = scorer.score(tokens)

// Or at a lower level
const tokenizer = await loadTokenizer("path/to/tokenizer.model")
const session = await loadModel("path/to/model.onnx")
```

## What's inside

Each directory under `lib/` holds one role, and a directory's module is its sibling file.

| Directory                                                                 | Role                                                                                                                 |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **`classifier.ts`**, **`classifier/`**                                    | `NeuralAddressClassifier`, its loader and options, the scorer and the proposal adapter                               |
| **`input/`**                                                              | The SentencePiece tokenizer and the character encoder                                                                |
| **`channels/`**                                                           | Soft-feature channels (anchor, `GLX1` binary/JSON gazetteer, country, street-type, locality-surface, code units)     |
| **`latn/`**                                                               | `PackedStringMap` (`PSM1` zero-copy binary string-to-int32 table for `locality-surface-lexicon-v7.bin`)              |
| **`onnx/`**                                                               | ONNX Runtime runners and the tensor feeds shared with the Rust WASM kernel                                           |
| **`mwn1/`**, **`wasm/`**, **`crates/neural-infer/`**                      | 16-byte-aligned `MWN1` int8 weight format, Rust `wasm32-simd128` kernel (`neural-infer-simd.wasm`), `workerd` loader |
| **`prior/`**                                                              | Emission priors: query shape, FST and street morphology                                                              |
| **`decode/`**                                                             | The Viterbi and semi-Markov decoders, the passes over their paths, and the parse trace                               |
| **`repair/`**                                                             | Repairs applied to a decoded sequence                                                                                |
| **`labels.ts`**, **`labels/`**                                            | The label sets, the label schema, the semantic tag registry and the address-system table                             |
| **`weights.ts`**, **`weights/`**                                          | Weight loading from `@mailwoman/neural-weights-*` bundles                                                            |
| **`postcode/`**, **`span/`**, **`pair/`**, **`placetype/`**, **`venue/`** | One evidence source each: its lookup, its prior and its repair                                                       |
| **`web/`**                                                                | Browser and Worker loader and Rust WASM `WebNeuralWASMRunner` (`neural-infer-simd.wasm`)                             |

## Rust WASM inference kernel (`MWN1`) and binary lexicons (`PSM1`/`GLX1`)

Browsers and Cloudflare Workers run int8 neural inference exclusively through the Rust `wasm32-simd128` kernel (ONNX Runtime Web is retired):

- **`MWN1` + `WebNeuralWASMRunner` (`@mailwoman/neural/web/wasm-runner`, `@mailwoman/neural/mwn1/format`):** Executes
  flat 16-byte-aligned int8 weights (`model.mwn1`, 21.78 MiB) inside `neural-infer-simd.wasm` (85,608 B / 83.6 KB,
  25.31 MiB linear memory, 0 MiB growth), with an 80,251 B scalar fallback (`neural-infer.wasm`). Under Cloudflare
  Workers (`workerd`), `@mailwoman/neural/wasm/source` resolves to `source.workerd.ts`, which statically imports the
  deploy-time compiled `.wasm` module.
- **`PSM1` / `GLX1` (`@mailwoman/neural/latn/packed-string-map`, `@mailwoman/neural/channels/gazetteer-inference`):**
  Reads pre-packed `GLX1` binary lexicons (such as `locality-surface-lexicon-v7.bin`, 10.23 MiB, 392,653 entries,
  ~0.57 ms load) as zero-copy typed-array views with zero `JSON.parse` allocation peak.

See [`docs/engineering/reference/runtime-artifacts.mdx`](../../docs/engineering/reference/runtime-artifacts.mdx).

## Key exports

```ts
// Canonical entry point — respects model-card.json "requires" interface
export { createScorer, ProductionScorer, type Scorer } from "./classifier/scorer.ts"

// Tokenizer (SentencePiece unigram via @mailwoman/mtf)
export { loadTokenizer, Tokenizer, tokenizeToIDs } from "./input/tokenizer.ts"

// ONNX inference (Node) and Rust WASM inference (browser / workerd)
export { loadModel, createOrtSession, OnnxRunner } from "./onnx/runner.ts"
export { WebNeuralWASMRunner } from "./web/wasm-runner.ts"
export { packMWN1, isMWN1Bytes } from "./mwn1/format.ts"

// Neural classifier
export { NeuralAddressClassifier } from "./classifier.ts"

// Decoder (Viterbi + BIO masks + argmax)
export { viterbi, softmax, perTokenArgmax, buildBIOTransitionMask } from "./decode/viterbi.ts"

// Label mapping
export { labelIndexToClassification, classificationToLabelIndices } from "./labels.ts"

// Weight loading
export { loadFromWeights, type WeightsBundle } from "./weights.ts"

// Anchor + gazetteer features and binary lexicons (soft channels, never overrides)
export { AnchorInference, type AnchorResult } from "./channels/anchor-inference.ts"
export { GazetteerInference } from "./channels/gazetteer-inference.ts"
export { PackedStringMap } from "./latn/packed-string-map.ts"
```

## PFX1 — what a partial postcode asserts

`@mailwoman/postcode/prefix` holds the reader and writer for `PFX1`, a sealed binary index keyed by postcode **prefix**: a GB outward code, or a US 3-digit sectional center. A node stores the admin ancestry that prefix asserts, the number of units observed under it, and — when the source can place it — a centroid.

The coordinate is optional and its absence is meaningful. A node that cannot be placed stores ancestry and no `lat`/`lon`, never `0,0`.

`radiusP95Km` is **mandatory beside a coordinate**. No other rule of the format matters as much. A GB outward district and a US sectional center are both "a prefix with a centroid", and their radii differ by more than an order of magnitude. GB outward has a 3.24 km median p95 radius, the US SCF tier 53.56 km. A consumer reading a coordinate without its radius cannot tell them apart, and one of the two is nearly worthless for the use it would be put to.

Two indexes ship today:

| scope                         |         nodes | median `radiusP95Km` | ancestry                                |
| ----------------------------- | ------------: | -------------------: | --------------------------------------- |
| `gb-esw` (OS Code-Point Open) | 2,863 outward |              3.24 km | country → constituent country           |
| `us` (WOF + point-in-polygon) |       915 SCF |             53.56 km | country → region, on **unanimity** only |

The US arm asserts a region only when every clean unit under the prefix lands in the same one. Twenty-five sectional centers span two or three states and assert only the country. GB applies the same rule GB uses for its border-straddling postcode areas.

The layout is specified normatively in [`pfx1.ksy`](https://github.com/sister-software/mailwoman/blob/main/docs/engineering/reference/pfx1.ksy), and a conformance test walks the serializer's bytes against that document rather than against itself.

## Ship-config interface

The `ProductionScorer` reads `model-card.json`'s `requires` block and
**fails closed** if a declared channel isn't fed. Do not hand-wire ONNX
sessions with zero-filled anchor inputs — anchor-off is out-of-distribution
for the shipped model.

## Related

- [`@mailwoman/neural-weights-en-us`](../neural-weights-en-us) — trained model bundle (en-US)
- [`@mailwoman/neural-weights-fr-fr`](../neural-weights-fr-fr) — trained model bundle (fr-FR)
- [`@mailwoman/core`](../core) — pipeline coordinator, types, decoder
- [`docs/engineering/reference/runtime-artifacts.mdx`](../../docs/engineering/reference/runtime-artifacts.mdx) — `PCB1`, `PSM1`/`GLX1`, slim FST v7, and `MWN1` formats
- [What Mailwoman Is](https://mailwoman.post/product)

## License

[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)
