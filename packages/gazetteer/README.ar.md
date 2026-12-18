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

# @mailwoman/gazetteer

اقرأ سجلات Who's On First (WOF)، وقارن دقة أنواع الأماكن، وتنقل عبر التسلسلات الإدارية متعددة الفروع، وابنِ الطبقات الجغرافية التي تشغل أداة الترميز الجغرافي في Mailwoman.

لاستعلامات الأماكن في SQLite وقت التشغيل، راجع [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite). ولحسم مقاطع العناوين، راجع [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver).

## التثبيت

```sh
npm install @mailwoman/gazetteer
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البدء السريع

### مقارنة أنواع الأماكن

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

تشير رتب التحديد الأعلى إلى وحدات جغرافية أدق. تعيد كلتا الدالتين المساعدتين للمقارنة `null` عندما يكون أي من نوعي المكان غير مصنف.

### قراءة سجل WOF محلي

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

يتم تصدير `pluckPlacetypeSpec` وأنواع السجلات الأساسية (`WOFFeature` و`WOFProperties` و`ParsedWOFPlacetype`) من جذر الحزمة وكذلك من `@mailwoman/gazetteer/whosonfirst/placetypes/admin`.

### التنقل عبر التسلسلات الهرمية متعددة الفروع

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## بناء قواعد بيانات المعجم الجغرافي

تُتاح مسارات البناء ضمن `@mailwoman/gazetteer/tools/*` عبر أداة سطر الأوامر [`mailwoman`](https://www.npmjs.com/package/mailwoman):

| الأمر                                  | الغرض                                                                                               |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `mailwoman gazetteer inspect sync`    | استنساخ مستودعات بيانات Who's On First أو تحديثها تحت الجذر المُعدّ.                                  |
| `mailwoman gazetteer build admin`     | استيعاب البيانات الإدارية من WOF وOverture وGeoNames وإثراؤها وفهرستها والتحقق منها.                 |
| `mailwoman gazetteer build candidate` | بناء قاعدة بيانات المرشحين من الطبقات الإدارية والتكميلية.                                           |
| `mailwoman gazetteer build fts`       | بناء فهارس البحث النصي الكامل في SQLite.                                                            |
| `mailwoman gazetteer build fst`       | بناء فهارس أسماء مدمجة بأوتوماتا محدودة الحالات FST v7 (الصيغتان الكاملة والمختصرة لفك التشفير فقط). |
| `mailwoman gazetteer verify`          | التحقق من قاعدة بيانات معجم جغرافي مبنية وفق فحوصات البيان والبنية.                                 |

اضبط `MAILWOMAN_DATA_ROOT` لتحديد مكان حفظ قواعد البيانات المبنية.

## إسناد البيانات

توزّع هذه الحزمة شيفرة برمجية فقط. تجمع قواعد بيانات المعجم الجغرافي المبنية مجموعات بيانات مفتوحة المصدر تشمل Who's On First وGeoNames وOverture Maps، ولكل منها متطلبات الترخيص والإسناد الخاصة بها والمسجلة في `layer_manifest` داخل كل قاعدة بيانات.

## الحزم ذات الصلة

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) يحسم مقاطع العناوين المحلَّلة مقابل مرشحي المعجم الجغرافي.
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) يستعلم من قواعد بيانات الأماكن SQLite في Node.js.
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) يوفر واجهة SQLite الخلفية للمتصفح.
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) يوفر البيانات المرجعية للدول واتفاقيات تنسيق العناوين.

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
