<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/kind-classifier

在运行完整地址解析之前，按查询类型对地理输入进行分类。可识别结构化地址、纯邮政编码、纯地名、路口、邮政信箱、地标和搜索意图，并提供排序后的备选结果。

## 安装

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## 快速开始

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

## 查询类型

| 类型                                    | 示例                                                       |
| --------------------------------------- | ---------------------------------------------------------- |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`        |
| `postcode_only`                         | `"94043"` 或 `"SW1A 1AA"`                                  |
| `locality_only`                         | `"Mountain View"`                                          |
| `intersection`                          | `"Market St & Van Ness Ave"`                               |
| `po_box`                                | `"PO Box 12345"`                                           |
| `landmark`                              | `"Eiffel Tower"`                                           |
| `near_me`, `route_pair`, `bare_toponym` | 空间与导航意图标记                                         |
| `poi_query`, `poi_category`             | 向 `createKindClassifier` 提供 `poiLexicon` 时的兴趣点查询 |
| `vague`                                 | 结构信号较弱的非结构化文本                                 |

## API

- `classifyKindSync(input, shape)` — 同步、无副作用的分类器，返回 `QueryKindResult`（`kind`、`confidence`、`alternatives`、`intentMarkers`）。
- `classifyKind(input, shape, locale?)` — 与 `@mailwoman/core` 的 `RuntimePipelineStages` 接口匹配的异步变体。
- `createKindClassifier({ poiLexicon })` — 构建一个分类器，在不打包词典的情况下依据注入的 POI 短语查询对 `poi_query` 和 `poi_category` 进行评分。
- 同时导出各个独立评分器（`scoreStructuredAddress`、`scorePostcodeOnly`、`scoreLocalityOnly`、`scoreIntersection`、`scorePoBox`、`scoreLandmark`、`scoreVenueLandmark`、`scoreVague`、`scoreNearMe`、`scoreRoutePair`、`scoreBareToponym`）以及 `deriveIntentMarkers`，便于自定义组合。

## 相关链接

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` 为分类提供结构特征
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — 检测查询的区域设置
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — 提出候选短语区间
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务，详情请参阅 [mailwoman.post/license](https://mailwoman.post/license)。
