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

# @mailwoman/osm

بناء والاستعلام محلياً عن قواعد بيانات نقاط عناوين OpenStreetMap على مستوى المبنى لكل دولة انطلاقاً من مستخلصات Geofabrik بصيغة `.osm.pbf`. تحتوي هذه الحزمة على شيفرة برمجية فقط ولا تشحن أي بايت من بيانات OpenStreetMap.

## التثبيت

```sh
npm install mailwoman @mailwoman/osm
```

يتطلب Node.js `^24.22.3 || >=26.13.1`. كما يتطلب بناء قواعد البيانات من مستخلصات `.osm.pbf` توفّر GDAL (`ogr2ogr`) في متغير البيئة `PATH`.

## البدء السريع

ابنِ وفعّل قاعدة بيانات محلية لكل دولة عبر واجهة سطر الأوامر [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

افتح المستخلصات المبنية محلياً برمجياً باستخدام `OSMRegionDatabaseProvider`:

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## القدرات

- **استخراج يعتمد على نقاط العناوين أولاً:** يكتب الإحداثيات الدقيقة لعقد `addr:housenumber` ومراكز مضلعات المباني، دون توليد نطاقات أرقام منازل اصطناعية من نقاط متفرقة.
- **ذاكرة تخزين مؤقت LRU محدودة للمقابض:** يخزّن `OSMRegionDatabaseProvider` مؤقتاً حتى 16 مقبض دولة مفتوحاً (`maxOpenFiles`) مع ذاكرة صفحات SQLite بسعة 8 MiB لكل ملف (`cacheSizeKiB`)، ويحرّر المقابض المُستبعدة بشكل متزامن.
- **تطبيع الشوارع المتوافق مع اللغة والمنطقة:** يدعم طيّ أسماء الشوارع المراعي للإعدادات المحلية عبر `AU` و`CA` و`DE` و`FR` و`GB` و`ID` و`NL` و`NZ` و`PK` و`PL` و`VN` (`streetLocaleForOSMCountry`، `supportedOSMCountries`).
- **الاقتصاص على حدود الدولة:** يقتطع مستخلصات Geofabrik الإقليمية وفق حدود ADM0 حتى لا تتسرب البلدات الحدودية من الدول المجاورة إلى قاعدة بيانات دولة أخرى.
- **فحوصات سياسة التراخيص:** مرّر دالة ردّ نداء `admit` إلى `OSMRegionDatabaseProvider.create` أو اضبط `MAILWOMAN_DATA_POLICY=no-share-alike` لرفض قواعد البيانات الخاضعة لشرط المشاركة بالمثل عند بدء التشغيل.

## حدود ODbL ونسب OpenStreetMap

تُنشر بيانات OpenStreetMap بموجب رخصة [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL).

- **حزمة npm للشيفرة فقط:** لا تحتوي هذه الحزمة على أي مستخلصات أو قواعد بيانات أو بيانات اختبارية من OpenStreetMap. وبموجب القسم 2.3(a) من رخصة ODbL، يبقى البرنامج المستخدم لبناء قاعدة البيانات أو قراءتها خاضعاً لترخيص شيفرة Mailwoman.
- **قواعد البيانات المشتقة المحلية:** تُعد كل قاعدة بيانات مبنية قاعدة بيانات مشتقة (Derivative Database) من OpenStreetMap تُنشأ على جهازك من مستخلص Geofabrik تقوم بتنزيله. لا تنشر Mailwoman قواعد بيانات OpenStreetMap مبنية مسبقاً، ولا يحتوي المعجم الجغرافي الأساسي في Mailwoman على أي بيانات من OpenStreetMap.
- **التزامات النسب والمشاركة بالمثل:** عند الاستخدام العام لقاعدة بيانات OpenStreetMap مبنية أو خدمة ترميز جغرافي عامة تعتمد عليها، يجب نسب الفضل إلى `© OpenStreetMap contributors` مع رابط إلى [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) والوفاء بالقسمين 4.4 و4.6 من ODbL. وتسجّل كل قاعدة بيانات مبنية `ODbL-1.0` ورابط مصدرها وبصمة SHA-256 الخاصة بها في `layer_manifest`. راجع [دليل نسب OpenStreetMap](https://mailwoman.post/resources/osm/attribution) للتفاصيل الكاملة.

## الترخيص

مرخّص ترخيصاً مزدوجاً بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
