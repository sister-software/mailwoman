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
