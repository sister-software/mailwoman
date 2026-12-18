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

# @mailwoman/soil

استعلم عن توزيعات قدرة التربة الزراعية من بيانات USDA NRCS SSURGO عند أي إحداثيات في الولايات المتحدة. توفر هذه الحزمة قارئ SQLite مفهرسًا بـ H3 وخط أنابيب بناء لقاعدة البيانات `soil.db`، مع الحفاظ على خلائط التربة متعددة المكونات وتواريخ المسح وحالات الغياب الصريحة.

## التثبيت

```sh
npm install @mailwoman/soil
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البدء السريع

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## الإمكانات

- **توزيعات القدرة الموزونة بالمساحة:** تحتوي معظم وحدات خرائط SSURGO على عدة مكونات تربة. تخزّن كل خلية H3 بدقة 9 القيم `classShares` و`topClass` و`topClassShare` و`otherShare` و`mappedShare` حتى يرى المستدعون دائمًا نسبة الخلية التي تدعم الفئة السائدة.
- **خمس حالات قراءة مميزة:** تفصل بين الأراضي المصنفة على أنها لا تصلح للزراعة (الفئة `"8"` في `classShares`) وبين `unratedShare` و`notRateableShare` (المياه والصخور) و`noDataShare` (`NOTCOM`/`NOTPUB`) و`unknown` خارج التغطية الممسوحة.
- **مصدرية مسح مزدوجة التاريخ:** تسجّل لكل منطقة مسح كلاً من تاريخ التحديث الجدولي السنوي لدى NRCS (`saverest`) وتاريخ المسح الميداني الأساسي (`surveySourceDate`) والعنوان ومقاييس الخرائط.
- **مفردات الأراضي الزراعية الشرطية كما وردت حرفيًا:** تحافظ على سلاسل الأراضي الزراعية الصادرة عن NRCS كاملةً إلى جانب `FarmlandScope` (`farmlandScope`) للتمييز بين الأراضي الزراعية الممتازة المحددة وطنيًا والتصنيفات على مستوى الولاية والمستوى المحلي.
- **حدود صريحة للمنتج:** تتضمن كل قراءة تنبيهات NRCS بأن البيانات للتخطيط فقط في `reading.limits` لأن بيانات SSURGO لا تغني عن فحص التربة في الموقع.

## بناء قاعدة البيانات

أنشئ وتحقق من منطقة مسح واحدة أو ولاية كاملة مقابل USDA Soil Data Access باستخدام أداة سطر الأوامر [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## إسناد البيانات

بيانات مسح التربة هي معلومات عامة صادرة عن U.S. Department of Agriculture, Natural Resources Conservation Service (USDA NRCS SSURGO). تخزّن كل قاعدة بيانات مبنية نص الإسناد الذي تطلبه الجهة في `layer_manifest.attribution`:

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
