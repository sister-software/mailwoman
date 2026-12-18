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

# @mailwoman/poi-taxonomy

在 Node 或浏览器中，将 `"supermarket"` 或 `"coffee shop"` 等日常地点查询转换为规范的兴趣点（POI）类别、Overture Maps 类别 ID、上级类别层级以及由 Wikidata 支持的品牌记录。

## 安装

```sh
npm install @mailwoman/poi-taxonomy
```

## 快速开始

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## 核心 API

- **类别查询** — `lookupPOICategory(text, locale?)` 通过区域感知的置信度评分匹配精确短语，同时提供 `lookupPOICategoryLocaleNormalized()`、`lookupPOICategoryTypo()` 和 `lookupAmbiguousPOIPhrase()`。
- **层级与 Overture 映射** — `getPOICategory()`、`getAllCategories()`、`resolveOvertureCategories()`、`selectDomainParentCategory()`、`selectImmediateParentCategory()` 和 `resolveAggregationCategory()`。
- **品牌解析** — `lookupPOIBrand()`、`resolveBrandName()`、`getBrand(wikidata)` 和 `getAllBrands()`。

## 浏览器用法

对于没有 Node 文件系统 API 的浏览器或边缘构建包，请从 `@mailwoman/poi-taxonomy/table` 导入纯工厂函数，并传入 `@mailwoman/poi-taxonomy/data/*.json` 中附带的 JSON 数据表：

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## 数据归属

类别映射整合了 [Overture Maps](https://overturemaps.org/) Places 类别分类快照，并结合了人工整理的同义词与基础设施扩展。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
