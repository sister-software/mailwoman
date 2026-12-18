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
