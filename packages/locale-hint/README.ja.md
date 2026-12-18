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
