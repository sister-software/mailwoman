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
