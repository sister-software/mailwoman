<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/neural

Il runtime del classificatore neurale di indirizzi per [Mailwoman](https://mailwoman.post). Combina codifica byte-stem o subword, canali di feature morbide e decodifica Viterbi o semi-Markov con un addon N-API Rust precompilato (`neural-infer-node`) e un fallback integrato Rust `wasm32-simd128` per Node, browser e Cloudflare Workers, oltre al supporto opzionale a `onnxruntime-node` per modelli legacy a caratteri, fp32 e non-CPU.

## Installazione

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node` è opzionale. I pesi byte-stem predefiniti vengono eseguiti sull'addon N-API Rust incluso (con fallback automatico WebAssembly SIMD). Installa `onnxruntime-node` solo se carichi pesi legacy a livello di carattere (`@mailwoman/neural-weights-cjk`, `ja-jp`, `zh-cn`), checkpoint fp32 non quantizzati o execution provider non-CPU.

## Avvio rapido

Carica un pacchetto di pesi installato e analizza un indirizzo in un `AddressTree` strutturato:

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

Per percorsi espliciti degli artefatti con validazione rigorosa dei canali della model card, usa `createScorer`:

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## Runtime

- **Node.js (`@mailwoman/neural/native/runner`, `@mailwoman/neural/onnx-runner`):** Esegue i modelli byte-stem per impostazione predefinita tramite l'addon N-API Rust incluso `neural-infer-node` (con fallback automatico WebAssembly SIMD), oppure tramite `onnxruntime-node` opzionale per grafi legacy a caratteri, fp32 e non-CPU.
- **Browser e Cloudflare Workers (`@mailwoman/neural/web/wasm-runner`, `@mailwoman/neural/wasm/source`):** Esegue pesi int8 impacchettati `MWN1` in `neural-infer-simd.wasm` con fallback scalare automatico (`neural-infer.wasm`). Su Cloudflare Workers (`workerd`), `@mailwoman/neural/wasm/source` si risolve in un import statico `.wasm`.

## Esportazioni pubbliche

| Percorso di importazione                   | Esportazioni principali                                                                                                                                                                              |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap` (tabella binaria di stringhe `PSM1` zero-copy)                                                                                                                                     |
| `@mailwoman/neural/wasm/source`            | Loader `.wasm` specifico per runtime (`node`, browser e `workerd`)                                                                                                                                   |

## Controllo dei canali della model card

`createScorer` legge il blocco `requires` da `model-card.json` e solleva un'eccezione se un canale di feature richiesto non può essere alimentato. Passa `overrides` espliciti solo per ablazioni intenzionali.

## Pacchetti correlati

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — CLI completa e parser di indirizzi ad alto livello
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — tokenizer subword da Rust a WebAssembly utilizzato da `MailwomanTokenizer`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinatore della pipeline e decodificatore di `AddressTree`
- [Documentazione Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale solleva dagli obblighi di condivisione del codice sorgente previsti dall'AGPL — vedere [mailwoman.post/license](https://mailwoman.post/license).
