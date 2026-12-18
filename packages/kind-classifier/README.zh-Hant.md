<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
