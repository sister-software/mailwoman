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

# @mailwoman/cartographer

أنشئ أنماط خرائط متجهية لـ MapLibre GL مدعومة بخرائط الأساس من Protomaps، والسمتين الفاتحة والداكنة لـ Mailwoman، وطبقات تراكب جغرافية جاهزة للاستخدام.

## التثبيت

```sh
npm install @mailwoman/cartographer
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البداية السريعة

أنشئ نمط MapLibre GL مستقلًا من مجموعة بلاطات Protomaps العالمية:

```ts
import { createBasemapStyle, createNativeBasemapStyle } from "@mailwoman/cartographer"

const standalone = createBasemapStyle({
	style: "mailwoman",
	lang: "en",
	tileJSON: {
		tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
		minzoom: 0,
		maxzoom: 15,
	},
})

const mapStyle = createNativeBasemapStyle({
	tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
	colorMode: "dark",
	variant: "street",
	lang: "ja",
})
```

## الإمكانات

- **أنماط خرائط أساس مستقلة (`createBasemapStyle`، `createNativeBasemapStyle`):** تولّد كائنات `StyleSpecification` أحادية المصدر لـ MapLibre GL لأنماط Protomaps القياسية (`light`، `dark`، `white`، `grayscale`، `black`) وسمتي Mailwoman ‏`mailwoman` و`mailwoman-dark` مع تسميات مترجمة.
- **تركيب أنماط متعددة المصادر (`StyleSpecificationComposer`):** يدمج البلاطات المتجهية الأساسية مع مصادر اختيارية للشوارع والمباني والغطاء الأرضي والأشجار وقياس الأعماق ونموذج الارتفاعات الرقمي (DEM) للتضاريس، مع الرجوع تلقائيًا إلى مجموعة البلاطات الأساسية عند غياب المجموعات المنفصلة.
- **لوحات ألوان وسمات مخصصة (`MailwomanBaseFlavor`، `MailwomanDarkFlavor`، `GuideMapPalette`):** توفر أنماطًا فاتحة وداكنة مستوحاة من خرائط الإرشاد اليابانية إلى جانب أدوات مساعدة للخطوط والرموز (sprites) والألوان.
- **طبقات تراكب جغرافية:** تتضمن تعريفات طبقات MapLibre جاهزة مسبقًا لمناطق وكتل تعداد الولايات المتحدة US Census TIGER (`TIGERLayers`) ومستويات توافر النطاق العريض لدى FCC (`BroadbandDataCollectionLayers`، `createBDCLayer`).
- **أدوات مساعدة للبلاطات:** تصدّر مخططات TileJSON وأدوات إحداثيات البلاطات ضمن `@mailwoman/cartographer/tiles/*`.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية بموجب AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
