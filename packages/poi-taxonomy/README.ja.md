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

# @mailwoman/poi-taxonomy

`"supermarket"` や `"coffee shop"` といった日常的な場所クエリを、標準的な POI カテゴリ、Overture Maps カテゴリ ID、親カテゴリ階層、および Wikidata ベースのブランドレコードへ変換します — Node でもブラウザーでも動作します。

## インストール

```sh
npm install @mailwoman/poi-taxonomy
```

## クイックスタート

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## 主な API

- **カテゴリ検索** — `lookupPOICategory(text, locale?)` はロケールを考慮した信頼度スコア付きで完全一致語句を照合し、あわせて `lookupPOICategoryLocaleNormalized()`、`lookupPOICategoryTypo()`、`lookupAmbiguousPOIPhrase()` を提供します。
- **階層と Overture マッピング** — `getPOICategory()`、`getAllCategories()`、`resolveOvertureCategories()`、`selectDomainParentCategory()`、`selectImmediateParentCategory()`、`resolveAggregationCategory()`。
- **ブランド解決** — `lookupPOIBrand()`、`resolveBrandName()`、`getBrand(wikidata)`、`getAllBrands()`。

## ブラウザーでの利用

Node のファイルシステム API を持たないブラウザーやエッジ向けバンドルでは、`@mailwoman/poi-taxonomy/table` から純粋なファクトリ関数をインポートし、`@mailwoman/poi-taxonomy/data/*.json` に同梱された JSON テーブルを渡してください。

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## データの出典

カテゴリマッピングには [Overture Maps](https://overturemaps.org/) Places のカテゴリ分類スナップショットに、キュレーション済みの同義語とインフラ拡張を組み合わせています。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
