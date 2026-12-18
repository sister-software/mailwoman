---
license: odbl
tags:
  - gazetteer
  - overture-maps
  - openstreetmap
  - mailwoman
pretty_name: Mailwoman candidate gazetteer, Overture Divisions part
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

# المعجم الجغرافي المرشّح لـ Mailwoman: جزء Overture Divisions

تُشكّل مجموعة البيانات هذه جزء Overture Divisions من المعجم الجغرافي المرشّح لـ Mailwoman (`candidate.db`)، وهي معروضة بشكل مستقل بموجب [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) وفقًا لما يتطلبه القسم 4.6 منها.

© OpenStreetMap contributors, Overture Maps Foundation. تحدد [صفحة الإسناد](https://docs.overturemaps.org/attribution/) الخاصة بـ Overture لموضوع Divisions عبارة `License for theme: ODbL`.

## علاقته بملف `candidate.db`

يُعدّ `candidate.db` قاعدة بيانات جماعية (Collective Database) بموجب القسم 4.5(a) من ODbL 1.0. ويُمثّل هذا الجزء قاعدة بيانات مستقلة داخلها. تأتي الصفوف الأخرى من Who's On First وGeoNames وقواعد بيانات الرموز البريدية، وتحتفظ كلٌّ منها بشروطها الخاصة. ويذكر حقل `layer_manifest.attribution` في كل معجم جغرافي منشور هذا الجزء وعنوان هذا العرض.

يبقى هذا الجزء مستقلًا لأن أي صف خارجه لا يعتمد عليه. يكتب بناء المعجم الجغرافي كل تقسيم من Overture كصف مستقل خاص به ولا يضيف أي اسم أو معرّف Wikidata أو عدد سكان إلى أي سجل في Who's On First. وعندما يتطابق تقسيم مع مكان في Who's On First، يسجّل البناء الزوج في `overture_wof_match`. قد يكون الأب الخاص بتقسيم ما معرّفًا في Who's On First، ويخزّن صف التقسيم ذلك المرجع. ولا يقرأ بناء المرشّح صف تقسيم ما إلا لتعديل صف تقسيم آخر.

## المحتويات

قاعدة بيانات SQLite مغلقة واحدة لكل إصدار من المعجم الجغرافي، باسم `candidate-overture-divisions-<version>.db`، بتعريفات الجداول نفسها الخاصة بـ `candidate`:

| الجدول               | الصفوف التي يحتويها                                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `candidate`          | كل صف اسم تتراوح قيمة `spr_id` فيه بين 8000000000000 و8999999999999                                                                |
| `candidate_ancestor` | صفوف الإغلاق (closure) لتلك الأماكن. قد يكون أب الصف معرّفًا واسمًا من Who's On First، بحيث يشير ذلك المعرّف الأب إلى سجل آخر في المجموعة. |
| `candidate_interval` | تسميات الفترات الخاصة بتلك الأماكن                                                                                                  |
| `overture_wof_match` | سجل Who's On First الذي طوبق معه كل تقسيم، والدليل المستخدم (`country` أو `wikidata` أو `geonames` أو `name`)                      |
| `country_codes`      | الرموز التي يُفك ترميز `candidate.country_id` إليها                                                                                 |
| `placetype_codes`    | أنواع الأماكن التي يُفك ترميز `candidate.placetype_id` إليها                                                                         |
| `layer_manifest`     | ترخيص هذا الجزء، والإسناد، وقيمة MD5 للملف المرشّح المصدر، وإصدار Overture، وأعداد الصفوف                                            |

## الملفات المنشورة

| الملف                                         | إصدار المعجم الجغرافي | إصدار Overture | الأماكن المميّزة |                         الحجم | SHA-256                                                            |
| --------------------------------------------- | --------------------- | -------------- | -------------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d`         | `2026-11-18.0` |      1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

أعداد الصفوف في `candidate-overture-divisions-2026-12-01d.db` (المصدر `candidate-global-2026-12-01d.db`، قيمة MD5 `8e7e51980aaf1509395f3924af2cf054`): `candidate` 1,538,961، و`candidate_ancestor` 5,813,064، و`candidate_interval` 714,765، و`overture_wof_match` 819,782، و`country_codes` 255، و`placetype_codes` 12. وتُنسخ بصمات الملفات وأعداد الجداول في `MANIFEST.json`.

يكتب الأمر `mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` الملف انطلاقًا من قاعدة مرشّح مبنية.

## الترخيص

تُرَخَّص البيانات في مجموعة البيانات هذه بموجب Open Database License 1.0. أبقِ على هذا الترخيص على البيانات وعلى أي قاعدة بيانات مشتقة منها، مع الإسناد `© OpenStreetMap contributors, Overture Maps Foundation`.

</div>
