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

# @mailwoman/locale-hint

住所クエリ向けの高速で辞書不要なロケール検出。地名辞書を読み込むことなく、文字体系の構成、郵便番号の形式、呼び出し元の設定から順位付けされた `LocaleHint` を導出します。

## インストール

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## クイックスタート

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## 優先順位の仕組み

`detectLocale(shape, opts?)` は同期的に実行され、選択された `locale`、`confidence`、順位付けされた `alternatives`、検出された `script` 比率、および `source` を含む `LocaleHint` を返します。

1. **呼び出し元の明示的なヒント（`opts.hint`）：** 常に `source: "caller"`、信頼度 `1` で優先されますが、入力構造から `alternatives` も引き続き算出されます。
2. **環境ロケール（`opts.environmentLocale`）：** 明示的なヒントが渡されない場合に `source: "environment"` で優先されます。
3. **構造的検出：** 非ラテン文字（`scoreByScript`）と特徴的な郵便番号パターン（`scoreByPostcode`）をスコアリングします。
4. **マシンフォールバック（`opts.machinePreferences`）：** 文字体系や郵便番号の手がかりが一致しなかった場合にのみ適用されます。

## エクスポート

- `detectLocale(shape, opts?)` — `LocaleHint` を返す主要な同期検出器
- `scoreByScript(shape)` — 文字体系に基づくロケール候補スコアラー
- `scoreByPostcode(shape)` — 郵便番号形式に基づくロケール候補スコアラー
- `scoreFallback(shape)` — デフォルトのフォールバック候補スコアラー

## 関連パッケージ

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` が `QueryShape` 入力を生成
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — 正規化済み入力と `QueryShape` からクエリ種別を分類
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `LocaleHint` 型とパイプラインコーディネーター
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
