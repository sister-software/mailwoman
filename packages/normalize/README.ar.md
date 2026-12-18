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
