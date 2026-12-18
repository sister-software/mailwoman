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
