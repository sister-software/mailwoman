<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
