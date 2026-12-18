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

# @mailwoman/spatial

الرياضيات الجغرافية المكانية، وتحليل الإحداثيات، وبرامج ترميز الشبكات المكانية لـ TypeScript. احسب مسافات الدائرة العظمى، وفهرس الإحداثيات باستخدام H3، ورمّز فوكسلات ثلاثية الأبعاد وفق Japan Ouranos Spatial ID v1.2، وحلّل سلاسل الإحداثيات وPlus Codes وDIGIPINs في حزمة واحدة.

## التثبيت

```sh
npm install @mailwoman/spatial
```

## البدء السريع

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## القدرات

| المجال                  | الصادرات                                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **المسافة والهندسة**    | `haversine` و`greatCircleDistance` و`GeoPoint` و`GeoBoundingBox` ومساعدات حساب المسافة للقطع وحواف الحلقات                 |
| **التعرّف على النقاط**   | `pointFromText` و`recognizePointQuery` للأرقام العشرية وDMS ومعرّفات `geo:` وPlus Codes وH3 وgeohashes وDIGIPIN وSpatial IDs |
| **فهرسة H3**            | `GeoPoint.toH3Cell` و`shortenH3Cell` و`expandH3Cell` و`shortCellToPoint` ومساعدات خلايا المضلعات فوق `@sister.software/h3`  |
| **Spatial ID v1.2**     | `parseSpatialID` و`encodeSpatialID` و`decodeSpatialID` و`spatialIDBounds` و`spatialIDParent` و`spatialIDChildren`          |
| **برامج ترميز الشبكات** | واجهة `SpatialGridCodec` التي تغطي H3 وOpen Location Code (`decodePlusCode`) وDIGIPIN وSpatial ID                          |
| **أنظمة الإحداثيات**     | تحويل OSGB36 (`@mailwoman/spatial/osgb36`) ومساعدات Well-Known Text/Binary وأدوات GeoJSON                                  |

## Spatial ID v1.2 والفوكسلات ثلاثية الأبعاد

يطبّق `@mailwoman/spatial/spatial-id` معيار IPA Ouranos Spatial ID v1.2 الياباني (`z/f/x/y` بإسقاط Web Mercator القياسي و`-z/f/x/y` بإسقاط Polar Transverse Mercator) باستخدام حسابات رياضية خالصة.

- تُعيد `decodeSpatialID(code)` الحدود الأفقية وفق WGS 84 (`[west, south, east, north]`) والحدود الرأسية `altitudeBoundsM` (`[minHeight, maxHeight]` بالأمتار فوق الجيويد)، جاهزة لمناطق الإحاطة في 3D Tiles.
- يتنقل `spatialIDParent` و`spatialIDChildren` عبر التسلسل الهرمي لشجرة الثمانيات المكوّنة من 8 فوكسلات مباشرة دون إعادة إسقاط الإحداثيات.

## حزم ذات صلة

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — محرك القواعد الكامن وراء `recognizePointQuery`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — رموز الدول ISO والجداول المرجعية البريدية
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — محلّل شجرة العناوين
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
