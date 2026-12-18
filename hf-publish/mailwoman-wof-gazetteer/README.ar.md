---
license: cc-by-4.0
language:
  - en
  - fr
  - de
  - ja
  - ko
  - zh
task_categories:
  - token-classification
  - text-classification
tags:
  - gazetteer
  - address-parsing
  - whosonfirst
  - wof
  - mailwoman
  - multi-script
pretty_name: Mailwoman WOF Gazetteer
size_categories:
  - 1M<n<10M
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

# المعجم الجغرافي WOF لـ Mailwoman

معجم جغرافي متعدد اللغات والإعدادات الإقليمية للتسلسلات الهرمية الإدارية لتحليل العناوين، مشتق من [Who's On First](https://whosonfirst.org/). يتضمّن قاعدة بيانات SQLite موحّدة بالإضافة إلى سبعة ملفات ثنائية من نوع FST (محوّل حالات منتهية) لكل إعداد إقليمي لإجراء عمليات بحث سريعة داخل العملية.

- **الشيفرة المصدرية**: https://github.com/sister-software/mailwoman
- **مسار البناء**: [ملخص تصميم WAL + Freeze](https://github.com/sister-software/mailwoman/blob/main/docs/articles/reviews/2026-05-28-sqlite-wal-strategy.md)
- **الترخيص**: CC-BY-4.0 (موروث من مصدر WOF الأساسي)

## المحتويات

### `admin-global-priority.db` (1.09 GB)

قاعدة بيانات SQLite موحّدة لـ 7 دول ذات أولوية. يطابق المخطط توزيعة WOF الرسمية من geocode.earth لتوافق مباشر.

| الجدول                                | الصفوف     |
| ------------------------------------- | ---------- |
| `spr` (سجلات المكان المفرد)            | 1,288,749  |
| `names` (صيغ الأسماء متعددة اللغات)    | 10,233,886 |
| `concordances` (المعرّفات بين المصادر) | 2,156,440  |
| `place_population`                    | 220,469    |

الدول: US (449K مكان)، CN (680K)، FR (231K)، DE (189K)، GB (73K)، JP (63K)، KR (54K).

### `fst/fst-{locale}.bin` — معاجم FST لكل إعداد إقليمي

معاجم FST مبنية مسبقًا لاستخدامها كاحتمالات مسبقة لانبعاث Viterbi في المصنّف العصبي [mailwoman](https://huggingface.co/sister-software/mailwoman-en-us). يُبنى كل ملف FST من قاعدة بيانات SQLite العالمية مع صيغ الأسماء بجميع اللغات (تعمل أنظمة كتابة CJK والسيريلية والعربية والتايلاندية).

| الإعداد الإقليمي | الملف           | الحجم   | الحالات | الأماكن |
| -------------- | --------------- | ------- | ------ | ------ |
| en-US          | `fst-en-us.bin` | 20.9 MB | 160K   | 449K   |
| en-GB          | `fst-en-gb.bin` | 3.7 MB  | 33K    | 73K    |
| fr-FR          | `fst-fr-fr.bin` | 10.2 MB | 72K    | 231K   |
| ja-JP          | `fst-ja-jp.bin` | 13.0 MB | 116K   | 63K    |
| ko-KR          | `fst-ko-kr.bin` | 7.1 MB  | 55K    | 54K    |
| zh-CN          | `fst-zh-cn.bin` | 92.5 MB | 589K   | 680K   |
| de-DE          | `fst-de-de.bin` | 8.1 MB  | 70K    | 189K   |

التنسيق الثنائي: V4 (عدادات u32 للحواف/الأماكن لكل حالة). أداة فك الترميز: `@mailwoman/resolver-wof-sqlite/fst-serialize`.

## دعم أنظمة الكتابة المتعددة

يستخدم تطبيع الرموز تسلسلات هروب خصائص Unicode (`/[\p{P}\p{S}]/gu`) بدلًا من الأنماط المقتصرة على ASCII. تعمل استعلامات CJK:

| الاستعلام | أفضل تطابق                     |
| ------- | ------------------------------ |
| 東京    | region Tokyo (importance 0.98) |
| 北京    | region Beijing (1.00)          |
| 서울    | region Seoul (0.95)            |
| 大阪    | region Osaka (0.94)            |
| パリ    | region Paris (0.79)            |
| москва  | locality Moscow                |

## مصدر البناء

| الحقل                  | القيمة                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| المصدر                 | مستودعات Who's On First الإدارية (المستنسخة عبر `gh repo list whosonfirst-data --limit 1000`) |
| سكربت البناء           | `scripts/build-unified-wof.ts`                                                               |
| مسار البناء            | WAL → checkpoint → DELETE → ANALYZE → VACUUM INTO                                            |
| ملفات GeoJSON المعالَجة | 1,743,963 (باستثناء الهندسات البديلة)                                                        |
| زمن البناء             | 185s على محطة عمل واحدة                                                                      |

## الاستخدام (JavaScript)

```js
import { readFile } from "node:fs/promises"

import { deserializeFst } from "@mailwoman/resolver-wof-sqlite/fst-serialize"

const buf = await readFile("./fst-en-us.bin")
const matcher = deserializeFst(buf)
const result = matcher.query("new york")
// → { accepting: [{ placetype: "region", name: "New York", importance: 1.0 }, ...] }
```

## الاستخدام (SQLite مباشرةً)

```sql
SELECT s.name, s.placetype, s.latitude, s.longitude
FROM spr s
JOIN names n ON n.id = s.id
WHERE n.language = 'jpn' AND n.name = '東京'
LIMIT 5;
```

## التحديثات

تُعاد عملية البناء دوريًا مع تغيّر مصدر WOF الأساسي. تتعقّب الإصدارات الموسومة بصمات الإيداع (commit hashes) لمستودعات المصدر وقت البناء.

## الترخيص

CC-BY-4.0. عند إعادة التوزيع، أسنِد العمل إلى Who's On First وأضِف رابطًا إلى https://whosonfirst.org/.

</div>
