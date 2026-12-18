---
license: agpl-3.0
language:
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
  - mailwoman
  - japanese
  - korean
  - chinese
  - geocoding
metrics:
  - accuracy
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

# Mailwoman — محلّل العناوين العصبي (CJK: اليابانية والكورية والصينية)

عضو مسار الأحرف في عائلة نماذج Mailwoman: رسم بياني واحد بصيغة ONNX (`v0.0.3`، `v8-cjk-regs` عند الخطوة 8,000)، ومفردات مغلقة تضم 4,451 حرفاً، ورأس تصنيف BIO من 49 وسماً للعناوين اليابانية والكورية والتايوانية والصينية. يُنشر على npm باسم `@mailwoman/neural-weights-cjk` (بالتزامن مع `mailwoman@12.0.0`) ويعمل في بيئة Node.js عبر `@mailwoman/neural` (`onnxruntime-node`). للاستدلال داخل المتصفح مع تغطية الكتابات اللاتينية والسيريلية والعربية والهندية وCJK في نموذج واحد، استخدم النموذج العالمي الموحّد القائم على جذع البايتات (`sister-software/mailwoman-en-us` `model.mwn1`) مع `WebNeuralWASMRunner`.

- **عرض تجريبي مباشر في المتصفح (تحليل فقط)**: https://huggingface.co/spaces/sister-software/mailwoman
- **المرمّز الجغرافي الكامل والخريطة**: https://earth.mailwoman.post
- **التوثيق**: https://mailwoman.post/docs
- **الشيفرة المصدرية**: https://github.com/sister-software/mailwoman
- **النموذج المرافق اللاتيني والعالمي**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **الترخيص**: `AGPL-3.0-only OR LicenseRef-Commercial` (راجع [`LICENSE`](./LICENSE))

