<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural

The neural address classifier runtime for [Mailwoman](https://mailwoman.post). It pairs byte-stem or subword encoding, soft-feature channels, and Viterbi or semi-Markov decoding with a prebuilt Rust N-API addon (`neural-infer-node`) and embedded Rust `wasm32-simd128` fallback for Node, browsers, and Cloudflare Workers, plus optional `onnxruntime-node` support for legacy char, fp32, and non-CPU models.

## Install

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node` is optional. Default byte-stem weights run on the bundled Rust N-API addon (with automatic WebAssembly SIMD fallback). Install `onnxruntime-node` only if you load legacy character-level weights (`@mailwoman/neural-weights-cjk`, `ja-jp`, `zh-cn`), unquantized fp32 checkpoints, or non-CPU execution providers.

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

- **Node.js (`@mailwoman/neural/native/runner`, `@mailwoman/neural/onnx-runner`):** Runs byte-stem models by default through the bundled `neural-infer-node` Rust N-API addon (with automatic WebAssembly SIMD fallback), or through optional `onnxruntime-node` for legacy char, fp32, and non-CPU graphs.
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
