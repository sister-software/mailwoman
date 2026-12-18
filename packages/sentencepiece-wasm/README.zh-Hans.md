<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
