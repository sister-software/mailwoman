# @mailwoman/neural

The neural address classifier runtime for [Mailwoman](https://mailwoman.post). It pairs subword tokenization, soft-feature channels, and Viterbi or semi-Markov decoding with ONNX Runtime in Node and a Rust `wasm32-simd128` kernel for browsers and Cloudflare Workers.

## Install

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us onnxruntime-node
```

`onnxruntime-node` is optional when you run the WebAssembly kernel in browsers or Workers.

## Quick start

Load an installed weights bundle and parse an address into a structured `AddressTree`:

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

For explicit artifact paths with strict model-card channel validation, use `createScorer`:

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## Runtimes

- **Node.js (`@mailwoman/neural/onnx-runner`, `@mailwoman/neural/native/runner`):** Runs ONNX models through `onnxruntime-node` or the native byte-stem runner.
- **Browsers and Cloudflare Workers (`@mailwoman/neural/web/wasm-runner`, `@mailwoman/neural/wasm/source`):** Runs packed `MWN1` int8 weights in `neural-infer-simd.wasm` with an automatic scalar fallback (`neural-infer.wasm`). Under Cloudflare Workers (`workerd`), `@mailwoman/neural/wasm/source` resolves to a static `.wasm` import.

## Public exports

| Import path                                | Key exports                                                                                                                                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap` (zero-copy `PSM1` binary string table)                                                                                                                                             |
| `@mailwoman/neural/wasm/source`            | Runtime-specific `.wasm` loader (`node`, browser, and `workerd`)                                                                                                                                     |

## Model-card channel enforcement

`createScorer` reads the `requires` block from `model-card.json` and throws if a required feature channel cannot be fed. Pass explicit `overrides` only for intentional ablations.

## Related

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — full CLI and high-level address parser
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — Rust-to-WebAssembly subword tokenizer used by `MailwomanTokenizer`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — pipeline coordinator and `AddressTree` decoder
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
