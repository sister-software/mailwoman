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
