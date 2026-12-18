<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/sentencepiece-wasm

將 Google SentencePiece v0.2.2 編譯為 WebAssembly，支援原生 UTF-8 位元組偏移量且零執行時期相依套件。可將 ESM 載入器與 `.wasm` 二進位檔部署至任何 Node.js 或瀏覽器環境。

若需要體積更小（約 80 KB）、速度更快的 Rust-to-WebAssembly 執行時期（相容於 SentencePiece unigram 模型），請參閱 [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf)。

## 安裝

```sh
npm install @mailwoman/sentencepiece-wasm
```

## 快速開始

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

將 `tokenizer.model` 檔案的原始 `Uint8Array` 位元組傳給 `loadFromSerializedProto`。請在多次呼叫之間重複使用同一個已載入的 `SentencePieceProcessor`，並在使用完畢後呼叫 `delete()` 以釋放 WebAssembly 堆積記憶體。

## 偏移量與解碼

- **UTF-8 位元組偏移量：** `encodeWithOffsets` 回傳 `pieces`、`ids`、`begins` 與 `ends`。偏移量以輸入字串的 UTF-8 位元組而非 UTF-16 程式碼單位計算。
- **錯誤回報：** `loadFromSerializedProto` 成功時回傳 `""`，失敗時回傳錯誤訊息。`encodeWithOffsets` 會在 `result.error` 中回報編碼失敗。
- **解碼 ID：** 將 `IntVector` 傳給 `decodeIDs`，並於完成後刪除該向量：

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

載入器會透過 `import.meta.url` 解析與 `sentencepiece.mjs` 相鄰的 `sentencepiece.wasm`。打包工具也可以直接參照 `@mailwoman/sentencepiece-wasm/sentencepiece.wasm`。

## 相關連結

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — 精簡型 Rust-to-WebAssembly 子詞分詞器
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — Mailwoman 神經地址分類器
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼共享義務，詳情請參閱 [mailwoman.post/license](https://mailwoman.post/license)。上游 Google SentencePiece v0.2.2 採用 Apache-2.0 授權（請參閱已發佈套件中的 `LICENSE.sentencepiece`）。
