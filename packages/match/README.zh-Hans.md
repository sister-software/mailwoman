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

# @mailwoman/match

使用可组合的**分块、评分与聚类**原语，在杂乱的数据集中匹配和去重记录。将解析后的坐标与名称及标识符一并比较，使位于同一地点的记录即使地址字符串存在差异也能正确关联。

## 安装

```sh
npm install @mailwoman/match
```

## 快速开始

```ts
import {
	DEFAULT_DISTANCE_LEVELS,
	block,
	cluster,
	distanceComparison,
	exactKey,
	geoCellKey,
	scorePair,
	similarityComparison,
} from "@mailwoman/match"

const { pairs } = block(records, [geoCellKey((r) => r.coordinate), exactKey((r) => r.postalCode)])

const model = {
	lambda: 0.01,
	comparisons: [
		distanceComparison({ name: "distance", extract: (r) => r.coordinate, levels: DEFAULT_DISTANCE_LEVELS }),
		similarityComparison({
			name: "name",
			extract: (r) => r.name,
			levels: [
				{ label: "exact", minSimilarity: 1, m: 0.8, u: 0.01 },
				{ label: "high", minSimilarity: 0.88, m: 0.15, u: 0.03 },
				{ label: "different", minSimilarity: 0, m: 0.05, u: 0.96 },
			],
		}),
	],
}

const links = pairs.map(([a, b]) => ({ a, b, weight: scorePair(model, a, b).weight }))
const groups = cluster(records, links, { threshold: 2, linkage: "average" })
```

## 流水线阶段

- **分块** — `block()`、`geoCellKey()`、`exactKey()` 和 `conjunction()` 生成去重后的候选记录对，并通过 `droppedBlocks` 报告过大的分块。
- **评分** — `scorePair()`、`decide()`、`jaroWinkler()`、`nameSimilarity()`、`distanceComparison()` 和 `spatialComparison()` 计算按字段划分的 Fellegi-Sunter 对数似然权重与匹配概率。
- **无标签校准** — `estimateParameters()` 使用期望最大化（EM）拟合 `m`/`u` 权重，`buildTermFrequencyTable()` + `withTermFrequency()` 自动提高罕见值的权重。
- **聚类与学习模型** — `cluster()` 支持并查集（`"single"`）和平均链接（`"average"`），`representative()` 选取规范记录，`trainGBT()` + `gbtScore()` 提供轻量级梯度提升树。

如需基于这些原语构建的开箱即用 CSV 转 GeoJSON 流水线，请使用 [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)。可配合 [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) 进行确定性精确匹配连接，以及 [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) 进行字段规范化。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
