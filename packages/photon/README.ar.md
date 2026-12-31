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
