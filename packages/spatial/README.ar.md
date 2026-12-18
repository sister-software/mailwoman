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
