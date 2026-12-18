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

# @mailwoman/mtf

Un tokenizador rápido de subpalabras compilado de Rust a WebAssembly, compatible con modelos unigrama de SentencePiece. Codifica texto en IDs de tokens, cadenas de piezas y desplazamientos nativos de bytes UTF-8 en Node.js, navegadores y Cloudflare Workers, con un binario `.wasm` compacto de ~80 KB y sin necesidad de cadena de herramientas nativa al instalar.

## Instalación

```sh
npm install @mailwoman/mtf
```

## Inicio rápido

```ts
import { readFile } from "node:fs/promises"

import { MTFRuntime, mtfWASMURL } from "@mailwoman/mtf"

const wasmBytes = new Uint8Array(await readFile(mtfWASMURL()))
const modelBytes = new Uint8Array(await readFile("/path/to/tokenizer.model"))

const runtime = await MTFRuntime.instantiate(wasmBytes)
using model = runtime.loadModel(modelBytes)

const { ids, pieces, begins, ends } = model.encode("10 Downing Street, London SW1A 2AA")
console.log(pieces, model.decode(ids))
```

## Comportamiento en tiempo de ejecución

- **Importación sin efectos secundarios:** Importar `@mailwoman/mtf` no realiza E/S ni compilación de WebAssembly. Llama a `MTFRuntime.instantiate()` con bytes (`ArrayBuffer` o `Uint8Array`) o un `WebAssembly.Module` precompilado (para Cloudflare Workers, importa `@mailwoman/mtf/wasm/mtf.wasm`).
- **Codificación y decodificación síncronas:** Una vez cargado, `model.encode(text)` y `model.decode(ids)` se ejecutan de forma síncrona y copian los resultados fuera de la memoria de WebAssembly para que los arreglos devueltos sigan siendo válidos entre llamadas.
- **Desplazamientos nativos de bytes UTF-8:** `begins` y `ends` indican intervalos exactos de bytes UTF-8 en la cadena de entrada, equivalentes a la segmentación unigrama y la normalización `nmt_nfkc` de SentencePiece v0.2.2.
- **Liberación explícita:** `MTFModel` implementa `Disposable`, por lo que conviene administrarlo con `using` o llamar a `model.dispose()` al terminar para liberar la memoria de WebAssembly.

## API

| Exportación                      | Descripción                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | Instancia el entorno de ejecución WebAssembly a partir de bytes o un módulo compilado |
| `runtime.loadModel(bytes)`       | Carga un `tokenizer.model` unigrama serializado de SentencePiece en un `MTFModel`     |
| `model.encode(text)`             | Devuelve `{ ids, pieces, begins, ends }`                                              |
| `model.decode(ids)`              | Decodifica IDs de tokens de vuelta a texto UTF-8                                      |
| `model.vocabSize`                | Devuelve la cantidad de filas del vocabulario                                         |
| `mtfWASMURL()`                   | Resuelve la URL empaquetada `wasm/mtf.wasm` relativa al módulo                        |

## Relacionado

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — entorno de ejecución del clasificador neuronal impulsado por `@mailwoman/mtf`
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — compilación a WebAssembly de Google SentencePiece en C++
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license). Partes del núcleo en Rust portan código de Google SentencePiece (Apache-2.0) y darts-clone (BSD 2-clause). Consulta `THIRD_PARTY_NOTICES.md` en el paquete publicado.
