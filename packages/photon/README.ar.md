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

# @mailwoman/photon

وفّر واجهة برمجة تطبيقات للإكمال التلقائي والترميز الجغرافي العكسي متوافقة مع Photon فوق Mailwoman وتعيد استجابات GeoJSON `FeatureCollection` — دون الحاجة إلى Elasticsearch.

ضع `@mailwoman/photon` خلف عناصر البحث على الخرائط مثل `leaflet-control-geocoder` أو [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)، أو استخدمه مع [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) لعمليات البحث المنظّمة.

## البدء السريع

نزّل معجم الأماكن العالمي مرة واحدة، ثم شغّل الخادم:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

اختبر الاستعلامات الأمامية والعكسية فورًا:

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

هل ترغب في تجربته قبل الاستضافة الذاتية؟ اختبره عبر نقطة النهاية التجريبية المستضافة على [https://photon.mailwoman.post](https://photon.mailwoman.post).

أو ثبّته في مشروع Node.js:

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## نقاط النهاية

| نقطة النهاية    | السلوك                                                                    |
| --------------- | ------------------------------------------------------------------------- |
| `/`             | صفحة HTML رئيسية تتضمّن فهرس نقاط النهاية وأمثلة للاستعلامات                 |
| `/api`          | ترميز جغرافي أمامي وإكمال أثناء الكتابة بصيغة GeoJSON `FeatureCollection` |
| `/reverse`      | بحث عكسي عبر `lat`/`lon` بصيغة GeoJSON `FeatureCollection`                |
| `/openapi.json` | مستند OpenAPI 3.1 حي                                                      |

تمرّ الاستعلامات عبر طبقة الإكمال التلقائي FST وخط معالجة التحليل ثم الاستدلال في Mailwoman.

## التضمين في خادمك الخاص

توفّر الحزمة `@mailwoman/photon` تطبيق Hono يعتمد على معيار الويب `fetch`:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

تكون إعدادات CORS المفتوحة (`Access-Control-Allow-Origin: *`) مفعّلة افتراضيًا لعناصر الخرائط في المتصفح. عطّلها باستخدام `--no-cors` (أو `createPhotonApp(engine, { cors: false })`) عندما يتولى وكيل عكسي إدارة ترويسات CORS.

## مصدر الإحداثيات وإسناد OSM

تتضمّن المعالم الأساسية المحلّلة من سجل نقاط العناوين أو استيفاء الشوارع خاصية `mailwoman.coordinate_source`. عندما يربط المشغّل طبقات OpenStreetMap محلية ضمن `$MAILWOMAN_DATA_ROOT/db/osm/`، تتضمّن المعالم المتأثرة أيضًا `mailwoman.attribution` (`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`) لعناصر إسناد الخرائط. لا تُصدر عمليات النشر الخالية من طبقات OSM أي بيانات أو إسناد لـ OSM أبدًا. راجع [مرجع واجهات HTTP](https://mailwoman.post/reference/http).

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
