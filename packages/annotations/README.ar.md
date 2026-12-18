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
