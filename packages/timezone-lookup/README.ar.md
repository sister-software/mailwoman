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

# @mailwoman/timezone-lookup

حّل أي خط عرض وطول إلى معرّف المنطقة الزمنية IANA وفارق التوقيت العالمي UTC الحالي دون اتصال بالإنترنت على الخادم. ينفّذ استعلامات سريعة لنقطة داخل مضلع مع تصفية مسبقة بصندوق الإحاطة عبر `node:sqlite`، ويحسب الفوارق باستخدام `Intl` الأصلي دون تبعية لقاعدة بيانات tz، ويتصل مباشرة مع [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## التثبيت

```sh
npm install @mailwoman/timezone-lookup
```

## البدء السريع

أنشئ قاعدة بيانات SQLite من إصدار GeoJSON لـ [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder)، ثم استعلم عنها من واجهة سطر الأوامر أو Node:

```sh
npx @mailwoman/timezone-lookup build --geojson combined-with-oceans.json --out timezone.db
npx @mailwoman/timezone-lookup --db timezone.db -- 40.7128 -74.0060
# {"timezone":"America/New_York","offsetSec":-18000}
```

```ts
import { TimezoneLookup, makeTimezoneAnnotator, offsetSecForTimezone } from "@mailwoman/timezone-lookup"

using lookup = new TimezoneLookup({ databasePath: "timezone.db" })
const tz = lookup.explore(35.6762, 139.6503) // "Asia/Tokyo"
const offsetSec = tz ? offsetSecForTimezone(tz) : null // 32400

const annotator = makeTimezoneAnnotator(lookup)
```

## إسناد البيانات

مبني من مضلعات [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) (بترخيص ODbL). تنطبق شروط الإسناد والمشاركة بالمثل على أي قاعدة بيانات مناطق زمنية مبنية تقوم بإعادة توزيعها.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
