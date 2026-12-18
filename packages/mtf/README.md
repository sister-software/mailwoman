<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mtf/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/mtf

A fast Rust-to-WebAssembly subword tokenizer compatible with SentencePiece unigram models. It encodes text into token IDs, piece strings, and native UTF-8 byte offsets in Node.js, browsers, and Cloudflare Workers, with a compact ~80 KB `.wasm` binary and no native toolchain required at install time.

## Install

```sh
npm install @mailwoman/mtf
```

## Quick start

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

## Runtime behavior

- **Side-effect-free import:** Importing `@mailwoman/mtf` does no I/O or WebAssembly compilation. Call `MTFRuntime.instantiate()` with bytes (`ArrayBuffer` or `Uint8Array`) or a precompiled `WebAssembly.Module` (for Cloudflare Workers, import `@mailwoman/mtf/wasm/mtf.wasm`).
- **Synchronous encode and decode:** Once loaded, `model.encode(text)` and `model.decode(ids)` run synchronously and copy results out of WebAssembly memory so returned arrays stay valid across calls.
- **Native UTF-8 byte offsets:** `begins` and `ends` report exact UTF-8 byte spans into the input string, matching SentencePiece v0.2.2 unigram segmentation and `nmt_nfkc` normalization.
- **Explicit disposal:** `MTFModel` implements `Disposable`, so manage it with `using` or call `model.dispose()` when finished to release WebAssembly memory.

## API

| Export                           | Description                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | Instantiates the WebAssembly runtime from bytes or a compiled module          |
| `runtime.loadModel(bytes)`       | Loads a serialized SentencePiece unigram `tokenizer.model` into an `MTFModel` |
| `model.encode(text)`             | Returns `{ ids, pieces, begins, ends }`                                       |
| `model.decode(ids)`              | Decodes token IDs back to UTF-8 text                                          |
| `model.vocabSize`                | Returns the vocabulary row count                                              |
| `mtfWASMURL()`                   | Resolves the packaged `wasm/mtf.wasm` URL relative to the module              |

## Related

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — neural classifier runtime powered by `@mailwoman/mtf`
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — Google SentencePiece C++ WebAssembly build
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license). Portions of the Rust core port code from Google SentencePiece (Apache-2.0) and darts-clone (BSD 2-clause). See `THIRD_PARTY_NOTICES.md` in the published package.
