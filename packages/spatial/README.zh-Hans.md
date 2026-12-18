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

# @mailwoman/spatial

面向 TypeScript 的地理空间数学、坐标解析与空间网格编解码器。在一个包中完成大圆距离计算、H3 坐标索引、日本 Ouranos Spatial ID v1.2 三维体素编码，以及坐标字符串、Plus Codes 和 DIGIPIN 解析。

## 安装

```sh
npm install @mailwoman/spatial
```

## 快速开始

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## 核心功能

| 领域                | 导出内容                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **距离与几何**      | `haversine`、`greatCircleDistance`、`GeoPoint`、`GeoBoundingBox`、线段与环边距离辅助函数                                 |
| **点位识别**        | `pointFromText` 与 `recognizePointQuery`，支持十进制度、DMS、`geo:` URI、Plus Codes、H3、geohash、DIGIPIN 与 Spatial ID  |
| **H3 索引**         | `GeoPoint.toH3Cell`、`shortenH3Cell`、`expandH3Cell`、`shortCellToPoint` 以及基于 `@sister.software/h3` 的多边形网格工具 |
| **Spatial ID v1.2** | `parseSpatialID`、`encodeSpatialID`、`decodeSpatialID`、`spatialIDBounds`、`spatialIDParent` 与 `spatialIDChildren`      |
| **网格编解码**      | 覆盖 H3、Open Location Code（`decodePlusCode`）、DIGIPIN 与 Spatial ID 的 `SpatialGridCodec` 接口                        |
| **坐标系统**        | OSGB36 转换（`@mailwoman/spatial/osgb36`）、Well-Known Text/Binary 辅助工具与 GeoJSON 工具函数                           |

## Spatial ID v1.2 与 3D 体素

`@mailwoman/spatial/spatial-id` 以纯算术方式实现了日本 IPA Ouranos Spatial ID v1.2（标准 Web Mercator 的 `z/f/x/y` 与极地横轴墨卡托的 `-z/f/x/y`）。

- `decodeSpatialID(code)` 返回 WGS 84 水平边界（`[west, south, east, north]`）和垂直边界 `altitudeBoundsM`（大地水准面以上 `[minHeight, maxHeight]`，单位为米），可直接用于 3D Tiles 包围区域。
- `spatialIDParent` 与 `spatialIDChildren` 无需重新投影坐标即可直接遍历 8 体素八叉树层级。

## 相关包

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — `recognizePointQuery` 背后的语法引擎
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — ISO 国家/地区代码与邮政参考表
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 地址树解析器
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
