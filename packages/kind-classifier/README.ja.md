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

# @mailwoman/kind-classifier

本格的な住所解析を実行する前に、地理的な入力をクエリ種別ごとに分類します。構造化住所、郵便番号のみ、地域名のみ、交差点、私書箱、ランドマーク、検索意図をスコア付きの候補とともに識別します。

## インストール

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## クイックスタート

```ts
import { classifyKindSync } from "@mailwoman/kind-classifier"
import { normalize } from "@mailwoman/normalize"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Pkwy, Mountain View, CA 94043")
const shape = computeQueryShape(input)
const result = classifyKindSync(input, shape)

console.log(result.kind, result.confidence) // "structured_address"
console.log(result.alternatives)
```

## クエリ種別

| 種別                                    | 例                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------- |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`                         |
| `postcode_only`                         | `"94043"` または `"SW1A 1AA"`                                               |
| `locality_only`                         | `"Mountain View"`                                                           |
| `intersection`                          | `"Market St & Van Ness Ave"`                                                |
| `po_box`                                | `"PO Box 12345"`                                                            |
| `landmark`                              | `"Eiffel Tower"`                                                            |
| `near_me`, `route_pair`, `bare_toponym` | 空間的・ナビゲーション意図マーカー                                          |
| `poi_query`, `poi_category`             | `createKindClassifier` に `poiLexicon` を渡した場合の POI（関心地点）クエリ |
| `vague`                                 | 構造シグナルの低い非構造化テキスト                                          |

## API

- `classifyKindSync(input, shape)` — `QueryKindResult`（`kind`、`confidence`、`alternatives`、`intentMarkers`）を返す同期・純粋な分類器。
- `classifyKind(input, shape, locale?)` — `@mailwoman/core` の `RuntimePipelineStages` インターフェースに適合する非同期版。
- `createKindClassifier({ poiLexicon })` — 辞書をバンドルせずに、注入された POI フレーズ検索を用いて `poi_query` と `poi_category` もスコアリングする分類器を構築します。
- カスタム構成向けに個別のスコアラー（`scoreStructuredAddress`、`scorePostcodeOnly`、`scoreLocalityOnly`、`scoreIntersection`、`scorePoBox`、`scoreLandmark`、`scoreVenueLandmark`、`scoreVague`、`scoreNearMe`、`scoreRoutePair`、`scoreBareToponym`）と `deriveIntentMarkers` もエクスポートされています。

## 関連パッケージ

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` が分類用の構造特徴量を提供
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — クエリのロケールを検出
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — 候補フレーズ区間を提案
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソース共有義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
