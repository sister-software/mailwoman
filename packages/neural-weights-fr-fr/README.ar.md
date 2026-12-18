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

# @mailwoman/neural-weights-fr-fr

طبقة أوزان فرنسية (`fr-FR`) مخصّصة للبيانات فقط لـ [Mailwoman](https://mailwoman.post). تتيح تحليل العناوين في فرنسا باستخدام مرتكزات الرموز البريدية الفرنسية، وأزواج أنواع الأماكن، وبيانات الإكمال التلقائي، مع مشاركة `model.onnx` و`tokenizer.model` من `@mailwoman/neural-weights-en-us` عبر `mailwoman.baseWeights`.

## التثبيت

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-fr-fr
```

## الاستخدام

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "fr-FR" })
const { tree } = await parser.parse("10 Rue de la Paix, 75002 Paris")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR
```

## ما تتضمّنه هذه الحزمة

- **مرتكزات الرموز البريدية الفرنسية:** `postcode-fr.bin` للرموز البريدية الفرنسية المكوّنة من خمسة أرقام.
- **فهرس أزواج أنواع الأماكن الفرنسي:** `pair-index-fr.bin` لإزالة الالتباس بين المناطق المحلية التابعة.
- **الإكمال التلقائي وصرف أسماء الشوارع:** `fst-fr-fr.bin` و`fst-street-morphology.bin`.
- **معاجم الأدلة المشتركة:** `anchor-lexicon-v1.json` و`country-surface-lexicon-v1.json` و`locality-surface-lexicon-v7.json` و`street-type-lexicon-v4.json`.
- **البيانات الوصفية والمصدر:** `model-card.json` و`PROVENANCE.json` و`LICENSE.md`.

## الإسناد

تفكّ طبقة الأوزان هذه التشفير عبر الرسم البياني لنموذج `@mailwoman/neural-weights-en-us`. وقد دُرِّب هذا الرسم البياني على صفوف عناوين مشتقة من OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

يكرّر `LICENSE.md` و`PROVENANCE.json` في هذه الحزمة بيانات الإسناد المطلوبة للنموذج الأساسي، ويشرح الرابط https://mailwoman.post/resources/osm/attribution بيان امتثال Mailwoman لرخصة ODbL.

## الترخيص

مرخّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
