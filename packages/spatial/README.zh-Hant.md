<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/spatial

適用於 TypeScript 的地理空間數學、座標解析與空間網格編解碼器。在單一套件中計算大圓距離、以 H3 索引座標、編碼日本 Ouranos Spatial ID v1.2 3D 體素，並解析座標字串、Plus Codes 與 DIGIPIN。

## 安裝

```sh
npm install @mailwoman/spatial
```

## 快速開始

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## 功能總覽

| 領域                | 匯出項目                                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **距離與幾何**      | `haversine`、`greatCircleDistance`、`GeoPoint`、`GeoBoundingBox`、線段與環邊距離輔助函式                                   |
| **點位辨識**        | `pointFromText` 與 `recognizePointQuery`，支援十進位、DMS、`geo:` URI、Plus Codes、H3、geohash、DIGIPIN 與 Spatial ID      |
| **H3 索引**         | `GeoPoint.toH3Cell`、`shortenH3Cell`、`expandH3Cell`、`shortCellToPoint` 以及建構於 `@sister.software/h3` 的多邊形格點工具 |
| **Spatial ID v1.2** | `parseSpatialID`、`encodeSpatialID`、`decodeSpatialID`、`spatialIDBounds`、`spatialIDParent` 與 `spatialIDChildren`        |
| **網格編解碼**      | 涵蓋 H3、Open Location Code（`decodePlusCode`）、DIGIPIN 與 Spatial ID 的 `SpatialGridCodec` 介面                          |
| **座標系統**        | OSGB36 轉換（`@mailwoman/spatial/osgb36`）、Well-Known Text/Binary 輔助函式與 GeoJSON 工具                                 |

## Spatial ID v1.2 與 3D 體素

`@mailwoman/spatial/spatial-id` 以純算術實作日本 IPA Ouranos Spatial ID v1.2（標準 Web Mercator 的 `z/f/x/y` 與極地橫麥卡托的 `-z/f/x/y`）。

- `decodeSpatialID(code)` 回傳 WGS 84 水平邊界（`[west, south, east, north]`）與垂直 `altitudeBoundsM`（大地水準面以上 `[minHeight, maxHeight]`，單位為公尺），可直接用於 3D Tiles 邊界區域。
- `spatialIDParent` 與 `spatialIDChildren` 無須重新投影座標即可直接走訪 8 體素八元樹階層。

## 相關套件

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — `recognizePointQuery` 背後的語法引擎
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — ISO 國家／地區代碼與郵政參考表
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 地址樹解析器
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼分享義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
