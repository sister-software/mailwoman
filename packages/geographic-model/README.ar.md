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

# @mailwoman/geographic-model

نمذجة المفاهيم الجغرافية المستقرة وإمكانيات الأنشطة وتعيينات المفردات الخارجية مع مصدر موثوق قابل للتحقق — يتم تجميعها في مخرجات بحث حتمية بزمن O(1) لا تدخل أوزان الترتيب أبدًا في دلالاتك.

## التثبيت

```sh
npm install @mailwoman/geographic-model
```

## البدء السريع

حمّل النموذج المجمّع المضمّن في الحزمة واستعلم عن المفاهيم والأسلاف والتعيينات الخارجية مباشرةً:

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## المخطط والمُجمِّع

تحقّق من صحة مستندات النموذج الجغرافي الخاصة بك وقم بتجميعها دون أي اجتياز للرسم البياني وقت الاستعلام:

- تتحقق الدالتان `validateGeographicModelDocument(input)` و`parseGeographicModelDocument(input)` من البنية والمراجع عبر الجداول ودورات `isA` والتكافؤ العكسي، وتُبلّغان عن كل مشكلة مع مواقع JSONPath الخاصة بها.
- تجسّد الدالة `compileGeographicModel(input)` الإغلاقات المتعدية لوراثة `isA` وتسجّل كل مدخل أنتج كل حقيقة مشتقة.
- تُخرج الدالة `serializeCompiledModel(model)` تنسيق JSON قياسيًا متطابق البايتات بمفاتيح مرتّبة وفق ترتيب نقاط الرموز.
- تدمج الدالة `loadGeographicModelDirectory(root)` من `@mailwoman/geographic-model/load` دليلًا من ملفات مصدر JSON في مستند واحد متحقق من صحته.

تستخدم المفاهيم المؤلَّفة وملاحظات المصدر والحقائق المشتقة أنواع معرّفات مميّزة منفصلة وتستبعد حقول التقييم الرقمية، مما يحافظ على فصل المعرفة بالعالم عن نماذج الترتيب المتعلَّمة.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
