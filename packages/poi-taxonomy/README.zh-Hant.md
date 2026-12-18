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

# @mailwoman/poi-taxonomy

在 Node 或瀏覽器中，將 `"supermarket"` 或 `"coffee shop"` 等日常地點查詢轉換為標準化的興趣點（POI）類別、Overture Maps 類別 ID、上層類別階層，以及以 Wikidata 為基礎的品牌紀錄。

## 安裝

```sh
npm install @mailwoman/poi-taxonomy
```

## 快速開始

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## 主要 API

- **類別查詢** — `lookupPOICategory(text, locale?)` 結合語系感知的信心分數比對精確詞彙，另提供 `lookupPOICategoryLocaleNormalized()`、`lookupPOICategoryTypo()` 與 `lookupAmbiguousPOIPhrase()`。
- **階層與 Overture 對應** — `getPOICategory()`、`getAllCategories()`、`resolveOvertureCategories()`、`selectDomainParentCategory()`、`selectImmediateParentCategory()` 與 `resolveAggregationCategory()`。
- **品牌解析** — `lookupPOIBrand()`、`resolveBrandName()`、`getBrand(wikidata)` 與 `getAllBrands()`。

## 瀏覽器用法

針對沒有 Node 檔案系統 API 的瀏覽器或邊緣建置套件，請從 `@mailwoman/poi-taxonomy/table` 匯入純工廠函式，並傳入 `@mailwoman/poi-taxonomy/data/*.json` 中附帶的 JSON 資料表：

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## 資料出處

類別對應整合了 [Overture Maps](https://overturemaps.org/) Places 類別分類快照，並結合經整理的同義詞與基礎設施擴充項目。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼共享義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
