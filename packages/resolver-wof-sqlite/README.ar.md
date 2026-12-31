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

# @mailwoman/resolver-wof-sqlite

واجهة خلفية سريعة بـ SQLite لدليل الأماكن [Who's On First](https://whosonfirst.org/) لبيئة Node.js. تحل استعلامات الأماكن باستخدام FTS5 ومربعات الإحاطة R*Tree وجداول المرشحين، وتتضمّن مطابقات أماكن FST v7 وفحص الاحتواء داخل المضلّعات والترميز الجغرافي العكسي وقارئات نقاط العناوين المفهرسة بالمفاتيح.

## التثبيت

```sh
npm install @mailwoman/resolver-wof-sqlite
```

يتطلب Node.js 22 أو أحدث لوحدة `node:sqlite` المدمجة.

## البدء السريع

```ts
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFCandidateTableLookup({
	databasePath: "/path/to/candidate.db",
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

## المرشحات الجغرافية وتصحيح الأخطاء الإملائية

يحلّ `WOFCandidateTableLookup` الأماكن الإدارية والأسماء البديلة والرموز البريدية من ملف `candidate.db` واحد، مع تصحيح الأخطاء الإملائية عبر `candidate_del1` والترشيح الاختياري عبر `near` و`bbox`.

```ts
const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

## بناء فهرس `place_bbox` للترميز الجغرافي العكسي

لا تتضمّن توزيعات SQLite الأصلية من Who's On First فهرس R*Tree لـ `place_bbox`. يُنشئ الأمر `mailwoman gazetteer build admin` هذه الفهارس تلقائياً، أو يمكنك بناؤها برمجياً:

```ts
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/admin-global-priority.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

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

يمتلك كل كائن `WOFCandidateTableLookup` اتصال `node:sqlite` تسلسلياً واحداً. للخوادم المتزامنة، أنشئ كائن بحث واحداً لكل worker أو خانة في التجمع (pool).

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
