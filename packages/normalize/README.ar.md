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

# @mailwoman/normalize

تطبيع نصّي حتمي للعناوين البريدية. ينظّف صيغ Unicode وعلامات الترقيم وأحرف CJK والمسافات بعد الفواصل والمسافات البيضاء مع الحفاظ على خريطة إزاحة `offsetMap` دقيقة تعيد الإحالة إلى السلسلة الأصلية.

## التثبيت

```sh
npm install @mailwoman/normalize
```

## بداية سريعة

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

يُحدِّث كل تحويل خريطة `offsetMap` بحيث تبلغ أدوات التقطيع والمحلّلات اللاحقة دائمًا عن المواضع ضمن النص الأصلي الذي مرّره المستدعي.

## التحويلات

تؤلّف `normalize(raw, opts?)` مراحل نقية وحتمية بالترتيب:

| المرحلة                                 | الافتراضي | ما تقوم به                                                                               |
| --------------------------------------- | -------- | ---------------------------------------------------------------------------------------- |
| Unicode NFC (`applyNFC`)                | مفعّل     | التركيب القياسي لـ Unicode (يعطّله `skipNFC: true`)                                       |
| تطبيع CJK (`applyCjkNormalization`)     | مفعّل     | يحوّل أحرف ASCII كاملة العرض والمسافات الأيديوغرافية ويعالج العلامة البريدية اليابانية `〒` |
| علامات الترقيم (`applyPunctuation`)      | مفعّل     | يطبّع علامات الاقتباس الذكية والشرطات مع الحفاظ على الفواصل العليا                          |
| مسافات الفواصل                          | مفعّل     | يُدرج مسافة بعد الفاصلة الملتصقة مباشرةً بالنص                                             |
| المسافات البيضاء (`collapseWhitespace`) | مفعّل     | يدمج المسافات المتكررة وعلامات الجدولة والمسافات غير القابلة للكسر ويزيل مسافات الأطراف    |
| توسيع الاختصارات (`expandAbbreviations`) | اختياري  | يوسّع اختصارات الشوارع والاتجاهات القياسية عند تفعيل `expandAbbreviations: true`           |
| توحيد حالة الأحرف                        | اختياري  | يطبّق التحويل إلى الأحرف الصغيرة المراعي للإعدادات المحلية عند تفعيل `caseFold: true`       |

يمكنك أيضًا استيراد التحويلات الفردية (`applyNFC` و`applyCjkNormalization` و`applyPunctuation` و`collapseWhitespace` و`expandAbbreviations`) وأدوات الإزاحة (`composeMaps` و`identityMap`) مباشرةً من `@mailwoman/normalize`.

## حزم ذات صلة

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — الشكل البنيوي للاستعلام وتحليل الرموز البريدية
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — منسّق مسار التشغيل المرحلي
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
