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
