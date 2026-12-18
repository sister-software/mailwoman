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

# @mailwoman/entity-resolution

أزل التكرارات واربط مجموعات بيانات جهات الاتصال والمؤسسات غير المنتظمة باستخدام الإحداثيات المحلولة والمعرّفات المهيكلة. استوعب الصفوف الجدولية، وشغّل خط المعالجة الكامل للحجب والتسجيل والتجميع باستخدام مُقيِّم مُعايَر، وصدّر الكيانات المعيارية إلى GeoJSON أو خرائط تفاعلية.

## التثبيت

```sh
npm install @mailwoman/entity-resolution
```

## البداية السريعة

```ts
import { ingestRows, resolveEntities, toGeoJSON } from "@mailwoman/entity-resolution"

const records = await ingestRows(
	rows,
	{ organization: "Provider Name", address: ["Street Address", "City", "State", "ZIP"] },
	{ geocodeAddress }
)

const { entities, candidatePairs, droppedBlocks } = resolveEntities(records)
const featureCollection = toGeoJSON(entities)
```

مرّر `geocodeAddress` إلى `ingestRows()` ليتم إرفاق الإحداثيات قبل تشغيل الحجب. تعمل الدالة `resolveEntities()` بشكل متزامن وتتخطى الكيانات غير المُرمَّزة جغرافيًا عند التصدير باستخدام `toGeoJSON()`.

## الإعدادات الافتراضية لخط المعالجة

- **الحجب الجغرافي أولًا** — خلايا شبكة مكانية موسَّعة بالجوار مقترنة بمفاتيح معيارية للعنوان والهاتف والبريد الإلكتروني.
- **التسجيل المُعايَر** — يأتي مزودًا افتراضيًا بنموذج أشجار تعزيز متدرج مدرَّب مسبقًا (`DEDUP_GBT_MODEL`) عند عتبة اللوغيت الموصى بها (`DEDUP_GBT_META.recommendedThreshold`)، إلى جانب Fellegi-Sunter EM دون تسميات والترجيح بتكرار المصطلحات.
- **التجميع والتصدير** — تجميع بالربط المفرد أو الربط المتوسط، ودالة `reconcile()` للمطابقة عبر مجموعات البيانات، و`toGeoJSON()`، وملف MapLibre HTML مستقل عبر `toMapHTML()`.

## استخدام سطر الأوامر

شغّل تحليل الكيانات من واجهة سطر الأوامر [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

راجع [دليل مطابقة السجلات](https://mailwoman.post/guides/match-records)، و[`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match)، و[`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record)، و[`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) للاطلاع على وحدات البناء منخفضة المستوى.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
