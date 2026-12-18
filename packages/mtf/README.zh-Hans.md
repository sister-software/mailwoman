<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/mtf

一个由 Rust 编译为 WebAssembly 的高速子词分词器，兼容 SentencePiece unigram 模型。可在 Node.js、浏览器和 Cloudflare Workers 中将文本编码为词元 ID、片段字符串和原生 UTF-8 字节偏移量，`.wasm` 二进制体积仅约 80 KB，安装时无需原生编译工具链。

## 安装

```sh
npm install @mailwoman/mtf
```

## 快速开始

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

## 运行时行为

- **无副作用导入：** 导入 `@mailwoman/mtf` 不会执行任何 I/O 或 WebAssembly 编译。请使用字节数据（`ArrayBuffer` 或 `Uint8Array`）或预编译的 `WebAssembly.Module` 调用 `MTFRuntime.instantiate()`（在 Cloudflare Workers 中可导入 `@mailwoman/mtf/wasm/mtf.wasm`）。
- **同步编解码：** 加载完成后，`model.encode(text)` 和 `model.decode(ids)` 会同步运行，并将结果从 WebAssembly 内存中复制出来，确保返回的数组在多次调用之间保持有效。
- **原生 UTF-8 字节偏移量：** `begins` 和 `ends` 报告输入字符串中精确的 UTF-8 字节区间，与 SentencePiece v0.2.2 的 unigram 分词和 `nmt_nfkc` 规范化一致。
- **显式释放资源：** `MTFModel` 实现了 `Disposable`，请使用 `using` 进行管理，或在完成后调用 `model.dispose()` 以释放 WebAssembly 内存。

## API

| 导出项                           | 说明                                                                 |
| -------------------------------- | -------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | 从字节数据或已编译模块实例化 WebAssembly 运行时                      |
| `runtime.loadModel(bytes)`       | 将序列化的 SentencePiece unigram `tokenizer.model` 加载为 `MTFModel` |
| `model.encode(text)`             | 返回 `{ ids, pieces, begins, ends }`                                 |
| `model.decode(ids)`              | 将词元 ID 解码回 UTF-8 文本                                          |
| `model.vocabSize`                | 返回词表行数                                                         |
| `mtfWASMURL()`                   | 解析相对于模块的内置 `wasm/mtf.wasm` URL                             |

## 相关链接

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — 由 `@mailwoman/mtf` 驱动的神经分类器运行时
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — Google SentencePiece C++ WebAssembly 构建版本
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务，详情请参阅 [mailwoman.post/license](https://mailwoman.post/license)。Rust 核心的部分代码移植自 Google SentencePiece（Apache-2.0）和 darts-clone（BSD 2-clause）。请参阅已发布包中的 `THIRD_PARTY_NOTICES.md`。
