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

# @mailwoman/recognizer

محرّك قواعد تصريحي يعمل بـ WebAssembly يتعرف على الصيغ الجغرافية المهيكلة داخل النصوص الحرة. يكتشف الإحداثيات ورموز الشبكات ومعرّفات الأماكن ومسارات الطرق السريعة والحقول البنيوية ونية الاستعلام باستخدام آلات حالات مُجمَّعة وحمولات مُحقَّقة ومُحدَّدة الأنواع.

استورد فقط عائلات القواعد التي يحتاجها تطبيقك لإبقاء حجم الحزمة صغيرًا. يعمل التعرف بشكل متزامن منذ الاستدعاء الأول دون أي إعداد مسبق، ويُحوَّل تلقائيًا إلى استيرادات `.wasm` ثابتة على Cloudflare Workers (`workerd`).

## التثبيت

```sh
npm install @mailwoman/recognizer
```

## بداية سريعة

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## عائلات القواعد

تتوفّر كل عائلة عبر مسار فرعي مستقل مع آلات حالات مُجمَّعة وتعريفات TypeScript للحمولات:

| المسار الفرعي                       | يتعرّف على                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | الأزواج العشرية، أزواج DMS، الأزواج المُوسَمة، عناوين `geo:` URI، ومقاطع إحداثيات الخرائط                   |
| `@mailwoman/recognizer/spatial`     | Open Location Codes (Plus Codes) وDIGIPIN وJapan Ouranos Spatial ID v1.2 وكائنات GeoJSON                |
| `@mailwoman/recognizer/identifiers` | فهارس خلايا H3 ورموز geohash ذات البادئة ومعرّفات Who's On First ومعرّفات Census GEOID ومراجع GNIS         |
| `@mailwoman/recognizer/route`       | تسميات الطرق السريعة والمسارات الخاصة بكل بلد عبر تسعة أنظمة عنونة                                      |
| `@mailwoman/recognizer/structure`   | فئات الأحرف وتكوين أنظمة الكتابة وفئات الرموز والمقاطع واختصارات المناطق                                 |
| `@mailwoman/recognizer/intent`      | الروابط المكانية (`coffee near me`) ومحدّدات الأماكن ومخارج الطرق ونية الجدوى (TypeScript خالص بدون WASM) |

## التهيئة والتتبع

- **الإعداد الافتراضي دون تهيئة:** لا ينفّذ استيراد `@mailwoman/recognizer` أي عمل على WebAssembly. يقوم أول استدعاء لـ `recognize()` بإنشاء مثيل المحرّك المدمج بشكل متزامن.
- **التحميل المسبق الصريح (`init`):** استدعِ `await init()` عندما تريد تحميل الملف الثنائي مسبقًا بشكل غير متزامن أو تمرير `WebAssembly.Module` مخصص في البيئات التي تقيّد التجميع المتزامن.
- **التشخيص وفحوصات البادئة:** مرّر `{ trace: true }` إلى `recognize()` لفحص خطوات آلة الحالات وحالات رفض التحقق، أو استدعِ `prefixStatus()` لاختبار المطابقات الجزئية.

## حزم ذات صلة

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — عائلة قواعد الرموز البريدية الدولية و`computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — حسابات الإحداثيات ومفكّكات الشبكات المبنية على نتائج التعرف هذه
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
