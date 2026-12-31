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

# @mailwoman/entity-resolution

利用解析后的坐标与结构化标识符，对杂乱的联系人和机构数据集进行去重与关联。导入表格行，使用经校准的评分器运行完整的分块、评分与聚类流水线，并将规范实体导出为 GeoJSON 或交互式地图。

## 安装

```sh
npm install @mailwoman/entity-resolution
```

## 快速开始

```ts
import { ingestRows, resolveEntities, toGeoJSON } from "@mailwoman/entity-resolution"

const records = await ingestRows(
	rows,
	{ organization: "Provider Name", address: ["Street Address", "City", "State", "ZIP"] },
	{ geocodeAddress }
)

const { entities, candidatePairs, droppedBlocks } = resolveEntities(records)
const featureCollection = toGeoJSON(entities)
```

将 `geocodeAddress` 传入 `ingestRows()`，以便在分块执行前附加坐标。`resolveEntities()` 同步运行，并在使用 `toGeoJSON()` 导出时跳过未地理编码的实体。

## 流水线默认配置

- **地理优先分块** — 结合相邻扩展的空间网格单元以及规范的地址、电话和电子邮件键。
- **校准评分** — 默认内置并启用预训练的梯度提升树模型（`DEDUP_GBT_MODEL`）及其推荐 logit 阈值（`DEDUP_GBT_META.recommendedThreshold`），同时支持无标签 Fellegi-Sunter EM 与词频加权。
- **聚类与导出** — 支持单链接或平均链接聚类、跨数据集 `reconcile()`、`toGeoJSON()`，以及通过 `toMapHTML()` 生成独立的 MapLibre HTML。

## CLI 用法

通过 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 运行实体解析：

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

如需更底层的构建模块，请参阅[记录匹配指南](https://mailwoman.post/guides/match-records)、[`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match)、[`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) 和 [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id)。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
