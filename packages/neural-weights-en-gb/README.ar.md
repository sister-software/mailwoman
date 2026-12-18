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

# @mailwoman/neural-weights-en-gb

طبقة أوزان مقتصرة على البيانات للإنجليزية البريطانية (`en-GB`) لـ [Mailwoman](https://mailwoman.post). تتيح تحليل عناوين المملكة المتحدة باستخدام مرتكزات الرموز البريدية البريطانية، وأزواج أنواع الأماكن للمناطق الفرعية التابعة، وبيانات الإكمال التلقائي، مع مشاركة `model.onnx` و`tokenizer.model` من `@mailwoman/neural-weights-en-us` عبر `mailwoman.baseWeights`.

## التثبيت

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-gb
```

## الاستخدام

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-GB" })
const { tree } = await parser.parse("10 Downing Street, Westminster, London SW1A 2AA")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "10 Downing Street, Westminster, London SW1A 2AA" --locale en-GB
```

## محتويات هذه الحزمة

- **مرتكزات الرموز البريدية في المملكة المتحدة:** `postcode-gb.bin` و`postcode-prefix-gb-esw.bin` للرموز البريدية الكاملة ومناطق outward.
- **فهرس أزواج أنواع الأماكن في المملكة المتحدة:** `pair-index-gb.bin`، الذي يوفّر أزواج الفرع إلى الأصل للأحياء والدوائر الانتخابية (wards) والبلديات (boroughs) (على سبيل المثال، `Didsbury` في `Manchester`).
- **الإكمال التلقائي وصرف أسماء الشوارع:** `fst-en-gb.bin` و`fst-street-morphology.bin`.
- **معاجم الأدلة المشتركة:** `anchor-lexicon-v1.json` و`country-surface-lexicon-v1.json` و`locality-surface-lexicon-v7.json` و`street-type-lexicon-v4.json`.
- **البيانات الوصفية والمصدر:** `model-card.json` و`PROVENANCE.json` و`LICENSE.md`.

## الإسناد

تقوم طبقة الأوزان هذه بفك التشفير عبر مخطط النموذج `@mailwoman/neural-weights-en-us`. وقد دُرّب هذا المخطط على صفوف عناوين مشتقة من OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

يتضمن فهرس أزواج أنواع الأماكن في المملكة المتحدة (`pair-index-gb.bin`) أزواج أسماء أماكن من Who's On First وأسماء دوائر (wards) لندن من دليل الرموز البريدية لمكتب الإحصاءات الوطنية (Office for National Statistics Postcode Directory):

> Data from Who's On First. License: https://whosonfirst.org/docs/licenses/. Contains Ordnance Survey data © Crown copyright and database right.
>
> Contains OS data © Crown copyright and database right 2026. Contains Royal Mail data © Royal Mail copyright and database right 2026. Source: Office for National Statistics licensed under the Open Government Licence v.3.0.

تُدرج `LICENSE.md` و`PROVENANCE.json` في هذه الحزمة الإسنادات الكاملة للمصادر، ويوضح https://mailwoman.post/resources/osm/attribution بيان امتثال Mailwoman لرخصة ODbL.

## الترخيص

مرخّصة ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
