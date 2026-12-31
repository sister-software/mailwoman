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
