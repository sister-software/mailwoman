---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
---

<p align="center">
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-active.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<div dir="rtl">

# Sister Software

تطوّر Sister Software مشروع [**Mailwoman**](https://github.com/sister-software/mailwoman)، وهو محلّل عصبي مُعاير ومعزَّز بالاسترجاع للعناوين البريدية ومُرمِّز جغرافي للبيانات المفتوحة يعمل محلياً في Node.js ومباشرةً في المتصفحات عبر ONNX Runtime Web.

- **الخريطة التفاعلية والمُرمِّز الجغرافي الكامل**: [earth.mailwoman.post](https://earth.mailwoman.post)
- **عرض تجريبي للتحليل فقط في المتصفح على Hugging Face**: [sister-software/mailwoman](https://huggingface.co/spaces/sister-software/mailwoman)
- **التوثيق**: [mailwoman.post/docs](https://mailwoman.post/docs)
- **الشيفرة المصدرية**: [github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman)

## النماذج

| المستودع                                                                                    | الإصدار                  | البنية                                                         | النطاق                                                             |
| ------------------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------ |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8 طبقات RoPE/RelPos + CRF (21.9 MiB int8 ONNX) | العناوين البريدية العالمية وبالأبجدية اللاتينية في أكثر من 143+ دولة |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | محوّل نافذة محارف (29.8 MiB fp32 ONNX، 4,451 محرفاً)             | العناوين اليابانية والكورية والتايوانية والصينية                   |

كلا النموذجين مرخَّص بترخيص مزدوج بموجب **`AGPL-3.0-only OR LicenseRef-Commercial`**. تُمنح التراخيص التجارية من قِبل Nirrius LLC (d/b/a Sister Software) على [mailwoman.post/license/terms/commercial-2027-01](https://mailwoman.post/license/terms/commercial-2027-01).

## مجموعات البيانات المفتوحة وعروض ODbL 1.0 Section 4.6

| مجموعة البيانات                                                                                                                    | الترخيص     | الوصف                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------- |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | الجزء المستقل Overture Divisions من معجم المرشحين الجغرافي في Mailwoman (ODbL 1.0 section 4.6 offer)          |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | مستخلصات تدريب بصيغة Parquet مشتقة من OpenStreetMap (ODbL 1.0 section 4.6(a) offer)                           |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | صفوف الرموز البريدية للوحدات BT في أيرلندا الشمالية من معجم المرشحين الجغرافي (ODbL 1.0 section 4.6(a) offer) |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | مجموعة تقييم متعددة اللغات من 760 استعلاماً لعواصم العالم والمعالم الأثرية والطبيعية مشتقة من Wikidata           |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | معجم إداري تاريخي من Who's On First لسبع دول وثنائيات FST لكل لغة وإقليم                                      |

</div>
