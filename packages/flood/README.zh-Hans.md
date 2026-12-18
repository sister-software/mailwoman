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

# @mailwoman/flood

以建筑物屋顶级精度查询英国环境署（Environment Agency）英格兰地区规划洪水地图（Flood Map for Planning）的分区指定。该包提供基于未简化官方多边形的快速 H3 索引 SQLite 读取器，以及 `flood.db` 的构建流水线。

## 安装

```sh
npm install @mailwoman/flood
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## 查询结果

读取器严格区分已指定区域、已指定无分区以及未覆盖区域：

| 类型                 | 含义                                                                   |
| -------------------- | ---------------------------------------------------------------------- |
| `designated`         | 环境署在该坐标指定了 `FZ2` 或 `FZ3`，并已基于未简化多边形环完成验证。  |
| `designated_absence` | 该点位于英格兰已测绘范围内，但不在 `FZ2` 和 `FZ3` 内（Flood Zone 1）。 |
| `unknown`            | 该点位于英格兰覆盖范围之外（例如威尔士、苏格兰或北爱尔兰）。           |

每条结果均反映官方地图上的分区信息，而非针对单个房产的风险评估。Flood Zone 1 不对地表水、地下水、排水管网故障或防洪设施后方的剩余风险作任何说明。每条结果均在 `reading.limits` 中附带官方声明的限制说明。

## 构建数据库

先安装一次英国 OSTN15 基准网格，确保 OSGB36 到 WGS84 的重投影保持米级精度，然后通过 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 针对环境署的 OGC API Features 服务构建并验证数据库：

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## 数据署名

Flood Map for Planning 数据和英国国家统计局（Office for National Statistics）英格兰边界依据 Open Government Licence v3.0 发布。对 `flood.db` 结果的任何再分发或公开展示都必须包含以下两项署名声明：

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
