<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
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

El entorno de ejecución del clasificador neuronal de direcciones para [Mailwoman](https://mailwoman.post). Combina codificación byte-stem o por subpalabras, canales de características suaves y decodificación Viterbi o semi-Markov con un complemento N-API de Rust precompilado (`neural-infer-node`) y un respaldo Rust `wasm32-simd128` integrado para Node, navegadores y Cloudflare Workers, además de compatibilidad opcional con `onnxruntime-node` para modelos heredados a nivel de carácter, fp32 y ajenos a CPU.

## Instalación

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node` es opcional. Los pesos byte-stem predeterminados se ejecutan en el complemento N-API de Rust incluido (con respaldo automático en WebAssembly SIMD). Instala `onnxruntime-node` solo si cargas pesos heredados a nivel de carácter (`@mailwoman/neural-weights-cjk`, `ja-jp`, `zh-cn`), checkpoints fp32 sin cuantizar o proveedores de ejecución distintos de CPU.

## Inicio rápido

Carga un paquete de pesos instalado y analiza una dirección en un `AddressTree` estructurado:

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

Para rutas explícitas de artefactos con validación estricta de canales según la tarjeta de modelo, usa `createScorer`:

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## Entornos de ejecución

- **Node.js (`@mailwoman/neural/native/runner`, `@mailwoman/neural/onnx-runner`):** Ejecuta modelos byte-stem de forma predeterminada mediante el complemento N-API de Rust incluido `neural-infer-node` (con respaldo automático en WebAssembly SIMD), o mediante `onnxruntime-node` opcional para grafos heredados de caracteres, fp32 y ajenos a CPU.
- **Navegadores y Cloudflare Workers (`@mailwoman/neural/web/wasm-runner`, `@mailwoman/neural/wasm/source`):** Ejecuta pesos int8 empaquetados `MWN1` en `neural-infer-simd.wasm` con respaldo escalar automático (`neural-infer.wasm`). En Cloudflare Workers (`workerd`), `@mailwoman/neural/wasm/source` se resuelve como una importación estática `.wasm`.

## Exportaciones públicas

| Ruta de importación                        | Exportaciones clave                                                                                                                                                                                  |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap` (tabla binaria de cadenas `PSM1` sin copias)                                                                                                                                       |
| `@mailwoman/neural/wasm/source`            | Cargador `.wasm` específico del entorno (`node`, navegador y `workerd`)                                                                                                                              |

## Validación de canales de la tarjeta de modelo

`createScorer` lee el bloque `requires` de `model-card.json` y lanza una excepción si no se puede alimentar un canal de características obligatorio. Pasa `overrides` explícitos solo para ablaciones intencionales.

## Relacionados

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — CLI completa y analizador de direcciones de alto nivel
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — tokenizador de subpalabras compilado de Rust a WebAssembly usado por `MailwomanTokenizer`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinador de la tubería y decodificador de `AddressTree`
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación del código fuente de la AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
