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

# @mailwoman/dictionaries

الوصول إلى قواميس العناوين متعددة اللغات المدمجة والبيانات الوصفية البريدية لكل دولة من Node دون إدارة التنزيلات الخارجية. يمكنك حل مسارات ملفات القواميس مباشرة أو قراءة كلمات التوقف الخاصة بكل لغة باستدعاء دالة واحدة.

## التثبيت

```sh
npm install @mailwoman/dictionaries
```

## بداية سريعة

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## البيانات المدمجة

- **قواميس libpostal** — أنواع الشوارع، والاتجاهات، ومصطلحات الوحدات، وكلمات التوقف لكل لغة تحت `libpostal`.
- **بيانات Google libaddressinput الوصفية** — مواصفات تنسيق العناوين والرموز البريدية لكل دولة عبر `sslAddressSpecsPath()`.
- **جداول مرجعية منسّقة** — جداول تكميلية للبريد وأسماء الأماكن تحت `internal`.

تحل جميع دوال مساعدة المسارات عبر بيان الحزمة، مما يضمن عمل المسارات بالطريقة نفسها في النسخ المحلية وداخل `node_modules` المثبّتة.

## إسناد البيانات

- قواميس [libpostal](https://github.com/openvenues/libpostal) — MIT (© 2015 openvenues).
- بيانات عناوين Google [libaddressinput](https://github.com/google/libaddressinput) الوصفية — Apache-2.0.
- جداول مرجعية مشتقة من [Who's On First](https://whosonfirst.org/) — راجع [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/).

## الترخيص

مرخص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
