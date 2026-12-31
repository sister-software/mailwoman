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

# @mailwoman/nuts-lookup

在数毫秒内离线将欧盟范围内的任意经纬度解析为 Eurostat NUTS 统计区域层级（1、2、3 级）。基于本地 `node:sqlite` 数据库执行点在多边形内查询，并可直接接入 [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations)。

## 安装

```sh
npm install @mailwoman/nuts-lookup
```

## 快速开始

从 [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco) NUTS GeoJSON 文件构建 SQLite 查询数据库，然后通过 CLI 或 Node 查询：

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

由于 NUTS 代码按前缀嵌套（`DE3` → `DE30` → `DE300`），`explore()` 会定位最深层的包含多边形并自动推导出上级层级。超出欧盟 NUTS 覆盖范围的坐标将返回 `null`。

## 数据归属

基于 Eurostat GISCO NUTS 边界文件构建（行政边界版权归 © EuroGeographics 所有）。本软件包不包含任何边界数据，请使用 Eurostat 提供的 GeoJSON 下载文件构建数据库。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
