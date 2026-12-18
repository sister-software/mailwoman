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

# @mailwoman/corpus

بناء مجموعات بيانات لوسم التسلسلات بنظام BIO محاذية على مستوى المحارف لتدريب محللات العناوين البريدية. يوحّد هذه الحزمة محوّلات العناوين الخاصة بكل دولة، ومولّدات الضغط الاصطناعية، وفحوصات سياسة التراخيص، وسجلاً عالمياً لمصادر العناوين في مسار عمل واحد.

## التثبيت

```sh
npm install @mailwoman/corpus
```

## البدء السريع

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

شغّل عمليات الجلب والوصفات الاصطناعية عبر واجهة سطر الأوامر [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## عائلات المصادر المدعومة

| المصدر            | الدور                                                                                |
| ----------------- | ------------------------------------------------------------------------------------ |
| السجلات الوطنية    | مجموعات بيانات عناوين حكومية رسمية مثل France BAN وAustralia G-NAF وKorea Juso.      |
| OpenAddresses     | فهارس حكومية مفتوحة لنقاط العناوين عبر عشرات الولايات القضائية.                       |
| US NAD            | سجلات قاعدة بيانات العناوين الوطنية الأمريكية (US National Address Database).          |
| libpostal         | قواميس متعددة اللغات للشوارع والأماكن والمكونات البريدية.                             |
| Overture Maps     | مستخلصات عالمية لطبقة العناوين.                                                      |
| الوصفات الاصطناعية | صفوف تدريب مولّدة لاختبار ضغط الحدود، وتبديل الترتيب، وتنويعات حالة الأحرف.             |
| OpenStreetMap     | مستخلصات ODbL اختيارية تُستبعد تلقائياً بموجب السياسات الخالية من شرط المشاركة بالمثل. |

## القدرات الرئيسية

- **محاذاة BIO بإزاحة المحارف (`alignRow`):** تحاذي نطاقات المكونات مع سلاسل العناوين الخام بدلاً من النسخ المطبّعة، وتضع الصفوف التي تفشل محاذاتها في الحجر بدلاً من إصدار وسوم مشوّشة.
- **مصدر البيانات والأدوار:** تختم كل صف ببيانات `SourceProvenance` (`source` و`source_id` و`corpus_version` و`license`) وبقيمة صريحة لـ `AddressRole` (عقار، عنوان بريدي، منشأة، عيادة أو مكتب مسجّل).
- **إنفاذ سياسة التراخيص:** تقيّم تعبيرات تراخيص SPDX المسجّلة أثناء البناء بحيث يمنع الخيار `--license-policy share-alike-free` التراخيص ذات شرط المشاركة بالمثل أو الغامضة قبل دخول الصفوف إلى تقسيمات التدريب.
- **سجل مصادر العناوين العالمي (`@mailwoman/corpus/source-register`):** يتتبّع 250 ولاية قضائية وفق معيار ISO ومئات المصادر المرشّحة للعناوين مع فحوصات قابلة للتدقيق عبر `ingestEligibilityProblems()`.
- **استيعاب المنشآت العامة:** يوفّر القوائم الرسمية للمنشآت ومكاتب البريد لأمر `mailwoman gazetteer build structures`.

## الحزم ذات الصلة

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) لتحميل وتشغيل نماذج تحليل العناوين المدرّبة.
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) لبناء قواعد البيانات الإدارية والرموز البريدية ونقاط الاهتمام (POI).
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) لتوفير واجهة سطر الأوامر الكاملة ومكتبة التحليل.

## الترخيص

مرخّص ترخيصاً مزدوجاً بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
