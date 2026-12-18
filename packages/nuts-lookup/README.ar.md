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
