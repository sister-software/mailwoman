<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/neural

Die neuronale Adressklassifikations-Laufzeit für [Mailwoman](https://mailwoman.post). Sie verbindet Byte-Stem- oder Subword-Kodierung, Soft-Feature-Kanäle und Viterbi- oder Semi-Markov-Dekodierung mit einem vorkompilierten Rust-N-API-Addon (`neural-infer-node`) und einem eingebetteten Rust-`wasm32-simd128`-Fallback für Node, Browser und Cloudflare Workers sowie optionaler `onnxruntime-node`-Unterstützung für ältere zeichenbasierte, fp32- und Nicht-CPU-Modelle.

## Installation

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node` ist optional. Standardmäßige Byte-Stem-Gewichte laufen auf dem gebündelten Rust-N-API-Addon (mit automatischem WebAssembly-SIMD-Fallback). Installieren Sie `onnxruntime-node` nur, wenn Sie ältere zeichenbasierte Gewichte (`@mailwoman/neural-weights-cjk`, `ja-jp`, `zh-cn`), unquantisierte fp32-Checkpoints oder Nicht-CPU-Ausführungsanbieter laden.

## Schnellstart

Laden Sie ein installiertes Gewichtspaket und parsen Sie eine Adresse in einen strukturierten `AddressTree`:

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

Für explizite Artefaktpfade mit strikter Kanalprüfung anhand der Model Card verwenden Sie `createScorer`:

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## Laufzeitumgebungen

- **Node.js (`@mailwoman/neural/native/runner`, `@mailwoman/neural/onnx-runner`):** Führt Byte-Stem-Modelle standardmäßig über das gebündelte Rust-N-API-Addon `neural-infer-node` aus (mit automatischem WebAssembly-SIMD-Fallback) oder über das optionale `onnxruntime-node` für ältere zeichenbasierte, fp32- und Nicht-CPU-Graphen.
- **Browser und Cloudflare Workers (`@mailwoman/neural/web/wasm-runner`, `@mailwoman/neural/wasm/source`):** Führt gepackte `MWN1`-int8-Gewichte in `neural-infer-simd.wasm` mit automatischem skalarem Fallback (`neural-infer.wasm`) aus. Unter Cloudflare Workers (`workerd`) wird `@mailwoman/neural/wasm/source` zu einem statischen `.wasm`-Import aufgelöst.

## Öffentliche Exporte

| Importpfad                                 | Wichtige Exporte                                                                                                                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap` (Zero-Copy-Binärstringtabelle `PSM1`)                                                                                                                                              |
| `@mailwoman/neural/wasm/source`            | Laufzeitspezifischer `.wasm`-Loader (`node`, Browser und `workerd`)                                                                                                                                  |

## Durchsetzung der Model-Card-Kanäle

`createScorer` liest den `requires`-Block aus `model-card.json` und wirft einen Fehler, wenn ein erforderlicher Feature-Kanal nicht gespeist werden kann. Übergeben Sie explizite `overrides` nur für gezielte Ablationen.

## Verwandte Pakete

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — vollständige CLI und High-Level-Adressparser
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — Rust-zu-WebAssembly-Subword-Tokenizer für `MailwomanTokenizer`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — Pipeline-Koordinator und `AddressTree`-Dekodierer
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
