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

# @mailwoman/neural-weights-en-us

الأوزان الأساسية لمحلل العناوين العصبي في [Mailwoman](https://mailwoman.post). توفّر هذه الحزمة المخصّصة للبيانات فقط نموذج ONNX المشترك متعدد الإعدادات الإقليمية، ومجزّئ SentencePiece، وملفات الرموز البريدية وأزواج أنواع الأماكن للولايات المتحدة، ومعاجم الأدلة للإنجليزية الأمريكية (`en-US`) والإعدادات الإقليمية ذات الخط اللاتيني. تقوم `@mailwoman/neural` بتحميلها تلقائيًا في وقت التشغيل.

## التثبيت

تُثبّت حزمة `mailwoman` الحزمة `@mailwoman/neural-weights-en-us` افتراضيًا. ثبّت كلتيهما مباشرةً عند إضافة Mailwoman إلى مشروع:

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## الاستخدام

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## ما تتضمّنه هذه الحزمة

- **النموذج الأساسي والمجزّئ:** `model.onnx` (مصنّف تسلسلات ONNX مُكمَّم) و`tokenizer.model` (مفردات unigram لـ SentencePiece)، مشتركة بين جميع طبقات أوزان الإعدادات الإقليمية ذات الخط اللاتيني.
- **انتقالات الاستدلال والمعايرة:** `crf-transitions.json` و`semi-crf-transitions.json` و`grammar-families.json` و`calibration.json` و`calibration-per-locale.json`.
- **ملفات الاسترجاع والإكمال التلقائي للولايات المتحدة:** `postcode-us.bin` و`postcode-prefix-us.bin` و`pair-index-us.bin` و`fst-en-us.bin` و`fst-street-morphology.bin`.
- **معاجم الأدلة المشتركة:** `anchor-lexicon-v1.json` و`country-surface-lexicon-v1.json` و`locality-surface-lexicon-v7.json` و`street-type-lexicon-v4.json`.
- **البيانات الوصفية والمصدر:** `model-card.json` و`PROVENANCE.json` و`LICENSE.md`.

## الإسناد

دُرِّب هذا النموذج على صفوف عناوين مشتقة من OpenStreetMap إلى جانب مصادر حكومية عامة ومعاجم جغرافية مفتوحة:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

يسرد `LICENSE.md` كل مصدر وصلت صفوفه إلى أداة التدريب والإسناد المطلوب له، ويسجّل `PROVENANCE.json` مصادر التدريب الفعلية مع أعداد صفوفها. تُنشَر مستخرَجات تدريب OpenStreetMap بشكل منفصل بموجب رخصة ODbL 1.0 على https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract. راجع https://mailwoman.post/resources/osm/attribution للاطلاع على بيان امتثال Mailwoman لرخصة ODbL.

## الترخيص

مرخّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
