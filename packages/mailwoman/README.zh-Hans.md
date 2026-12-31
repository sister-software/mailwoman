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

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

在 Node.js、容器与浏览器中离线解析、地理编码并匹配国际地址。

只需一次 `npm install`，`mailwoman` 即可提供 CLI、TypeScript 库以及内置的 ~22 MiB 全球神经网络模型，覆盖拉丁文与中日韩（CJK）文字下的 215+ 个国家与地区。配合本地 SQLite 数据图层可在 < 1 GB RAM 内实现全球地理编码，配合 `@mailwoman/match` 与 `@mailwoman/entity-resolution` 可进行组件感知的记录匹配，也可直接启用兼容 Nominatim、Photon、libpostal 与 OGC API 的即插即用服务。

## 快速开始

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

```sh
npm install mailwoman
```

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// {
//   house_number: "1600",
//   street: "Amphitheatre",
//   street_suffix: "Parkway",
//   locality: "Mountain View",
//   region: "CA",
//   postcode: "94043"
// }
```

需要 Node.js 24+（`^24.24 || >=26.15.1`）。

## 工作原理

Mailwoman 将地址理解清晰地拆分为两个部分：

- **紧凑型神经编码器负责学习语法。** 一个 2260 万参数的字节词干 Transformer 在 49 标签邮政体系上执行 BIO 词元分类。它是非生成式、确定性的，并且在 CPU 上运行迅速。
- **本地地名录负责掌握地理信息。** 一个带溯源信息的 Who's On First SQLite 数据库将解析出的组件映射到真实地点与坐标。

地理知识在推理时以软输入锚点的形式引入——它引导分类而不覆盖模型判断。每个解析节点记录解码器置信度得分，并可通过可选的等渗校准表针对匹配版本的模型将原始得分映射为实测频率。

## CLI

```sh
# Parse an address
mailwoman parse "123 Main St, Springfield, IL 62701"

# Parse with an explicit locale
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Pull the worldwide places gazetteer and geocode locally
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# List administrative places in a bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Search points of interest near an anchor place
mailwoman poi "Chinese restaurants in London"

# Deduplicate records across datasets
mailwoman registry run --sources config.json --out entities.geojson

# Inspect your local install and see one-command fixes
mailwoman doctor
```

## 库 API

`createParser` 只加载一次内置的全球模型，并在多次调用间保持预热状态。您可以使用 `await using` 自动释放它，或在常驻服务中保留单个实例并在关闭时调用 `await parser[Symbol.asyncDispose]()`。

```ts
import { createParser, decodeAsJSON, decodeAsTuples } from "mailwoman"

await using parser = await createParser({
	locale: "en-US",
	caseNormalization: "title-case",
})

const result = await parser.parse("350 5th Ave, New York, NY 10118", {
	locale: "en-US",
	placerCountryUse: "filter",
})

const json = decodeAsJSON(result.tree)
const tuples = decodeAsTuples(result.tree)

for (const root of result.tree.roots) {
	console.log(`${root.tag}: "${root.value}" (${root.confidence.toFixed(2)})`)
}
```

每次调用都会返回一个包含以下字段的 `PipelineResult`：

- `tree` — 层级化 `AddressTree`，每个节点均附带置信度得分
- `kind` — 检测到的查询类型（`structured_address`、`postcode_only`、`locality_only` 等）及置信度
- `locale` — 检测或显式指定的区域设置
- `queryShape` — 结构化输入先验信息
- `timing` — 各阶段实际耗时细分

## 地址地理编码与空间图层

使用 `mailwoman data pull places` 拉取全球地名录，或安装 `@mailwoman/resolver-wof-sqlite` 以在代码中执行坐标解析：

```sh
# Coordinate resolution (`mailwoman geocode` and `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

在代码中，可将 `WOFCandidateTableLookup`（来自 `@mailwoman/resolver-wof-sqlite`）与 `createWOFResolver`（来自 `@mailwoman/resolver`）配对，再将该解析器传入 `mailwoman/engine/runtime-pipeline` 中的 `createRuntimePipeline`。完成解析后，`result.tree` 的根节点将包含 `placeID` 和坐标。

当没有命中地址点图层或街道插值图层时，解析过程会按各国家/地区地理特征调优后的行政坐标阶梯逐级回退：

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germany                            →   postcode, locality, dependent_locality, region, country
all other countries                →   locality, dependent_locality, postcode, region, country
```

对于浏览器与 Worker 部署，请参阅 [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)，了解 WASM SIMD 推理（`model.mwn1`）与脱离主线程运行的 Parser Web Worker。

## 兴趣点（POI）聚合

使用 `mailwoman/poi/aggregate` 基于 `poi-rollups.db` 与 `admin-global-priority.db` 对城市、地区或国家进行排名：

```ts
import { wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { aggregatePOIs, POIAggregateGroupBy, POIAggregateMetric } from "mailwoman/poi/aggregate"

using rollupsDB = await openBuiltClient<POIRollupDatabase>(poiRollupsDatabasePath())
using adminDB = await openBuiltClient<PopulationDatabase>(wofExtractPathsByName().adminGlobalPriority)

const result = await aggregatePOIs(
	{
		category: "Chinese restaurants",
		groupBy: POIAggregateGroupBy.Country,
		grouping: "europe",
		metric: POIAggregateMetric.PerCapita,
		limit: 10,
	},
	{ rollupsDB, adminDB }
)
```

## 生态包

每个流水线阶段和运行时界面均作为独立包发布。`mailwoman` 开箱即用地将核心组件串联在一起。

| 包名                                                                                               | 作用                                                                                                            |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | 统一 CLI 与 `createParser` 库                                                                                   |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | 面向浏览器、Docker、代理、去重与 BYOD 工作流的项目脚手架                                                        |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | 核心类型、流水线协调器、解码器与词典                                                                            |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | 神经推理运行时（Node 中默认使用 Rust N-API `NativeNeuralRunner` 并回退至 ONNX Runtime，浏览器中使用 WASM SIMD） |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | 内置的 en-US 全球字节词干模型权重                                                                               |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | 邮政参考表、国家规则与地址格式化                                                                                |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | 浏览器版本加载器、Web Worker 解析客户端与离线数据包                                                             |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | 统一 HTTP + OGC API（Common、Features、Search、DGGS）+ OpenAPI 3.1                                              |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | 面向 AI 智能体的本地 MCP 服务器                                                                                 |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | 兼容 Nominatim 的即插即用 HTTP API                                                                              |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | 兼容 Photon 的即插即用自动补全 HTTP API                                                                         |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | 兼容 libpostal 的即插即用解析与展开 HTTP API                                                                    |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | 无 React 依赖的 MapLibre GL JS 地理编码控件与 HTTP 适配器                                                       |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | React 探索组件与无头 Hooks                                                                                      |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | 跨数据集地址去重与记录匹配                                                                                      |

## 文档

- [文档与指南](https://mailwoman.post)
- [产品概览](https://mailwoman.post/product)
- [GitHub 仓库](https://github.com/sister-software/mailwoman)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务，详见 [mailwoman.post/license](https://mailwoman.post/license)。
