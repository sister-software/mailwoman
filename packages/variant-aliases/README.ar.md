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

# @mailwoman/variant-aliases

ربط التعبيرات العامية الإقليمية وأسماء العلامات التجارية المحلية بفئات المرافق القياسية وأسماء العرض الرسمية للعلامات التجارية باستخدام الإعداد الإقليمي (locale) للمُستدعي. يحوّل `servo` إلى `fuel` في أستراليا، و`マクド` إلى `McDonald's` في اليابان، و`PFK` إلى `KFC` في كيبيك دون أي تبعيات خارجية أثناء البحث.

## التثبيت

```sh
npm install @mailwoman/variant-aliases
```

## البدء السريع

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

يُحلّ الاسم البديل للمرفق إلى فئة مثل `fuel`. ويُحلّ الاسم البديل للعلامة التجارية إلى اسم عرض مثل `McDonald's`.

## مطابقة الإعداد الإقليمي

تزيل `lookupVariantAliases` المسافات الفارغة المحيطة، وتحوّل المُدخل إلى أحرف صغيرة، وتطابق العبارة بالكامل مع جدول الأسماء البديلة المضمّن. ولا تستخرج أبداً سلاسل فرعية من استعلام أطول ولا تطبّق المطابقة التقريبية.

| علاقة الإعداد الإقليمي          | درجة الثقة   |
| ---------------------------- | ------------ |
| وسم إعداد إقليمي مطابق تماماً | `1`          |
| وسم لغة فرعي مشترك           | `0.5`        |
| لغة مختلفة                   | لا يوجد تطابق |

مقارنة الإعداد الإقليمي حساسة لحالة الأحرف، لذا مرّر وسوم BCP 47 بحالة أحرف متسقة مثل `en-AU` أو `fr-CA`. على سبيل المثال، الاستعلام عن `servo` ضمن `en-US` يظل يطابق مدخل `en-AU` عبر الرجوع إلى اللغة بدرجة ثقة `0.5`.

## واجهة برمجة التطبيقات (API)

- `lookupVariantAliases(text, locale)` تُرجع الأسماء البديلة المطابقة مرتّبة من أعلى درجة ثقة إلى أدناها.
- `resolveLocaleScope(locales, locale)` تقيّم مطابقة نطاق الإعداد الإقليمي مباشرةً. قائمة الإعدادات الإقليمية التي قيمتها `null` غير مقيّدة، بينما يُرجع المدخل المقيّد بنطاق دون إعداد إقليمي مُكتشف القيمة `null`.
- `getAllAliases()` تُرجع جميع سجلات الأسماء البديلة المضمّنة للقراءة فقط.
- `VARIANT_ALIAS_VERSION` تعرّف إصدار الجدول المضمّن.

للبحث الكامل في تصنيف الفئات والعلامات التجارية، راجع [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## الترخيص

مرخّص ترخيصاً مزدوجاً بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
