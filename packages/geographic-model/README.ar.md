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
