<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
