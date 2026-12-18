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

# @mailwoman/mtf

SentencePiece の unigram モデルと互換性のある、高速な Rust 製 WebAssembly サブワードトークナイザーです。約 80 KB のコンパクトな `.wasm` バイナリで構成され、インストール時にネイティブツールチェーンを必要とせず、Node.js・ブラウザ・Cloudflare Workers でテキストをトークン ID、ピース文字列、ネイティブな UTF-8 バイトオフセットへエンコードします。

## インストール

```sh
npm install @mailwoman/mtf
```

## クイックスタート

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

## ランタイム動作

- **副作用のないインポート:** `@mailwoman/mtf` のインポート時には I/O や WebAssembly のコンパイルを行いません。バイト列（`ArrayBuffer` または `Uint8Array`）あるいはコンパイル済みの `WebAssembly.Module` を渡して `MTFRuntime.instantiate()` を呼び出してください（Cloudflare Workers では `@mailwoman/mtf/wasm/mtf.wasm` をインポートします）。
- **同期エンコード・デコード:** モデルのロード後、`model.encode(text)` と `model.decode(ids)` は同期的に実行され、結果を WebAssembly メモリ外へコピーするため、返された配列は後続の呼び出し後も有効なまま保持されます。
- **ネイティブな UTF-8 バイトオフセット:** `begins` と `ends` は入力文字列上の正確な UTF-8 バイト範囲を返します。SentencePiece v0.2.2 の unigram 分割および `nmt_nfkc` 正規化と一致します。
- **明示的な破棄:** `MTFModel` は `Disposable` を実装しているため、`using` で管理するか、使用後に `model.dispose()` を呼び出して WebAssembly メモリを解放してください。

## API

| エクスポート                     | 説明                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | バイト列またはコンパイル済みモジュールから WebAssembly ランタイムをインスタンス化   |
| `runtime.loadModel(bytes)`       | シリアライズされた SentencePiece unigram `tokenizer.model` を `MTFModel` に読み込む |
| `model.encode(text)`             | `{ ids, pieces, begins, ends }` を返す                                              |
| `model.decode(ids)`              | トークン ID を UTF-8 テキストへデコードする                                         |
| `model.vocabSize`                | 語彙の行数を返す                                                                    |
| `mtfWASMURL()`                   | モジュール相対で同梱の `wasm/mtf.wasm` の URL を解決する                            |

## 関連パッケージ

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — `@mailwoman/mtf` で動作するニューラル分類器ランタイム
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — Google SentencePiece の C++ WebAssembly ビルド
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソース共有義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。Rust コアの一部は Google SentencePiece（Apache-2.0）および darts-clone（BSD 2-clause）のコードを移植しています。公開パッケージ内の `THIRD_PARTY_NOTICES.md` を参照してください。
