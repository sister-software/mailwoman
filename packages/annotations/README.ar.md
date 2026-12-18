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

# @mailwoman/annotations

أثرِ أي إحداثي جغرافي مرمّز بالمناطق الزمنية، ورموز UN/LOCODE، ومناطق NUTS، وتنسيقات الإحداثيات (DMS وMGRS وgeohash وMaidenhead وWeb Mercator)، والعملة، ورموز الاتصال الدولية، وأوقات الشمس — ثم قم بالتسلسل مرة واحدة إلى camelCase أصلي، أو JSON متوافق مع OpenCage، أو JSON-LD من نوع `Place` وفق schema.org.

## التثبيت

```sh
npm install @mailwoman/annotations
```

## البدء السريع

```ts
import { composeAnnotators, toOpenCage, toSchemaOrg, type Annotator } from "@mailwoman/annotations"

const flagAnnotator: Annotator = ({ countryCode }) => (countryCode === "US" ? { flag: "🇺🇸" } : {})

const annotate = composeAnnotators([flagAnnotator])
const set = await annotate({ lat: 38.8977, lon: -77.0365, countryCode: "US" })

toOpenCage(set) // { flag: "🇺🇸" }
toSchemaOrg({
	lat: 38.8977,
	lon: -77.0365,
	streetAddress: "1600 Pennsylvania Ave NW",
	locality: "Washington",
	region: "DC",
	postalCode: "20500",
	countryCode: "US",
})
```

## آلية العمل

ينفّذ كل مزوّد إثراء توقيع `Annotator` بالشكل `(input: AnnotatorInput) => Partial<AnnotationSet>` ويعيد الحقول التي يملكها فقط. تشغّل الدالة `composeAnnotators()` جميع المعلّقين بالتوازي، وتدمج نتائجهم في `emptyAnnotationSet()`، وتعزل الإخفاقات بحيث لا يؤدي استثناء من أحد المزوّدين إلى تعطيل الاستجابة أبدًا.

تتوفر المعلّقات الجاهزة في حزم مستقلة:

- [`@mailwoman/timezone-lookup`](https://www.npmjs.com/package/@mailwoman/timezone-lookup) — المنطقة الزمنية IANA وفارق UTC
- [`@mailwoman/nuts-lookup`](https://www.npmjs.com/package/@mailwoman/nuts-lookup) — رموز المناطق الإحصائية الأوروبية NUTS
- [`@mailwoman/un-locode-lookup`](https://www.npmjs.com/package/@mailwoman/un-locode-lookup) — رموز التجارة والنقل UN/LOCODE
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) و[`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — إسقاطات الإحداثيات والبيانات المرجعية للبلدان

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
