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
