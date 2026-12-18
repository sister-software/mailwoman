<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/spatial

TypeScript 向けの地理空間演算、座標パース、空間グリッドコーデックパッケージです。大円距離の計算、H3 による座標インデックス化、日本の Ouranos Spatial ID v1.2 3D ボクセルのエンコード、そして座標文字列・Plus Codes・DIGIPIN のパースを 1 つのパッケージで提供します。

## インストール

```sh
npm install @mailwoman/spatial
```

## クイックスタート

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## 主な機能

| 分野                   | エクスポート                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **距離とジオメトリ**   | `haversine`、`greatCircleDistance`、`GeoPoint`、`GeoBoundingBox`、線分・リングエッジ距離ヘルパー                                |
| **地点認識**           | 10 進度、DMS、`geo:` URI、Plus Codes、H3、ジオハッシュ、DIGIPIN、Spatial ID に対応する `pointFromText` と `recognizePointQuery` |
| **H3 インデックス**    | `@sister.software/h3` 上の `GeoPoint.toH3Cell`、`shortenH3Cell`、`expandH3Cell`、`shortCellToPoint`、ポリゴンセルヘルパー       |
| **Spatial ID v1.2**    | `parseSpatialID`、`encodeSpatialID`、`decodeSpatialID`、`spatialIDBounds`、`spatialIDParent`、`spatialIDChildren`               |
| **グリッドコーデック** | H3、Open Location Code（`decodePlusCode`）、DIGIPIN、Spatial ID を横断する `SpatialGridCodec` インターフェース                  |
| **座標系**             | OSGB36 変換（`@mailwoman/spatial/osgb36`）、Well-Known Text/Binary ヘルパー、GeoJSON ユーティリティ                             |

## Spatial ID v1.2 と 3D ボクセル

`@mailwoman/spatial/spatial-id` は、日本の IPA Ouranos Spatial ID v1.2（標準 Web メルカトルの `z/f/x/y` および極横メルカトルの `-z/f/x/y`）を純粋な算術演算で実装しています。

- `decodeSpatialID(code)` は WGS 84 水平境界（`[west, south, east, north]`）と垂直方向の `altitudeBoundsM`（ジオイド高を基準としたメートル単位の `[minHeight, maxHeight]`）を返し、3D Tiles のバウンディング領域としてそのまま利用できます。
- `spatialIDParent` と `spatialIDChildren` は、座標を再投影することなく 8 ボクセルの八分木階層を直接たどります。

## 関連パッケージ

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — `recognizePointQuery` を支える文法エンジン
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — ISO 国コードおよび郵便参照テーブル
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 住所ツリーリゾルバー
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されています。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
