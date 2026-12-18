---
license: cc0-1.0
language:
  - en
  - fr
  - es
  - de
  - it
  - pt
  - ru
  - ja
  - zh
  - ar
task_categories:
  - token-classification
  - text-classification
tags:
  - address-parsing
  - geocoding
  - evaluation
  - benchmark
  - wikidata
  - mailwoman
pretty_name: Mailwoman Famous Places Evaluation Set (v0)
size_categories:
  - n<1K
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

# مجموعة تقييم Mailwoman Famous Places (v0)

معيار تقييم متعدد اللغات ومجمّد يضم 760 صفًا من عواصم الدول ذات السيادة والمعالم العالمية والمعالم الطبيعية (المتنزهات الوطنية والشلالات والأخاديد والينابيع الحارة)، مكتوبًا كلٌّ منها بما يصل إلى ثلاث صيغ سطحية: الإنجليزية المجردة (`en`)، والإنجليزية مع اسم الدولة (`en-country`)، والنص أو اللغة المحلية (`local`).

تُمثّل مجموعة البيانات هذه تصدير Parquet للملف `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` من [sister-software/mailwoman](https://github.com/sister-software/mailwoman).

- **النماذج المُقيَّمة على هذه المجموعة**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) (يحقق `v12.0.0` نتيجة 668 من 760 ضمن حد التسامح، أي 87.9%)
- **العرض التوضيحي في المتصفح**: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **الترخيص**: `CC0-1.0`

## المخطط

| العمود             | النوع               | الوصف                                                                                           |
| ------------------ | ------------------- | ----------------------------------------------------------------------------------------------- |
| `input`            | `string`            | سلسلة الاستعلام الخام المُمرَّرة إلى المحلّل أو أداة الترميز الجغرافي                                 |
| `expected_tag`     | `string`            | وسم المكوّن الأساسي (`locality` للعواصم، و`venue` للمعالم والمعالم الطبيعية)                      |
| `expected_primary` | `string`            | القيمة المتوقعة للمكوّن الأساسي                                                                   |
| `expected_country` | `string` (nullable) | مكوّن `country` المتوقع عندما يكون `form == "en-country"`                                        |
| `components_json`  | `string`            | كائن JSON قياسي للمكوّنات المتوقعة (`{"locality": ...}` أو `{"venue": ...}`)                     |
| `qid`              | `string`            | معرّف الكيان في Wikidata (مثل `Q64`، `Q243`)                                                     |
| `kind`             | `string`            | مجموعة الاختيار (`capital`, `landmark`, `national-park`, `waterfall`, `canyon`, `geyser`)        |
| `form`             | `string`            | الصيغة السطحية (`en`, `en-country`, `local`)                                                    |
| `country`          | `string` (nullable) | رمز الدولة وفق ISO 3166-1 alpha-2                                                               |
| `lat`              | `float64`           | خط العرض `P625` من Wikidata (WGS84)                                                             |
| `lon`              | `float64`           | خط الطول `P625` من Wikidata (WGS84)                                                             |
| `tolerance_m`      | `int64`             | حد تسامح المسافة للتقييم بالأمتار (5,000 m للمعالم، 15,000 m للعواصم، 50,000 m للمعالم الطبيعية) |

## المصدر والحقوق

تم الاستعلام عن كل كيان وتسمية متعددة اللغات (`rdfs:label`) ورمز دولة (`P297`) وإحداثي (`P625`) من [Wikidata Query Service](https://query.wikidata.org/). تضع Wikidata بياناتها المهيكلة في الملكية العامة بموجب **CC0 1.0 Universal**. تأتي أسماء الدول الإنجليزية الشائعة لصيغة `en-country` من جدول الصيغ السطحية للدول وفق ISO 3166-1 في Mailwoman. لا تدخل أي بيانات من OpenStreetMap أو GeoNames أو بيانات عناوين مملوكة في مجموعة البيانات هذه.

## الاستخدام

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```

</div>
