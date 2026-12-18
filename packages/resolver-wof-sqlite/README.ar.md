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

# @mailwoman/resolver-wof-sqlite

واجهة خلفية سريعة بـ SQLite لدليل الأماكن [Who's On First](https://whosonfirst.org/) لبيئة Node.js. تحل استعلامات الأماكن باستخدام FTS5 ومربعات الإحاطة R*Tree وجداول المرشحين، وتتضمّن مطابقات أماكن FST v7 وفحص الاحتواء داخل المضلّعات والترميز الجغرافي العكسي وقارئات نقاط العناوين المفهرسة بالمفاتيح.

## التثبيت

```sh
npm install @mailwoman/resolver-wof-sqlite
```

يتطلب Node.js 22 أو أحدث لوحدة `node:sqlite` المدمجة.

## البدء السريع

```ts
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFSQLitePlaceLookup({
	databasePath: "/path/to/whosonfirst-data-admin-us-latest.db",
	buildFTS: true,
})

const candidates = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
})

for (const place of candidates) {
	console.log(place.id, place.name, place.lat, place.lon, place.score)
}
```

## التوجيه متعدد قواعد البيانات والمرشحات الجغرافية

مرّر مصفوفة من مسارات قواعد البيانات لإرفاق قواعد البيانات الإدارية والبريدية على اتصال واحد. تُوجَّه الاستعلامات تلقائياً حسب نوع المكان اعتماداً على أسماء المخططات المشتقة (`admin_*` و`postalcode_*`)، أو يمكنك تعيين إدخالات `schemaName` و`placetypes` صراحةً.

```ts
using lookup = new WOFSQLitePlaceLookup({
	databasePath: ["/data/whosonfirst-data-admin-us-latest.db", "/data/whosonfirst-data-postalcode-us-latest.db"],
})

const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

صفِّ النتائج باستخدام `near` لتعزيز الترتيب حسب المسافة مع حد نصف قطر اختياري، أو مرّر `bbox` لتقاطع مربعات الإحاطة R*Tree. تطابق الرموز العادية عبارات، بينما يُنفّذ وجود `*` في النهاية بحث بادئة في FTS5 (مثل `"902*"`).

## بناء فهرس FTS5

لا تتضمّن توزيعات SQLite الأصلية من Who's On First فهرس FTS5. أنشئ `place_search` و`place_bbox` مرة واحدة باستخدام `mailwoman gazetteer build fts <path>` أو برمجياً:

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

يتحقّق `WOFSQLitePlaceLookup` عند الإنشاء من أن كل قاعدة بيانات تحتوي على جدول `spr` تحتوي أيضاً على جدول `place_search` واسم مخطط قابل للتوجيه، فيفشل مبكراً بدلاً من إعادة نتائج فارغة بصمت.

## قدرات إضافية

| الصادر / المسار الفرعي                                     | الدور                                                                       |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| `WOFCandidateTableLookup`                                  | بحث بخطوة واحدة فوق جداول مرشحين مبنية مسبقاً                                |
| `WOFReverseGeocoder`                                       | ترميز جغرافي عكسي عبر النقطة داخل المضلّع ومربع الإحاطة                       |
| `WOFPolygonStore` (`./polygon-store`)                      | استعلامات مخزّنة مؤقتاً لهندسات مضلّعات GeoJSON ودالة `containsPoint`           |
| `placesIntersecting` (`./extent`)                          | تقاطع نطاقات مربعات الإحاطة والمضلّعات مع نسب التغطية                         |
| `resolvePlacePopulations` (`./population`)                 | استعلامات معيارية لعدد السكان مع مصدر سنة الإصدار                             |
| `@mailwoman/resolver-wof-sqlite/fst`                       | قارئ ومُسلسِل FST v7 للإكمال التلقائي دون اتصال وأولويات المفكّك                |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | قارئ غير متزامن لنقاط العناوين بالمفاتيح مشترك بين Node والمتصفحات وWorkers |

يمتلك كل كائن `WOFSQLitePlaceLookup` اتصال `node:sqlite` تسلسلياً واحداً. للخوادم المتزامنة، أنشئ كائن بحث واحداً لكل worker أو خانة في التجمع (pool).

## إسناد البيانات

بيانات Who's On First مرخّصة تحت [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/). يجب على التطبيقات التي تعرض نتائج Who's On First المحلولة تضمين إسناد مثل:

> بيانات الأماكن من [Who's On First](https://whosonfirst.org/) © Mapzen والمساهمون، CC-BY 4.0.

## حزم ذات صلة

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — محرك الترتيب والتماسك على مستوى الشجرة
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — النظير المخصّص للمتصفح عبر WebAssembly
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — عميل SQLite مُنمّط باستخدام Kysely
- [وثائق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص بترخيص مزدوج تحت `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license). بيانات Who's On First مرخّصة بشكل منفصل تحت CC-BY 4.0.

</div>
