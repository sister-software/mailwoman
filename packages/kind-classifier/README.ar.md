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

# @mailwoman/kind-classifier

تصنيف المدخلات الجغرافية حسب نوع الاستعلام قبل تشغيل التحليل الكامل للعناوين. يحدّد العناوين المهيكلة، والرموز البريدية المنفردة، والمناطق المنفردة، والتقاطعات، وصناديق البريد، والمعالم، ونية البحث مع بدائل مرتّبة.

## التثبيت

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## البدء السريع

```ts
import { classifyKindSync } from "@mailwoman/kind-classifier"
import { normalize } from "@mailwoman/normalize"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Pkwy, Mountain View, CA 94043")
const shape = computeQueryShape(input)
const result = classifyKindSync(input, shape)

console.log(result.kind, result.confidence) // "structured_address"
console.log(result.alternatives)
```

## أنواع الاستعلام

| النوع                                   | مثال                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------- |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`                     |
| `postcode_only`                         | `"94043"` أو `"SW1A 1AA"`                                               |
| `locality_only`                         | `"Mountain View"`                                                       |
| `intersection`                          | `"Market St & Van Ness Ave"`                                            |
| `po_box`                                | `"PO Box 12345"`                                                        |
| `landmark`                              | `"Eiffel Tower"`                                                        |
| `near_me`, `route_pair`, `bare_toponym` | مؤشرات النية المكانية والملاحية                                          |
| `poi_query`, `poi_category`             | استعلامات نقاط الاهتمام عند تمرير `poiLexicon` إلى `createKindClassifier` |
| `vague`                                 | نص غير مهيكل ذو إشارة بنيوية منخفضة                                     |

## واجهة برمجة التطبيقات (API)

- `classifyKindSync(input, shape)` — مصنّف متزامن ونقي يُرجع `QueryKindResult` (`kind`, `confidence`, `alternatives`, `intentMarkers`).
- `classifyKind(input, shape, locale?)` — نسخة غير متزامنة تطابق واجهة `RuntimePipelineStages` في `@mailwoman/core`.
- `createKindClassifier({ poiLexicon })` — يبني مصنّفًا يقيّم أيضًا `poi_query` و`poi_category` مقابل بحث عبارات POI مُمرّر دون تضمين قواميس داخل الحزمة.
- يتم تصدير دوال التقييم الفردية (`scoreStructuredAddress`, `scorePostcodeOnly`, `scoreLocalityOnly`, `scoreIntersection`, `scorePoBox`, `scoreLandmark`, `scoreVenueLandmark`, `scoreVague`, `scoreNearMe`, `scoreRoutePair`, `scoreBareToponym`) و`deriveIntentMarkers` للتركيب المخصص.

## روابط ذات صلة

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — يمدّ `computeQueryShape` التصنيفَ بالسمات البنيوية
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — يكتشف الإعدادات الإقليمية للاستعلام
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — يقترح نطاقات العبارات المرشحة
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
