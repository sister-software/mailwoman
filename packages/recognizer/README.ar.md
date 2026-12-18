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
