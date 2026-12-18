---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - ja
  - ko
  - zh
  - ar
  - ru
  - th
library_name: sentencepiece
tags:
  - deprecated
  - tokenizer
  - sentencepiece
  - multi-script
  - address-parsing
  - mailwoman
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

# Mailwoman SentencePiece Tokenizer v0.6.0-a0 (مهمل)

> **مهمل**: استُخدم مقسّم الرموز SentencePiece المستقل هذا في الإصدارات المبكرة `v0.5.x` من Mailwoman (مايو 2026) ويُحتفظ به هنا فقط لإمكانية إعادة الإنتاج التاريخية.
>
> - تعتمد الإصدارات اللاتينية والعالمية الحالية (`v12.0.0`) على **جذع byte-CNN** متعدد المقاييس فوق نوافذ وحدات ترميز UTF-8 ولا تحتاج إلى مقسّم SentencePiece: راجع [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us).
> - تعتمد إصدارات CJK الحالية (`v0.0.3`) على مفردات مغلقة تضم 4,451 حرفاً (`char-vocab.json`): راجع [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk).
> - جرّب النماذج الحالية في متصفحك: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman).

مقسّم رموز SentencePiece متعدد الكتابات مُدرّب لتحليل العناوين في سلسلة v0.5. حقّق **0% byte-fallback** في كتابات CJK والكورية والتايلاندية والعربية (انخفاضاً من 36–75% في مقسّمات الرموز السابقة).

- **الشيفرة المصدرية**: https://github.com/sister-software/mailwoman
- **الترخيص**: `AGPL-3.0-only OR LicenseRef-Commercial`

## البيانات المستخدمة في التدريب

2.19 مليون سجل لأسماء الأماكن من Who's On First عبر 7 دول:

| مجموعة الكتابة                        | الأسطر   |
| ------------------------------------- | ------- |
| اللاتينية (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| الصينية (zho)                         | 500,000 |
| السيريلية (rus/ukr/bul/srp)           | 468,111 |
| العربية (ara/fas/urd)                 | 285,109 |
| اليابانية (jpn)                       | 183,219 |
| الكورية (kor)                         | 94,414  |
| أخرى (tha/hin/ben/heb/ell)            | 160,407 |

## التنسيق

| الحقل                   | القيمة                                               |
| ----------------------- | ---------------------------------------------------- |
| الخوارزمية              | SentencePiece unigram                                |
| حجم المفردات            | 48,000                                               |
| تغطية الأحرف             | 0.9999                                               |
| Byte-fallback           | مفعّل                                                 |
| فصل الأرقام              | false                                                |
| الرموز المعرّفة للمستخدم | 64 (اختصارات الولايات الأمريكية + صيغ الرموز البريدية) |
| حجم النموذج             | 1.0 MB                                               |

## معدلات byte-fallback

تم قياسها على 12 مثالاً صعباً لعناوين متعددة الكتابات:

| الكتابة     | السابق (v0.5.0-a1) | هذا المقسّم (v0.6.0-a0) |
| ----------- | ------------------ | ---------------------- |
| الصينية     | 50–75%             | **0%**                 |
| اليابانية   | 58–60%             | **0%**                 |
| الكورية     | 41%                | **0%**                 |
| التايلاندية  | 30%                | **0%**                 |
| العربية     | 0%                 | 0%                     |
| اللاتينية    | 0%                 | 0%                     |
| **الإجمالي** | **36.6%**          | **0.0%**               |

## الاستخدام

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## الملفات

| الملف             | الوصف                                                                   |
| ----------------- | ----------------------------------------------------------------------- |
| `tokenizer.model` | ملف ثنائي لـ SentencePiece (يُحمّل عبر `spm.SentencePieceProcessor.load`) |
| `tokenizer.vocab` | قائمة مفردات بنص عادي (قطعة واحدة في كل سطر مع الدرجة)                  |
| `model_card.json` | بيانات وصفية عن مصدر التدريب (SHA-256 وأسطر التدريب وغيرها)             |

</div>
