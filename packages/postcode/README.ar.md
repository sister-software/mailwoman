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

# @mailwoman/postcode

التحقق من صياغة الرموز البريدية الدولية، واكتشاف المقاطع، وفحوصات الإكمال الجزئي، وقارئات الرموز البريدية الثنائية دون نسخ (zero-copy). يعمل كل شيء في الذاكرة على السلاسل النصية أو مخازن `Uint8Array` المؤقتة دون أي تبعيات على نظام الملفات.

## التثبيت

```sh
npm install @mailwoman/postcode
```

## البدء السريع

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

تحقق مما إذا كان يمكن إكمال بادئة رمز بريدي جزئية إلى رمز صالح، أو اكتشف مقاطع الرموز البريدية داخل سطر عنوان كامل:

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## الصياغة والانتماء والجغرافيا

يفصل `@mailwoman/postcode` بين ثلاث مسائل مميزة:

- **الصياغة (`acceptPostcode`, `hasPostcodeForm`, `countriesFromPostcodeFormat`, `canComplete`):** تتحقق مما إذا كانت القيمة الكاملة أو الجزئية تطابق قواعد الرمز البريدي لبلد ما (بما في ذلك الصيغ المكتوبة الشائعة مثل US ZIP+4 بدون شرطة). يعيد التنسيق المشترك مثل خمسة أرقام كل بلد مطابق.
- **الانتماء (`PostcodeBinaryLookup`, `RangePostcodeBinaryLookup`, `PostcodePrefixIndexLookup`):** يقرأ ملفات `PCB1` الثنائية المدمجة للرموز الدقيقة وفهارس البادئات `PFX1` من `Uint8Array` أو نطاق بايت HTTP للتحقق من الرموز المخصصة دون تحميل جدول تجزئة في JavaScript.
- **الجغرافيا (`subregionsForPostcode`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality`):** يربط البادئات بالمناطق الفرعية ويكشف عن مستويات الدقة المقاسة للرموز البريدية (مستوى الوحدة مقابل مستوى المنطقة).

## التصديرات الفرعية

| المسار الفرعي                                | التصديرات الرئيسية                                                                                                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | عائلة قواعد `postal`، `postalCandidates`, `acceptingCountries`, `splitPrintedPostcode`                                                                                                                                       |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape` (يدمج متعرّفَي `structure` و`postal`)                                                                                                                                                                      |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`, `serializePostcodeBinary`، مجمّعات قطاعات GB                                                                                                                                                          |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## حزم ذات صلة

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — محرك قواعد WebAssembly الذي يشغّل `postal` و`computeQueryShape`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — تنسيق العناوين لكل بلد والجداول البريدية
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — محلّل شجرة العناوين الذي يطبّق اتساق الرموز البريدية
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
