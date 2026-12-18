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

# @mailwoman/nuts-lookup

حوّل أي خط عرض وخط طول داخل الاتحاد الأوروبي إلى التسلسل الهرمي للمناطق الإحصائية Eurostat NUTS (المستويات 1 و2 و3) دون اتصال بالإنترنت خلال أجزاء من الثانية. ينفّذ استعلامات النقطة داخل المضلع عبر قاعدة بيانات `node:sqlite` محلية ويتكامل مباشرةً مع [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## التثبيت

```sh
npm install @mailwoman/nuts-lookup
```

## البدء السريع

أنشئ قاعدة بيانات SQLite للبحث من ملف GeoJSON لحدود NUTS من [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco)، ثم استعلم منها عبر سطر الأوامر أو Node:

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

نظراً لأن رموز NUTS متداخلة حسب البادئة (`DE3` → `DE30` → `DE300`)، تحدد دالة `explore()` أعمق مضلع يحتوي على النقطة وتستنتج مستوياته الأعلى تلقائياً. تُعيد الإحداثيات الواقعة خارج تغطية NUTS للاتحاد الأوروبي القيمة `null`.

## إسناد البيانات

مبني من ملفات حدود NUTS الخاصة بـ Eurostat GISCO (© EuroGeographics للحدود الإدارية). لا تتضمن هذه الحزمة أي بيانات حدود. أنشئ قاعدة البيانات من ملف GeoJSON الذي يوفره Eurostat.

## الترخيص

مرخّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشفرة المصدرية الخاصة بـ AGPL — انظر [mailwoman.post/license](https://mailwoman.post/license).

</div>
