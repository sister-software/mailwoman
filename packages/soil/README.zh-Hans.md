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

# @mailwoman/soil

在任意美国坐标处查询 USDA NRCS SSURGO 土壤土地利用能力分布。本软件包提供基于 H3 索引的 SQLite 读取器和 `soil.db` 构建管线，完整保留多组分土壤混合比例、调查日期和显式缺失状态。

## 安装

```sh
npm install @mailwoman/soil
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## 功能特性

- **按面积加权的能力分布：** 大多数 SSURGO 制图单元包含多个土壤组分。每个 9 级分辨率的 H3 单元都会存储 `classShares`、`topClass`、`topClassShare`、`otherShare` 和 `mappedShare`，使调用方始终清楚该单元中有多少比例支持主要类别。
- **五种明确的读取状态：** 将被评定为不适宜耕作的土地（`classShares` 中的 `"8"` 级）与 `unratedShare`、`notRateableShare`（水体和岩石）、`noDataShare`（`NOTCOM`/`NOTPUB`）以及调查覆盖范围之外的 `unknown` 区分开来。
- **双日期调查来源信息：** 按调查区记录 NRCS 的年度表格刷新日期（`saverest`）以及底层实地调查日期（`surveySourceDate`）、标题和制图比例尺。
- **原样保留条件性农田词汇：** 完整保留 NRCS 农田分类字符串，并搭配 `FarmlandScope`（`farmlandScope`）区分国家定义的优质农田与州级及地方指定。
- **明确的产品限制说明：** 每次读取都会在 `reading.limits` 中包含 NRCS 仅限规划用途的提示，因为 SSURGO 数据不能替代现场土壤检测。

## 构建数据库

使用 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 针对 USDA Soil Data Access 构建并验证单个调查区或整个州的数据：

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## 数据归属

土壤调查数据是由美国农业部自然资源保护局（U.S. Department of Agriculture, Natural Resources Conservation Service，USDA NRCS SSURGO）发布的公共信息。每个构建完成的数据库都会在 `layer_manifest.attribution` 中保存该机构要求的署名声明：

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
