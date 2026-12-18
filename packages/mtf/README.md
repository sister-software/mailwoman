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
