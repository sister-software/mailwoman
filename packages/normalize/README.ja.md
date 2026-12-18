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

# @mailwoman/normalize

郵便住所向けの決定論的なテキスト正規化パッケージです。元の文字列への正確な `offsetMap` を保持したまま、Unicode 正規化形式、句読点・記号、CJK 文字、カンマ後のスペース、空白文字を整形します。

## インストール

```sh
npm install @mailwoman/normalize
```

## クイックスタート

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

各変換が `offsetMap` を更新するため、後段のトークナイザーやパーサーは常に呼び出し元の原文におけるスパンを正確に返せます。

## 変換処理

`normalize(raw, opts?)` は純粋で決定論的なパスを順に合成して実行します。

| パス                                  | デフォルト | 処理内容                                                                  |
| ------------------------------------- | ---------- | ------------------------------------------------------------------------- |
| Unicode NFC（`applyNFC`）             | 有効       | 正規の Unicode 合成（`skipNFC: true` で無効化）                           |
| CJK 正規化（`applyCjkNormalization`） | 有効       | 全角 ASCII と全角スペースを変換し、日本の郵便記号 `〒` を処理             |
| 句読点・記号（`applyPunctuation`）    | 有効       | アポストロフィを保持しつつスマートクォートやダッシュを正規化              |
| カンマ後のスペース                    | 有効       | テキストに直結したカンマの後ろにスペースを挿入                            |
| 空白文字（`collapseWhitespace`）      | 有効       | 連続する空白・タブ・ノーブレークスペースを 1 つにまとめ、前後の空白を除去 |
| 略語展開（`expandAbbreviations`）     | オプション | `expandAbbreviations: true` のとき標準的な通り名・方角の略語を展開        |
| 小文字化                              | オプション | `caseFold: true` のときロケール対応の小文字化を適用                       |

個別の変換関数（`applyNFC`、`applyCjkNormalization`、`applyPunctuation`、`collapseWhitespace`、`expandAbbreviations`）やオフセットユーティリティ（`composeMaps`、`identityMap`）も `@mailwoman/normalize` から直接インポートできます。

## 関連パッケージ

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 構造的なクエリ形状と郵便番号解析
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 段階的なランタイムパイプラインコーディネーター
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
