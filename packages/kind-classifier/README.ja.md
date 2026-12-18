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
