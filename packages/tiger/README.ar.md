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

# @mailwoman/tiger

حلّل ونسّق معرّفات GEOID الخاصة بتعداد الولايات المتحدة (US Census)، وتحقق من رموز FIPS للولايات والأقاليم، وأنشئ مسارات ملفات shapefile من TIGER/Line، واجلب ملفات المعجم الجغرافي الوطنية للتعداد مع أنواع TypeScript كاملة.

## التثبيت

```sh
npm install @mailwoman/tiger
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البدء السريع

```ts
import { FIPSStateCode, formatGeoID, parseGeoID, StateName, TIGERLevel, TIGERStateLevelZIPPath } from "@mailwoman/tiger"

const parsed = parseGeoID("482012231001050")
console.log(parsed?.state_code, parsed?.county_code, parsed?.tract_code, parsed?.block_code)
// "48" "201" "223100" "1050"

console.log(formatGeoID(parsed!)) // "482012231001050"
console.log(StateName.TX, FIPSStateCode.TX) // "Texas" "48"

const zipPath = TIGERStateLevelZIPPath(FIPSStateCode.TX, TIGERLevel.Tract, 2023)
// "/geo/tiger/TIGER2023/TRACT/tl_2023_48_tract.zip"
```

## الإمكانات

- **تحليل وتنسيق GEOID:** تتعامل الدوال `parseGeoID` و`parseFIPSBlockGeoID` و`parseFIPSTractGeoID` و`formatGeoID` و`isGeoIDComponent` مع معرّفات الولاية والمقاطعة والتقسيم الفرعي للمقاطعة والمنطقة التعدادية (tract) ومجموعة الكتل وكتلة التبويب المكونة من 15 رقمًا بأنواع TypeScript مميّزة (branded).
- **سجلات الولايات والأقاليم الأمريكية:** تصدّر `FIPSStateCode` و`FIPSTerritoryCode` و`AdminLevel1Code` و`StateAbbreviation` و`TerritoryAbbreviation` و`StateName` ومُتحققات الأنواع (`isStateFIPSCode` و`isStateAbbreviation` و`isStateLevelAbbreviation`).
- **جداول بيانات TIGER الوصفية:** تتضمن رموز فئات المعالم MAF/TIGER المُنمّطة (`class-code`)، وأوصاف المناطق القانونية/الإحصائية (`legal-statistical-area`)، ورموز الحالة الوظيفية (`functional-status`).
- **بيانات ملفات TIGER/Line:** تُولّد مسارات الأرشيف القياسية لمكتب التعداد وبيانات ملفات shapefile لكل ولاية عبر `TIGERStateLevelFileName` و`TIGERStateLevelZIPPath` و`TIGERNationZIPPath` و`TIGERStateManifest` و`parseTIGERRelease`.
- **حزمة تطوير التنزيل والمعجم الجغرافي (`@mailwoman/tiger/sdk/*`):** تجلب ملفات shapefile من TIGER/Line وتحلل ملفات المعجم الجغرافي الوطنية لتعداد الولايات المتحدة (`place` و`cousubs` و`cbsa`) مع جداول التطابق بين GNIS وGEOID.

## إسناد البيانات

ملفات TIGER/Line Shapefiles وGazetteer Files الصادرة عن US Census Bureau هي أعمال لحكومة الولايات المتحدة وتقع في الملك العام بموجب 17 U.S.C. § 105.

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
