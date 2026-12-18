<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
