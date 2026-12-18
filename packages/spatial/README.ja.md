<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
