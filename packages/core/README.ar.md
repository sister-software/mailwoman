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

# @mailwoman/core

العمود الفقري لوقت التشغيل في محلل العناوين [Mailwoman](https://mailwoman.post). يوفّر منسّق خط المعالجة متعدد المراحل، ومفكّك BIO إلى شجرة، وأدوات التسلسل، وأوليات التجزئة إلى رموز، وحل مسارات جذور البيانات.

تثبّت معظم التطبيقات الحزمة الرئيسية [`mailwoman`](https://www.npmjs.com/package/mailwoman) مباشرة. استخدم `@mailwoman/core` عندما تركّب خطوط تحليل مخصصة أو تبني أدوات حول قيم `AddressTree` المفكّكة.

## التثبيت

```sh
npm install @mailwoman/core
```

## البدء السريع

فكّ ترميز رموز BIO الموسومة إلى بنية `AddressTree` منظّمة ثم حوّلها إلى JSON:

```ts
import { buildAddressTree, decodeAsJSON } from "@mailwoman/core/decoder"

const tree = buildAddressTree("1600 Amphitheatre Pkwy, Mountain View, CA 94043", [
	{ piece: "1600", label: "B-house_number", start: 0, end: 4, confidence: 0.99 },
	{ piece: "Amphitheatre", label: "B-street", start: 5, end: 17, confidence: 0.98 },
	{ piece: "Pkwy", label: "I-street", start: 18, end: 22, confidence: 0.97 },
	{ piece: "Mountain", label: "B-locality", start: 24, end: 32, confidence: 0.99 },
	{ piece: "View", label: "I-locality", start: 33, end: 37, confidence: 0.99 },
	{ piece: "CA", label: "B-region", start: 39, end: 41, confidence: 0.99 },
	{ piece: "94043", label: "B-postcode", start: 42, end: 47, confidence: 0.99 },
])

console.log(decodeAsJSON(tree))
```

ركّب مراحل وقت التشغيل الخاصة بك باستخدام `runPipeline`:

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## التصديرات الفرعية

| المسار الفرعي                  | الغرض                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline` ومشغّلات المراحل و`RequestContext` وتتبع الأعطال وأنواع خط المعالجة                          |
| `@mailwoman/core/decoder`      | `buildAddressTree` و`decodeAsJSON` و`decodeAsTuples` و`decodeAsXML` و`createCalibrator` و`validateTree` |
| `@mailwoman/core/tokenization` | `Span` و`Graph` و`TextFragment` ومساعدات تطبيع المقاطع                                                  |
| `@mailwoman/core/resolver`     | `ResolverBackend` و`ResolveOpts` و`ResolvedPlace` ومرمّزات معرّفات الأماكن                                 |
| `@mailwoman/core/data-root`    | منشئات مسارات واعية بالبيئة لجذور البيانات وذاكرة التخزين المؤقت والملفات المؤقتة                       |
| `@mailwoman/core/layers`       | مخططات بيانات الطبقات المكانية ومساعدات تتبع المصدر                                                     |
| `@mailwoman/core/types`        | `Classification` و`ClassificationsMatchMap` وأنواع المطابقة المشتركة                                    |

## جذور البيانات

يفصل `@mailwoman/core/data-root` البيانات إلى أربعة جذور حتى تبقى عمليات البناء وذاكرات التخزين المؤقت واللقطات معزولة:

| النوع         | متغير البيئة           | الدور                                                             |
| ------------- | ---------------------- | ----------------------------------------------------------------- |
| مؤقت          | `MAILWOMAN_TEMP_ROOT`  | ملفات تجهيز البناء المؤقتة                                        |
| المصدر الحالي | `MAILWOMAN_CACHE_ROOT` | المصادر الأصلية القابلة لإعادة الجلب وذاكرات التخزين المؤقت للتنزيل |
| مصدر اللقطات  | `MAILWOMAN_DATA_ROOT`  | لقطات أصلية مؤرّخة للقراءة فقط ضمن `snapshots/`                    |
| ناتج البناء   | `MAILWOMAN_DATA_ROOT`  | مخرجات قابلة لإعادة الإنتاج للدليل الجغرافي والعناوين والمتون       |

## روابط ذات صلة

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — أداة سطر الأوامر الكاملة وواجهة التحليل عالية المستوى
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — تطبيع حتمي للمدخلات
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — وقت تشغيل المصنّف العصبي لـ Node والمتصفحات وWorkers
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
