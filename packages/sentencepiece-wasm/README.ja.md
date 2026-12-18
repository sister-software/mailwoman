<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/sentencepiece-wasm

Google SentencePiece v0.2.2 を WebAssembly へコンパイルしたパッケージです。ネイティブな UTF-8 バイトオフセットを備え、ランタイム依存関係はゼロです。Node.js やブラウザが動作するあらゆる環境で ESM ローダーと `.wasm` バイナリを配布できます。

SentencePiece の unigram モデルと互換性があり、より軽量（約 80 KB）かつ高速な Rust 製 WebAssembly ランタイムについては [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) を参照してください。

## インストール

```sh
npm install @mailwoman/sentencepiece-wasm
```

## クイックスタート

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

`tokenizer.model` ファイルの生の `Uint8Array` バイト列を `loadFromSerializedProto` に渡します。モデルを読み込んだ `SentencePieceProcessor` は複数の呼び出しで再利用し、使い終わったら `delete()` を呼び出して WebAssembly のヒープメモリを解放してください。

## オフセットとデコード

- **UTF-8 バイトオフセット:** `encodeWithOffsets` は `pieces`、`ids`、`begins`、`ends` を返します。オフセットは UTF-16 コード単位ではなく、入力文字列の UTF-8 バイト数を基準に計測されます。
- **エラー報告:** `loadFromSerializedProto` は成功時に `""`、失敗時にエラーメッセージを返します。`encodeWithOffsets` はエンコードエラーを `result.error` に報告します。
- **ID のデコード:** `IntVector` を `decodeIDs` に渡し、使用後にベクターを削除します:

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

ローダーは `import.meta.url` を通じて `sentencepiece.mjs` と同じ場所にある `sentencepiece.wasm` を解決します。バンドラーは `@mailwoman/sentencepiece-wasm/sentencepiece.wasm` を直接参照することもできます。

## 関連パッケージ

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — コンパクトな Rust 製 WebAssembly サブワードトークナイザー
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — Mailwoman ニューラル住所分類器
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソース共有義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。アップストリームの Google SentencePiece v0.2.2 は Apache-2.0 の下でライセンスされています（公開パッケージ内の `LICENSE.sentencepiece` を参照してください）。
