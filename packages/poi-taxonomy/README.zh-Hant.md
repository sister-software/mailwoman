<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
