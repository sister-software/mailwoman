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

# @mailwoman/sentencepiece-wasm

将 Google SentencePiece v0.2.2 编译为 WebAssembly，支持原生 UTF-8 字节偏移量且零运行时依赖。可将 ESM 加载器与 `.wasm` 二进制文件部署到任意 Node.js 或浏览器环境。

如需体积更小（约 80 KB）、速度更快的 Rust-to-WebAssembly 运行时（兼容 SentencePiece unigram 模型），请参阅 [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf)。

## 安装

```sh
npm install @mailwoman/sentencepiece-wasm
```

## 快速开始

```ts
import createSentencePiece from "@mailwoman/sentencepiece-wasm"

const sp = await createSentencePiece()
const processor = new sp.SentencePieceProcessor()

try {
	const status = processor.loadFromSerializedProto(modelBytes)
	if (status) throw new Error(status)

	const result = processor.encodeWithOffsets("1600 Amphitheatre Parkway")
	if (result.error) throw new Error(result.error)

	console.log(result.pieces, result.ids, result.begins, result.ends)
} finally {
	processor.delete()
}
```

将 `tokenizer.model` 文件的原始 `Uint8Array` 字节传给 `loadFromSerializedProto`。请在多次调用间复用同一个已加载的 `SentencePieceProcessor`，并在使用完毕后调用 `delete()` 以释放 WebAssembly 堆内存。

## 偏移量与解码

- **UTF-8 字节偏移量：** `encodeWithOffsets` 返回 `pieces`、`ids`、`begins` 和 `ends`。偏移量以输入字符串的 UTF-8 字节而非 UTF-16 代码单元计量。
- **错误报告：** `loadFromSerializedProto` 成功时返回 `""`，失败时返回错误消息。`encodeWithOffsets` 会在 `result.error` 中报告编码失败信息。
- **解码 ID：** 向 `decodeIDs` 传入一个 `IntVector`，并在使用后删除该向量：

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

加载器会通过 `import.meta.url` 解析与 `sentencepiece.mjs` 同目录的 `sentencepiece.wasm`。打包工具也可以直接引用 `@mailwoman/sentencepiece-wasm/sentencepiece.wasm`。

## 相关链接

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — 紧凑型 Rust-to-WebAssembly 子词分词器
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — Mailwoman 神经地址分类器
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务，详情请参阅 [mailwoman.post/license](https://mailwoman.post/license)。上游 Google SentencePiece v0.2.2 采用 Apache-2.0 许可（请参阅已发布包中的 `LICENSE.sentencepiece`）。
