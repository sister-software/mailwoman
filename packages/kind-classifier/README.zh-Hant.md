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

# @mailwoman/kind-classifier

在執行完整地址解析前，依查詢類型對地理輸入進行分類。可辨識結構化地址、純郵遞區號、純地名、路口、郵政信箱、地標與搜尋意圖，並附帶排序後的備選結果。

## 安裝

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## 快速開始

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

## 查詢類型

| 類型                                    | 範例                                                       |
| --------------------------------------- | ---------------------------------------------------------- |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`        |
| `postcode_only`                         | `"94043"` 或 `"SW1A 1AA"`                                  |
| `locality_only`                         | `"Mountain View"`                                          |
| `intersection`                          | `"Market St & Van Ness Ave"`                               |
| `po_box`                                | `"PO Box 12345"`                                           |
| `landmark`                              | `"Eiffel Tower"`                                           |
| `near_me`, `route_pair`, `bare_toponym` | 空間與導航意圖標記                                         |
| `poi_query`, `poi_category`             | 向 `createKindClassifier` 提供 `poiLexicon` 時的興趣點查詢 |
| `vague`                                 | 結構訊號較弱的非結構化文字                                 |

## API

- `classifyKindSync(input, shape)` — 同步、純函式分類器，回傳 `QueryKindResult`（`kind`、`confidence`、`alternatives`、`intentMarkers`）。
- `classifyKind(input, shape, locale?)` — 符合 `@mailwoman/core` 之 `RuntimePipelineStages` 介面的非同步版本。
- `createKindClassifier({ poiLexicon })` — 建立一個分類器，無須打包詞典即可依據注入的 POI 片語查詢對 `poi_query` 與 `poi_category` 計分。
- 亦匯出各個獨立評分器（`scoreStructuredAddress`、`scorePostcodeOnly`、`scoreLocalityOnly`、`scoreIntersection`、`scorePoBox`、`scoreLandmark`、`scoreVenueLandmark`、`scoreVague`、`scoreNearMe`、`scoreRoutePair`、`scoreBareToponym`）與 `deriveIntentMarkers`，供自訂組合使用。

## 相關連結

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` 為分類提供結構特徵
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — 偵測查詢的地區設定
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — 提出候選片語區間
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼共享義務，詳情請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
