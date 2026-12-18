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
