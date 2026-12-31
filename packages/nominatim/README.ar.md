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

# @mailwoman/nominatim

شغّل واجهة برمجة تطبيقات للترميز الجغرافي الأمامي والعكسي متوافقة مع Nominatim فوق Mailwoman — دون الحاجة إلى PostgreSQL أو عمليات استيراد `osm2pgsql`.

وجّه أي عميل Nominatim حالي (`geopy` أو Leaflet أو شيفرة HTTP مخصّصة) إلى `@mailwoman/nominatim` لتحصل على ترميز جغرافي منظّم بالإضافة إلى تعليقات توضيحية غنية بنمط OpenCage جاهزة للاستخدام الفوري.

## البدء السريع

نزّل معجم الأماكن العالمي مرة واحدة، ثم شغّل الخادم:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

استعلم عنه من أي عميل Nominatim:

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

أو ثبّته في مشروع Node.js:

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## نقاط النهاية

| نقطة النهاية    | السلوك                                                    | الحالة |
| --------------- | --------------------------------------------------------- | ------ |
| `/`             | صفحة HTML رئيسية تتضمّن فهرس نقاط النهاية وأمثلة للاستعلامات | متاحة  |
| `/search`       | ترميز جغرافي أمامي منظّم وبالنص الحر عبر `q`               | متاحة  |
| `/reverse`      | ترميز جغرافي عكسي بنمط النقطة داخل المضلع عبر `lat`/`lon` | متاحة  |
| `/status`       | فحص الحالة وتواريخ بناء قواعد البيانات المضمّنة            | متاحة  |
| `/openapi.json` | مستند OpenAPI 3.1 حي                                      | متاحة  |
| `/lookup`       | تحليل معرّفات الأماكن المعروفة                              | مخطّطة  |

يحلّل `addressdetails=1` التفاصيل حتى مستوى `house_number` و`road` عند توفّرهما. هل تحتاج إلى الإكمال التلقائي أثناء الكتابة؟ استخدم هذه الحزمة مع [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon).

## التضمين في خادمك الخاص

الحزمة `@mailwoman/nominatim` مستقلة عن المحرك وتوفّر تطبيق Hono يعتمد على معيار الويب `fetch`:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

تكون إعدادات CORS المفتوحة (`Access-Control-Allow-Origin: *`) مفعّلة افتراضيًا لعملاء المتصفح. مرّر `--no-cors` (أو `createNominatimApp(engine, { cors: false })`) خلف وكيل عكسي يتولى إدارة ترويسات CORS.

## التعليقات التوضيحية الغنية وحداثة البيانات

- **حقل `annotations` بنمط OpenCage:** يشمل DMS وMGRS وgeohash وMaidenhead وإحداثيات Mercator وأوقات الشمس واتجاه القبلة والعَلَم ورمز الاتصال الدولي والعملة، بالإضافة إلى المنطقة الزمنية وفق IANA وUN/LOCODE ورموز EU NUTS عند تثبيت حزمها.
- **مصدر البيانات المدمج في `/status`:** يعرض `data_updated` من `layer_manifest` المختوم لكل قاعدة بيانات إلى جانب جرد أصلي في `mailwoman.artifacts` لتعرف دائمًا تواريخ البناء الدقيقة.
- **مصدر الإحداثيات وإسناد OSM:** تتضمّن نتائج نقاط العناوين حقل `mailwoman.coordinate_source`. عندما يربط المشغّل طبقات OpenStreetMap محلية ضمن `$MAILWOMAN_DATA_ROOT/db/osm/`، تضيف النتائج المتأثرة تلقائيًا إسناد ODbL إلى `licence`. لا تُصدر عمليات النشر الخالية من طبقات OSM أي بيانات أو إسنادات لـ OSM أبدًا. راجع [مرجع واجهات HTTP](https://mailwoman.post/reference/http).

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
