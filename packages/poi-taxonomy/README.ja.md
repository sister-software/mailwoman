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
