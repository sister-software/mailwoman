---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - es
  - it
  - pt
  - nl
  - pl
  - ru
  - ar
  - hi
  - ja
  - ko
  - zh
library_name: onnxruntime
pipeline_tag: token-classification
tags:
  - address-parsing
  - ner
  - token-classification
  - sequence-tagging
  - onnx
  - webassembly
  - mailwoman
  - byte-cnn
  - crf
  - geocoding
datasets:
  - sister-software/mailwoman-osm-training-extract
metrics:
  - accuracy
  - f1
---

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

# Mailwoman — محلّل العناوين العصبي (v12.6.0)

Mailwoman هو محلّل عناوين بريدية مُعاير ومعزَّز بالاسترجاع يعمل في Node.js عبر `onnxruntime-node`، وفي المتصفحات وCloudflare Workers عبر نواة Rust `wasm32-simd128` الخاصة بـ Mailwoman (`neural-infer-simd.wasm`). الإصدار `v12.6.0` (`v9.4.0-bytestem-global-v094-s42`، البذرة 42، الخطوة 80,000) هو النموذج العالمي الموحّد ذو جذع byte-CNN متعدد المقاييس المدرَّب على الكتابات اللاتينية والسيريلية والعربية والهندية وجميع مدونات CJK السبع (اليابان وكوريا الجنوبية وتايوان والصين). يوسّع `v0.9.3-compact` بمستخلصات معاد بناؤها لسجلات جنوب آسيا (`rendered-pk-register` و`rendered-bd-register`)، و`rendered-vn-register` الجديد، و`fragment-street-locality` عبر 35 دولة، مع الإبقاء على قناة محدّد المسار ثنائية الأبعاد (`route.rca1`)، والإشراف على النتائج بأهداف ناعمة من CC0 QRank، و`street-type-lexicon-v4.json`، وثنائيات مرتكزات الرموز البريدية لـ `de-de` و`es-es` و`it-it`. يُنشر على npm باسم `@mailwoman/neural-weights-en-us@12.6.0` (الرسم البياني الأساسي للأوزان العالمية المشترك بين الطبقات المحلية في Mailwoman).