## الاستخدام

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-cjk
```

```js
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "ja-JP" })
await classifier.parseJSON("東京都千代田区丸の内1丁目9-1")
// { prefecture: "東京都", municipality: "千代田区", district: "丸の内", block: "1丁目", house_number: "9-1" }
```

لا يوجد مقسّم رموز SentencePiece: يُصدر المُرمّز وحدة واحدة لكل نقطة ترميز Unicode مع نافذة سياقية مقدارها ±3 أحرف فوق `char-vocab.json`. مدخلات الرسم البياني هي `char_ids` (`int64`، `batch × sequence × 7`) و`attention_mask` (`int64`، `batch × sequence`)، والمخرج هو `logits` (`batch × sequence × 49`).

## تفاصيل النموذج

| الحقل             | القيمة                                                                |
| ----------------- | --------------------------------------------------------------------- |
| إصدار البطاقة     | `0.0.3` (`v8-cjk-regs`، seed 42، الخطوة 8,000، منشور في npm `12.0.0`) |
| البنية            | مُرمّز Transformer (`h=384`، 4L، 6H، `ffn=1536`)، تضمين أحرف 64-d       |
| المعاملات          | 7,551,857                                                             |
| المفردات          | 4,451 حرفاً (`<pad>` 0، `<unk>` 1، بترتيب نقاط الترميز)                |
| أقصى عدد للوحدات  | 96                                                                    |
| وسوم المخرجات     | 49 (1 `O` + 24 وسم BIO × 2)، مجموعة الوسوم `stage3-cjk`               |
| الدقة العددية     | fp32 (31,201,690 بايت / 29.8 MiB)                                     |
| قيمة MD5 للنموذج  | `a876d99a1ce90faf1b3be5ab17ada97b`                                    |
| قيمة MD5 للمفردات | `0fa613bcf93677f129e08f993bdf02c2`                                    |
| إصدار ONNX opset  | 18                                                                    |

توسّع مجموعة الوسوم وسوم `stage3` اللاتينية بالمستويات اليابانية (`prefecture` و`municipality` و`district` و`block` و`sub_block` و`building_number` و`building_name`) والسلم التنظيمي الصيني (`locality_unit`).

## التدريب والتقييم

دُرّب النموذج من الصفر (`v8-cjk-regs`، seed 42، 8,000 خطوة، batch 256، bf16، cosine) على 2,000,000 صف ياباني مستمد من عناوين Overture Maps بخمسة أساليب كتابة (الصيغة البريدية، وchōme بالأرقام العربية، والرقم المدمج المختصر، وصيغة المحدّدات، وقراءة الكانا للبلدية)، و2,000,000 صف كوري من السجل الوطني لعناوين أسماء الطرق (주소DB) بسبعة أساليب (رسمي، مع اسم المبنى، دون 동، الرمز البريدي أولاً، منطقة مختصرة، دون مسافات، وصيغة رقم القطعة)، و2,000,000 صف تايواني من عناوين Overture Maps بخمسة أساليب (رسمي، دون 村里، مع مسافات، دون 縣市، ومع وحدة الطابق)، و1,666,000 عنوان تجاري مصنّف من ثلاثة سجلات حكومية (التراخيص الكورية، والشركات التايوانية، وأرقام الشركات اليابانية) تمت مواءمتها مع كل سجل قبل التدريب، و126 صفاً صينياً لوحدات تنظيمية. تعيد العناوين الكورية والتايوانية استخدام وسوم BIO القائمة: يُطابق 시/도 و縣市 مع `region`، و시군구 و鄉鎮市區 مع `subregion`، و읍면동/리 و村里 مع `dependent_locality`، وأسماء الطرق أو الشوارع مع `street`، وأرقام المباني أو المنازل مع `house_number`، والطوابق أو الأرقام الفرعية مع `unit`.

| لوحة التقييم                                                                                                     |                       النتيجة |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------: |
| اللوحة اليابانية (20,000 صف، 82 بلدية محجوزة): القبول بالأسلوب الأصلي ضمن 15 km                                    |                        0.9954 |
| المطابقة التامة للنطاق لكل وسم في اليابانية: prefecture / municipality / district / house_number                 | 1.000 / 0.997 / 0.989 / 0.990 |
| اللوحة الكورية (20,000 صف، 26 시군구 محجوزة): المطابقة التامة لـ region / subregion / dependent_locality         |         1.000 / 0.998 / 0.998 |
| اللوحة الكورية: المطابقة التامة لـ street / house_number / postcode                                              |         0.999 / 1.000 / 1.000 |
| اللوحة التايوانية (20,000 صف، 28 鄉鎮市區 محجوزة): المطابقة التامة لـ region / subregion / street / house_number | 1.000 / 1.000 / 0.999 / 0.999 |
| لوحة سجل الشركات الياباني (3,193 صفاً مصنّفاً): district / building_name / house_number                             |         0.983 / 0.988 / 0.984 |
| لوحة سجل التراخيص الكوري (3,522 صفاً مصنّفاً): dependent_locality / house_number / venue                            |         0.999 / 0.999 / 0.973 |
| اللوحة الصينية (14 صفاً): المطابقة التامة لنطاق `locality_unit`                                                   |                         13/14 |

المجموعة الفرعية الصينية طبقة محدودة الإمداد بالبيانات (126 صفاً موسوماً إجمالاً). يُعرض هذا الرقم بوصفه قراءة مرصودة لا ادعاءً معيارياً عاماً. توجد إيصالات التقييم في المستودع ضمن المسار `docs/records/evals/`.

## الملفات

| الملف             | الغرض                                                 |
| ----------------- | ----------------------------------------------------- |
| `model.onnx`      | الرسم البياني للمصنّف خلف `char_ids` و`attention_mask` |
| `char-vocab.json` | مفردات مغلقة تضم 4,451 حرفاً                           |
| `model-card.json` | بطاقة قابلة للقراءة آلياً يقرؤها وقت التشغيل           |
| `LICENSE`         | إشعار الترخيص المزدوج الكامل                          |
| `PROVENANCE.json` | بصمات التحقق للملفات وإسناد التدريب المسجّل            |

## الإسناد

Japanese address data © Overture Maps Foundation contributors (Addresses theme, under upstream register terms); administrative names from Who's On First. Japanese corporate-number register from 国税庁 法人番号公表サイト (National Tax Agency, Corporate Number Publication Site); the three published fields are free for anyone to use under the site's 利用規約.

Korean road-name address data (주소DB) from 행정안전부 (Ministry of the Interior and Safety), 도로명주소 (juso.go.kr), under 공공누리 제1유형 (KOGL Type 1). That license requires attribution and permits commercial use, derivatives, and redistribution. Korean permit registry from 행정안전부, 지방행정인허가데이터 (localdata.go.kr), 이용허락범위 제한 없음.

Taiwanese address data © Overture Maps Foundation contributors (Addresses theme, Overture release 2026-06-17.0), from OpenAddresses under the 政府資料開放授權條款－第1版 (Open Government Data License, Taiwan, v1.0). That license requires this attribution:

- New Taipei City Government Civil Affairs Bureau
- Taichung City Government Civil Affairs Bureau
- Kaohsiung City Government Civil Affairs Bureau
- Taipei City Government Civil Affairs Bureau
- Taoyuan City Government Civil Affairs Bureau
- Tainan City Government Civil Affairs Bureau
- Changhua County Government Civil Affairs Office
- Pingtung County Government
- Yunlin County Government
- Hsinchu County Civil Affairs Office
- Miaoli Civil Affairs Office
- Hsinchu City Civil Affairs Office
- Keelung City Government Civil Affairs Bureau
- Penghu County Government
- Kinmen County Civil Affairs Office

Taiwanese company register from 經濟部商業發展署 (Ministry of Economic Affairs, Administration for Commerce Development) under the same license.

## الترخيص

يخضع هذا النموذج لترخيص مزدوج بموجب **`AGPL-3.0-only OR LicenseRef-Commercial`**. تقبل بيانات YAML الوصفية في Hugging Face معرّف ترخيص أساسي واحد فقط (`license: agpl-3.0`)؛ ويسري خيار الترخيص التجاري الممنوح من Nirrius LLC (d/b/a Sister Software) على النحو الوارد في [`LICENSE`](./LICENSE).

- شروط المصدر المفتوح: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- الشروط التجارية: https://mailwoman.post/license/terms/commercial-2027-01

</div>
