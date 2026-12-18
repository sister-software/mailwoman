<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-1d40bc?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

<div dir="rtl">

# @mailwoman/poi-taxonomy

حوّل استعلامات الأماكن اليومية مثل `"supermarket"` أو `"coffee shop"` إلى فئات معيارية لنقاط الاهتمام، ومعرّفات فئات Overture Maps، والتسلسلات الهرمية العليا، وسجلات العلامات التجارية المدعومة بـ Wikidata — في Node أو في المتصفح.

## التثبيت

```sh
npm install @mailwoman/poi-taxonomy
```

## البدء السريع

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## واجهات البرمجة الرئيسية

- **البحث عن الفئات** — تطابق دالة `lookupPOICategory(text, locale?)` العبارات الدقيقة مع تقييم ثقة يراعي اللغة والمنطقة، إلى جانب `lookupPOICategoryLocaleNormalized()` و`lookupPOICategoryTypo()` و`lookupAmbiguousPOIPhrase()`.
- **التسلسل الهرمي وربط Overture** — `getPOICategory()` و`getAllCategories()` و`resolveOvertureCategories()` و`selectDomainParentCategory()` و`selectImmediateParentCategory()` و`resolveAggregationCategory()`.
- **تحديد العلامات التجارية** — `lookupPOIBrand()` و`resolveBrandName()` و`getBrand(wikidata)` و`getAllBrands()`.

## الاستخدام في المتصفح

لحِزم المتصفح أو بيئات edge التي تفتقر إلى واجهات نظام الملفات في Node، استورد دوال الإنشاء الخالصة من `@mailwoman/poi-taxonomy/table` ومرّر جداول JSON المضمّنة من `@mailwoman/poi-taxonomy/data/*.json`:

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## إسناد البيانات

تدمج تعيينات الفئات لقطة تصنيف فئات الأماكن من [Overture Maps](https://overturemaps.org/) مقترنةً بمرادفات منسّقة وامتدادات للبنية التحتية.

## الترخيص

مرخّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشفرة المصدرية الخاصة بـ AGPL — انظر [mailwoman.post/license](https://mailwoman.post/license).

</div>
