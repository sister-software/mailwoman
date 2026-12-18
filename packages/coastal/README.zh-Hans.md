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

# @mailwoman/coastal

在选定的管理情景、时间跨度与气候变化裕度下，按任意坐标查询英格兰 Environment Agency 的 National Coastal Erosion Risk Mapping (NCERM) 数据。本包提供基于 H3 索引的高速 SQLite 读取器及 `coastal-england.db` 的构建流水线。

## 安装

```sh
npm install @mailwoman/coastal
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## 读数与情景

每次查询都需要提供情景键，并返回 `designated` 或 `unknown`。未识别的情景键会抛出错误，避免拼写错误被误当作空结果。

| 类型         | 含义                                                 |
| ------------ | ---------------------------------------------------- |
| `designated` | 所请求情景下至少有一个官方侵蚀多边形包含该坐标。     |
| `unknown`    | 该情景下没有侵蚀多边形包含该点。此读数绝不代表安全。 |

NCERM 未发布已制图范围边界，因此该图层不包含 `designated_absence` 读数。位于所有多边形之外的坐标可能在内陆，也可能位于未制图的海岸线上。

十二种情景涵盖三个维度，键名不含 `NCERM_` 前缀（例如 `NFI_2055_0CC` 或 `SMP_2105_95CC`，其中 `DEFAULT_NCERM_SCENARIO` 设为 `NFI_2055_0CC`）：

| 维度     | 取值                                                                            |
| -------- | ------------------------------------------------------------------------------- |
| 管理情景 | `NFI`（无未来干预）或 `SMP`（已落实 Shoreline Management Plans）                |
| 时间跨度 | `2055`（中期）或 `2105`（长期）                                                 |
| 气候裕度 | `0CC`（当前气候）、`70CC`（UKCP18 RCP8.5 第 70 百分位）、`95CC`（第 95 百分位） |

地基不稳定性多边形描述另一种独立灾害，存放在单独的表中，仅通过 `groundInstabilityAt(latitude, longitude)` 对外提供。

## 构建数据库

先安装一次英国 OSTN15 基准网格，以确保 OSGB36 到 WGS84 的重投影保持米级精度，随后使用 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 构建并对照 Environment Agency 的 OGC API Features 服务进行校验：

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## 数据署名

英格兰 NCERM 数据依据 Open Government Licence v3.0 发布。任何对 `coastal-england.db` 结果的再分发或公开展示都必须包含以下署名信息：

> © Environment Agency copyright and/or database right 2025. All rights reserved.

Environment Agency 声明 NCERM 数据无法提供单个房产的详细信息，也不对洪水风险作出任何陈述。每次读数均在 `reading.limits` 中附带官方机构的产品限制说明。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源码共享义务——请参阅 [mailwoman.post/license](https://mailwoman.post/license)。
