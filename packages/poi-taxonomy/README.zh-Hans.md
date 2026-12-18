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
