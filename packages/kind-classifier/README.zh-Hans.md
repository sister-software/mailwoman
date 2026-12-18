<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
