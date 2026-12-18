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

# @mailwoman/neural-weights-de-de

طبقة أوزان بيانات فقط باللغة الألمانية (`de-DE`) لحزمة [Mailwoman](https://mailwoman.post). تتيح تحليل عناوين ألمانيا باستخدام مرتكزات الرموز البريدية الألمانية، وأزواج أنواع الأماكن `Ortsteil` و`Gemeinde`، وبيانات الإكمال التلقائي مع مشاركة `model.onnx` و`tokenizer.model` من `@mailwoman/neural-weights-en-us` عبر `mailwoman.baseWeights`.

## التثبيت

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-de-de
```

## الاستخدام

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "de-DE" })
const { tree } = await parser.parse("Neusser Str. 12, Nippes, 50733 Köln")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Neusser Str. 12, Nippes, 50733 Köln" --locale de-DE
```

## محتويات هذه الحزمة

- **مرتكزات الرموز البريدية الألمانية:** `postcode-de.bin` للرموز البريدية الألمانية المكونة من خمسة أرقام.
- **فهرس أزواج أنواع الأماكن الألماني:** `pair-index-de.bin`، يوفر أزواج `Ortsteil` و`Gemeinde` من Who's On First لإزالة الغموض عن المناطق المحلية التابعة.
- **الإكمال التلقائي وصرفية الشوارع:** `fst-de-de.bin` و`fst-street-morphology.bin`.
- **معاجم الأدلة المشتركة:** `anchor-lexicon-v1.json` و`country-surface-lexicon-v1.json` و`locality-surface-lexicon-v7.json` و`street-type-lexicon-v4.json`.
- **البيانات الوصفية والمصدر:** `model-card.json` و`PROVENANCE.json` و`LICENSE.md`.

## الإسناد

تُفك شفرة طبقة الأوزان هذه عبر الرسم البياني لنموذج `@mailwoman/neural-weights-en-us`. دُرّب هذا الرسم البياني على صفوف عناوين مشتقة من OpenStreetMap:

> © OpenStreetMap contributors. البيانات مرخصة بموجب Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/)؛ راجع https://www.openstreetmap.org/copyright.

يستخدم فهرس أزواج أنواع الأماكن الألماني (`pair-index-de.bin`) بيانات الأماكن من Who's On First (https://whosonfirst.org/docs/licenses/). تسرد `LICENSE.md` و`PROVENANCE.json` في هذه الحزمة إسنادات المصادر الكاملة، وتشرح الصفحة https://mailwoman.post/resources/osm/attribution بيان امتثال Mailwoman لترخيص ODbL.

## الترخيص

مرخصة بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
