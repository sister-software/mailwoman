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

# @mailwoman/bdc

按普查区块或 H3 网格查询 FCC Broadband Data Collection (BDC) 可用性申报数据，检查运营商速率档位，并将申报记录与物理电信基础设施证据相结合。

## 安装

```sh
npm install @mailwoman/bdc
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## 功能特性

- **区块申报汇总（`filingLandscape`、`geoidCellResolver`）：** 按技术代码与下载速率分桶（`under-25`、`25-100`、`100-1000`、`gigabit`）统计不同运营商的区块数量，同时将已调查区块与未调查区域区分开。
- **宽带声明证据（`plausibilityCheck`、`nearestInfrastructure`）：** 将 BDC 申报汇总与最近的 k 个电信基础设施 POI（`telecom_exchange`、`telecom_cabinet`、`data_center`、`tower_comms`）结合，在缺乏调查数据时返回弃权结果。
- **Dossier 集成（`bdcLayerReadings`、`bdcTechnologyLayer`）：** 将区块级有线电视和光纤申报转换为带日期的图层读数，供 [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier) 使用。
- **带类型的 FCC 技术定义：** 导出 `BroadbandTechnologyCode`、`BroadbandTechnologyCategory` 以及涵盖 DSL、有线、光纤、固定无线与卫星代码的类别查询辅助函数。
- **数据库构建 SDK（`@mailwoman/bdc/sdk/*`）：** 拉取、解析并导入 FCC 可用性 CSV，生成按 15 位普查区块 GEOID 和 H3 网格索引的只读封装 `bdc.db` SQLite 图层。

## CostQuest Fabric 边界

FCC BDC Fabric（将 Broadband Serviceable Location 的 `location_id` 映射到建筑屋顶点和地块）由 CostQuest Associates 授权许可。本包从不导入、分发或派生来自 Fabric 的任何数据。每个存储的 `location_id` 仅保留为不透明的关联键，已获 Fabric 许可的用户可自行将其与自有副本关联，而所有内置空间索引均在普查区块和 H3 粒度上运行。

## 数据署名

公开的 FCC Broadband Data Collection 可用性申报数据为美国政府（Federal Communications Commission）的作品。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源码共享义务——请参阅 [mailwoman.post/license](https://mailwoman.post/license)。
