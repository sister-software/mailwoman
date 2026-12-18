<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-active.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
