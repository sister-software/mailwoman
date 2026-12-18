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