- **عرض تجريبي مباشر في المتصفح (تحليل فقط)**: https://huggingface.co/spaces/sister-software/mailwoman
- **المُرمِّز الجغرافي الكامل والخريطة**: https://earth.mailwoman.post
- **التوثيق**: https://mailwoman.post/docs
- **الشيفرة المصدرية**: https://github.com/sister-software/mailwoman
- **حزم npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman)، [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **الترخيص**: `AGPL-3.0-only OR LicenseRef-Commercial` (راجع قسم [الترخيص](#الترخيص) وملف [`LICENSE`](./LICENSE))

## الاستخدام

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

```js
import { AddressParser } from "mailwoman"

const parser = await AddressParser.create()
const result = await parser.parse("350 5th Ave, New York, NY 10118")
console.log(result.components)
```

### المتصفح (نواة Rust `wasm32-simd128`، تحميل مباشر من Hugging Face)

```js
import { decodeAsJSON } from "@mailwoman/core/decoder"
import { loadNeuralClassifierFromURLs } from "@mailwoman/neural/web/loader"

const base = "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main"
const { classifier, release } = await loadNeuralClassifierFromURLs({
	modelURL: `${base}/model.mwn1`,
	modelCardURL: `${base}/model-card.json`,
	postcodeBinaryURLs: [`${base}/postcode-us.bin`],
	postcodePrefixURLs: [`${base}/postcode-prefix-us.bin`],
	pairIndexURLs: [`${base}/pair-index-us.bin`],
	country: "US",
})

const tree = await classifier.parse("350 5th Ave, New York, NY 10118")
console.log(decodeAsJSON(tree))
await release()
```

يقرأ أداة التحميل الملفات `crf-transitions.json` و`semi-crf-transitions.json` و`anchor-lexicon-v1.json` و`country-surface-lexicon-v1.json` و`street-type-lexicon-v4.json` و`locality-surface-lexicon-v7.json` بجانب `model.onnx`.

## تفاصيل النموذج

| الحقل           | القيمة                                                                                                                                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| إصدار الطرح     | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                             |
| البنية          | جذع byte-CNN متعدد المقاييس (نافذة 32، أقصى طول 128) + مشفّر RoPE/RelPos من 8 طبقات (`h=512`, `8H`, `ffn=1536`) + تكييف SMEAR LoRA+FiLM من 10 عائلات في الطبقة 2 + قناة محدّد مسار ثنائية الأبعاد (`route.rca1`)   |
| رؤوس الإخراج     | رأس BIO موحّد بـ 49 وسماً، CRF خطي مشترك (`crf-transitions.json`، مفكك Viterbi الافتراضي)، رأس مقاطع شبه ماركوفي (`semi-crf-transitions.json`، اختياري)، رأس 58 نظام عنونة، ورأس نتائج من 6 فئات بإشراف CC0 QRank |
| المُجزِّئ          | غير مطلوب (`encoder: "byte-stem"` فوق نوافذ وحدات ترميز UTF-8)                                                                                                                                                 |
| التكميم         | ONNX int8 ديناميكي، opset 17                                                                                                                                                                                   |
| حجم Int8        | 22,989,408 بايت (21.9 MiB)                                                                                                                                                                                     |
| حجم FP32        | 90,623,521 بايت (86.4 MiB)                                                                                                                                                                                     |
| Int8 MD5        | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                             |
| Int8 SHA-256    | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                             |
| مدونة التدريب   | `v0.9.4-compact` (66,612,660 صفاً من 203 مصادر؛ 194 مصدراً و247 دولة مقبولة مسحوبة في الحقبة 0)، 80,000 خطوة بحجم دفعة 512، جدولة جيب التمام، مدرَّب من الصفر                                                      |
| المصدر والتوثيق | التشغيل `mwrun_88596073f409adcce86edc52`، سجل المصدر `mwprov_f8578f98f7556153f456a6ee` (الأصل fp32 `mwprov_570fabbfa37f2bfec8148f63`)، المنحة `mtg_88553b5da439d4f8dc6c584a`                                    |

## مجموعة الوسوم

يُخرج النموذج 49 وسماً بصيغة BIO (`O` بالإضافة إلى `B-`/`I-` عبر 24 مكوّناً):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## التقييم

تقيّم جميع القياسات أدناه الإصدار المطروح `12.6.0` (int8) مقارنةً بالإصدار المنشور `12.2.0` (int8 byte-stem).

### مجموعة تأكيد متطلبات الإصدار v24 (20,464 صفاً غير مرئي ومُتحقَّق منه)

- التحقق من شهادة Lean 4 `mw-verify-verdict` (`outcome: pass`، نجاح 17 من 17 فحصاً، 0 إخفاق، مع استبعاد 10 صفوف تداخل معروفة)
- التحليل الدقيق متساوي الوزن عبر الدول التسع المستهدفة (8,623 صفاً غير مرئي ومُتحقَّق منه): **98.07%** (مقابل 98.07% في 12.2.0، −0.00 pp، فاصل ثقة بونفيروني 95% [−0.39, +0.39]، `pass`)
- نتيجة الترميز الجغرافي (8,623 صفاً غير مرئي ومُتحقَّق منه): **85.95%** (مقابل 86.06% في 12.2.0، −0.11 pp، فاصل ثقة بونفيروني 95% [−0.42, +0.19]، `pass`)
- التحليل الدقيق الإجمالي عبر جميع صفوف التأكيد الـ 20,464 غير المرئية والمُتحقَّق منها: **99.19%** (20,299 / 20,464 مقابل 99.22% / 20,304 في 12.2.0، 19 تصحيحاً و24 تراجعاً)

| الفحص / الدولة                 | 12.2.0 → 12.6.0 | الصفوف |
| ------------------------------ | --------------: | -----: |
| الولايات المتحدة (`country-US`) |   96.5% → 96.5% |  1,000 |
| إيطاليا (`country-IT`)         |   98.5% → 98.6% |  1,000 |
| الهند (`country-IN`)           |   92.4% → 93.2% |    632 |
| إسبانيا (`country-ES`)         |   95.6% → 94.7% |  1,000 |
| فرنسا (`country-FR`)           |   99.9% → 99.9% |  1,000 |
| ألمانيا (`country-DE`)         |   99.9% → 99.9% |  1,000 |
| GB / AU                        | 100.0% → 100.0% |  2,000 |
| نيوزيلندا (`country-NZ`)       |   99.8% → 99.8% |    991 |
| PO Box / CEDEX                 | 99.90% → 99.90% |  4,000 |
| Venue + Unit                   | 99.60% → 99.49% |  1,762 |
| Country Token                  | 99.96% → 99.94% |  5,079 |
| Postal Unit                    | 99.90% → 100.0% |    956 |

### حزمة اختبارات الترقية (`v9.0.0-base`) والحزم المرافقة

- الحدود الدنيا المجتازة: **18 من 18** (`fr.postcode` **99.9%** مقابل حد أدنى 98.8%، `us.micro` **90.0%**، `us.postcode` **98.1%**، `us.locality` **91.0%**، `us.region` **93.4%**، `us.street` **79.4%**)
- معيار العناوين المشوّشة وغير المنتظمة (`arena.perturb`، 403 صفوف): **88.0%**
- أسماء الشوارع الفرنسية المجردة السليمة (`fr.bare_street_intact`): **100.0%**
- معيار الأماكن الشهيرة ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)، 760 استعلاماً): **743 / 760** (97.76%، +2 تصحيح على `Eldgjá` و`Астана`، 0 تراجعات)
- اختبار التراجع المزدوج (`1,341` حالة): **1,117 / 1,341** (`1,023 / 1,085` محتسبة و`94` متابعة، صافي **+6** مقارنةً بـ `1,111 / 1,341` في `12.2.0`)
- لوحات أهداف الخيار 2 المزدوجة (`PK`، `VN`، `BD`، `S8_street_no_hn`، `n = 1,958`): `<= 100 m` **53.06% → 55.06%** (`+70 / −31`)، `<= 1 km` **74.16% → 77.17%** (`+98 / −39`؛ `PK` Tier A1 `+5.50 pp`، `S8_street_no_hn` `+4.29 pp`)، `<= 5 km` **82.38% → 84.32%**

## القيود المعروفة

- **خسائر تأكيد v24 المُبلَّغ عنها مقارنةً بـ 12.2.0 (جميعها ضمن العتبات المسجَّلة)**: ينخفض التحليل الدقيق لـ `country-ES` من 95.60% إلى 94.70% (بقيادة `es-navarra` من 96.88% إلى 94.06% مع 9 حالات تراجع و0 تصحيحات؛ وارتفع الترميز الجغرافي لـ `ES` من 92.60% إلى 92.70%)، وينخفض الترميز الجغرافي غير المُلمَّح لـ `IN` من 80.54% إلى 79.11% (−1.42 pp عبر 632 صفاً، بينما ارتفع التحليل الدقيق المُلمَّح لـ `IN` من 92.41% إلى 93.20%)، وينخفض `venue_unit` من 99.60% إلى 99.49% (3 مصحَّحة / 5 متراجعة عبر 1,762 صفاً)، وينخفض `country_token` من 99.96% إلى 99.94% (0 مصحَّحة / 1 متراجعة عبر 5,079 صفاً).
- **أسماء الشوارع المجردة والمتجانسات اللفظية بين المدينة والإقليم**: قد تتبادل السلاسل النصية القصيرة الخالية من السياق مثل `Unter den Linden` أو `Zurich, Switzerland` وسوم `street`/`locality`/`region`.
- **العناوين الصينية واليابانية والكورية**: يحلّل `12.6.0` عناوين JP وKR وTW وCN الأصلية مباشرةً على الرسم البياني الموحّد `byte-stem` دون الحاجة إلى `@mailwoman/neural-weights-cjk`.

## الملفات

| الملف                                                            | الغرض                                                                                |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `model.onnx`                                                     | مصنّف ONNX byte-stem مُكمَّم ديناميكياً بدقة int8                                         |
| `model-card.json`                                                | بطاقة مقروءة آلياً (`labels`, `requires`, `address_systems`, `outcomes`, `files_md5`) |
| `crf-transitions.json`                                           | مصفوفة انتقال CRF الخطي لفك التشفير بطريقة Viterbi                                   |
| `semi-crf-transitions.json`                                      | مصفوفة انتقال CRF شبه ماركوفي لفك تشفير المقاطع الاختياري                             |
| `grammar-families.json`                                          | جدول عائلات القواعد النحوية لتكييف SMEAR LoRA+FiLM                                    |
| `anchor-lexicon-v1.json`                                         | معجم التغذية الناعمة لمرتكزات المعجم الجغرافي                                        |
| `country-surface-lexicon-v1.json`                                | معجم التغذية الناعمة للأشكال السطحية للدول                                            |
| `street-type-lexicon-v4.json`                                    | معجم أدلة أنواع الشوارع                                                              |
| `locality-surface-lexicon-v7.json`                               | معجم أدلة الأشكال السطحية للمناطق المحلية                                             |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | ثنائيات التغذية الناعمة للاسترجاع في الولايات المتحدة                                  |
| `LICENSE`                                                        | إشعار الترخيص المزدوج الكامل وإسنادات بيانات التدريب                                 |
| `PROVENANCE.json`                                                | خلاصات التشفير للأعمال، ومدخلات الإسناد، والفجوات المسجّلة                                |

## بيانات التدريب وعرض ODbL 1.0

تجمع مدونة التدريب `v0.9.4-compact` بين السجلات الوطنية المفتوحة للعناوين، ومجموعات فرعية من OpenAddresses، وBAN (Licence Ouverte 2.0)، وOS Open Names (OGL-UK-3.0)، وTIGER/Line (ملكية عامة أمريكية)، وWho's On First، وOverture Maps، وسجلات العناوين والأعمال العامة اليابانية والكورية والتايوانية (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`)، وأنماط الوحدات التنظيمية الصينية (`coarse-placer-cn-units`)، والمستخلصات المعاد بناؤها لسجلات جنوب وجنوب شرق آسيا (`rendered-pk-register`, `rendered-bd-register`, `rendered-vn-register`)، و`fragment-street-locality` عبر 35 دولة، ومستخلصات OpenStreetMap. ترد الإسنادات الكاملة لكل مصدر في [`LICENSE`](./LICENSE) و[`PROVENANCE.json`](./PROVENANCE.json).

- **إسناد OpenStreetMap**: © OpenStreetMap contributors، مرخَّص بموجب [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **عرض ODbL 1.0 section 4.6(a)**: تُنشر مستخلصات التدريب المشتقة من OpenStreetMap بصيغة Parquet مقروءة آلياً على [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract).

## الترخيص

هذا النموذج مرخَّص بترخيص مزدوج بموجب **`AGPL-3.0-only OR LicenseRef-Commercial`**. تقبل بيانات YAML الوصفية في Hugging Face معرّف ترخيص أساسياً واحداً فقط (`license: agpl-3.0`)؛ ويسري خيار الترخيص التجاري الممنوح من Nirrius LLC (d/b/a Sister Software) على النحو المبيّن في [`LICENSE`](./LICENSE).

- شروط المصدر المفتوح: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- الشروط التجارية: https://mailwoman.post/license/terms/commercial-2027-01

تظل إسنادات بيانات التدريب الخاصة بالأطراف الثالثة والتزامات ODbL خاضعة لتراخيصها المعنية بموجب كلا الفرعين.

## الاستشهاد

```bibtex
@software{mailwoman2026,
  title = {Mailwoman: Neural Address Parser},
  author = {Ellis, Teffen and contributors},
  year = {2026},
  version = {12.6.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```

</div>
