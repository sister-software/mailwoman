<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/mtf

一個由 Rust 編譯為 WebAssembly 的高速子詞分詞器，相容於 SentencePiece unigram 模型。可在 Node.js、瀏覽器與 Cloudflare Workers 中將文字編碼為詞元 ID、片段字串及原生 UTF-8 位元組偏移量，`.wasm` 二進位檔僅約 80 KB，安裝時不需要原生編譯工具鏈。

## 安裝

```sh
npm install @mailwoman/mtf
```

## 快速開始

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

## 執行時期行為

- **無副作用匯入：** 匯入 `@mailwoman/mtf` 不會執行任何 I/O 或 WebAssembly 編譯。請使用位元組資料（`ArrayBuffer` 或 `Uint8Array`）或預先編譯的 `WebAssembly.Module` 呼叫 `MTFRuntime.instantiate()`（在 Cloudflare Workers 中可匯入 `@mailwoman/mtf/wasm/mtf.wasm`）。
- **同步編解碼：** 載入完成後，`model.encode(text)` 與 `model.decode(ids)` 會同步執行，並將結果自 WebAssembly 記憶體複製出來，讓回傳的陣列在多次呼叫之間維持有效。
- **原生 UTF-8 位元組偏移量：** `begins` 與 `ends` 回報輸入字串中精確的 UTF-8 位元組範圍，與 SentencePiece v0.2.2 的 unigram 分詞與 `nmt_nfkc` 正規化一致。
- **明確釋放資源：** `MTFModel` 實作了 `Disposable`，請以 `using` 管理，或在使用完畢後呼叫 `model.dispose()` 以釋放 WebAssembly 記憶體。

## API

| 匯出項目                         | 說明                                                                 |
| -------------------------------- | -------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | 從位元組資料或已編譯模組具現化 WebAssembly 執行時期                  |
| `runtime.loadModel(bytes)`       | 將序列化的 SentencePiece unigram `tokenizer.model` 載入為 `MTFModel` |
| `model.encode(text)`             | 回傳 `{ ids, pieces, begins, ends }`                                 |
| `model.decode(ids)`              | 將詞元 ID 解碼回 UTF-8 文字                                          |
| `model.vocabSize`                | 回傳詞彙表列數                                                       |
| `mtfWASMURL()`                   | 解析相對於模組的內建 `wasm/mtf.wasm` URL                             |

## 相關連結

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — 由 `@mailwoman/mtf` 驅動的神經分類器執行時期
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — Google SentencePiece C++ WebAssembly 建置版本
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼共享義務，詳情請參閱 [mailwoman.post/license](https://mailwoman.post/license)。Rust 核心的部分程式碼移植自 Google SentencePiece（Apache-2.0）與 darts-clone（BSD 2-clause）。請參閱已發佈套件中的 `THIRD_PARTY_NOTICES.md`。
