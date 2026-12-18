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

# @mailwoman/neural-weights-es-es

طبقة أوزان إسبانية (`es-ES`) مخصّصة للبيانات فقط لـ [Mailwoman](https://mailwoman.post). تتيح تحليل العناوين في إسبانيا باستخدام مرتكزات الرموز البريدية الإسبانية، وأزواج أنواع الأماكن، وبيانات الإكمال التلقائي، مع مشاركة `model.onnx` و`tokenizer.model` من `@mailwoman/neural-weights-en-us` عبر `mailwoman.baseWeights`.

## التثبيت

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-es-es
```

## الاستخدام

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "es-ES" })
const { tree } = await parser.parse("Calle de Alcalá 42, 28014 Madrid")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Calle de Alcalá 42, 28014 Madrid" --locale es-ES
```

## ما تتضمّنه هذه الحزمة

- **مرتكزات الرموز البريدية الإسبانية:** `postcode-es.bin` للرموز البريدية الإسبانية المكوّنة من خمسة أرقام.
- **فهرس أزواج أنواع الأماكن الإسباني:** `pair-index-es.bin` لإزالة الالتباس بين المناطق المحلية التابعة.
- **الإكمال التلقائي وصرف أسماء الشوارع:** `fst-es-es.bin` و`fst-street-morphology.bin`.
- **معاجم الأدلة المشتركة:** `anchor-lexicon-v1.json` و`country-surface-lexicon-v1.json` و`locality-surface-lexicon-v7.json` و`street-type-lexicon-v4.json`.
- **البيانات الوصفية والمصدر:** `model-card.json` و`PROVENANCE.json` و`LICENSE.md`.

## الإسناد

تفكّ طبقة الأوزان هذه التشفير عبر الرسم البياني لنموذج `@mailwoman/neural-weights-en-us`. وقد دُرِّب هذا الرسم البياني على صفوف عناوين مشتقة من OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

يكرّر `LICENSE.md` و`PROVENANCE.json` في هذه الحزمة بيانات الإسناد المطلوبة للنموذج الأساسي، ويشرح الرابط https://mailwoman.post/resources/osm/attribution بيان امتثال Mailwoman لرخصة ODbL.

## الترخيص

مرخّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
