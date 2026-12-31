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

# mailwoman

<p dir="ltr">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

حلّل العناوين الدولية، ورمّزها جغرافيًا، وطابق السجلات دون اتصال في Node.js والحاويات والمتصفحات.

تُثبَّت حزمة `mailwoman` عبر أمر `npm install` واحد، وتضم أداة سطر الأوامر (CLI)، ومكتبة TypeScript، والنموذج العصبي العالمي بحجم ~22 MiB الذي يغطي أكثر من 215 منطقة بالكتابتين اللاتينية وCJK. اجمعها مع طبقات بيانات SQLite محلية للترميز الجغرافي للكوكب كاملًا بأقل من 1 GB RAM، أو مع `@mailwoman/match` و`@mailwoman/entity-resolution` لمطابقة السجلات وفق المكوّنات، أو مع خوادم Nominatim وPhoton وlibpostal وOGC API البديلة.

## البدء السريع

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

```sh
npm install mailwoman
```

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// {
//   house_number: "1600",
//   street: "Amphitheatre",
//   street_suffix: "Parkway",
//   locality: "Mountain View",
//   region: "CA",
//   postcode: "94043"
// }
```

يتطلب Node.js 24+ (`^24.24 || >=26.15.1`).

## آلية العمل

يقسّم Mailwoman فهم العناوين إلى جزأين متكاملين:

- **مُرمّز عصبي مدمج يتعلم القواعد البنيوية.** ينفّذ محوّل جذور بايتية يضم 22.6 مليون مُعامل تصنيف رموز BIO عبر مخطط بريدي من 49 وسمًا. وهو غير توليدي وحتمي وسريع على المعالج المركزي (CPU).
- **معجم جغرافي محلي يعرف الجغرافيا.** تربط قاعدة بيانات SQLite من Who's On First (مع تتبّع مصدر البيانات) المكوّنات المحلَّلة بأماكن وإحداثيات حقيقية.

تصل المعرفة الجغرافية عند الاستدلال بوصفها مرتكزات إدخال مرنة — فهي توجّه التصنيف دون أن تفرض نفسها على قرار النموذج. وتسجّل كل عقدة محلَّلة درجة ثقة من مفكك الترميز، ويمكن لجدول معايرة متزايدة اختياري تحويل الدرجات الخام إلى تكرارات مرصودة لإصدار نموذج مطابق.

## سطر الأوامر (CLI)

```sh
# Parse an address
mailwoman parse "123 Main St, Springfield, IL 62701"

# Parse with an explicit locale
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Pull the worldwide places gazetteer and geocode locally
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# List administrative places in a bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Search points of interest near an anchor place
mailwoman poi "Chinese restaurants in London"

# Deduplicate records across datasets
mailwoman registry run --sources config.json --out entities.geojson

# Inspect your local install and see one-command fixes
mailwoman doctor
```

## واجهة برمجة المكتبة

تحمّل الدالة `createParser` النموذج العالمي المدمج مرة واحدة وتبقيه جاهزًا عبر الاستدعاءات المتتالية. حرّر الموارد تلقائيًا باستخدام `await using`، أو احتفظ بنسخة واحدة داخل خادم طويل العمر واستدعِ `await parser[Symbol.asyncDispose]()` عند الإيقاف.

```ts
import { createParser, decodeAsJSON, decodeAsTuples } from "mailwoman"

await using parser = await createParser({
	locale: "en-US",
	caseNormalization: "title-case",
})

const result = await parser.parse("350 5th Ave, New York, NY 10118", {
	locale: "en-US",
	placerCountryUse: "filter",
})

const json = decodeAsJSON(result.tree)
const tuples = decodeAsTuples(result.tree)

for (const root of result.tree.roots) {
	console.log(`${root.tag}: "${root.value}" (${root.confidence.toFixed(2)})`)
}
```

يعيد كل استدعاء كائن `PipelineResult` يحتوي على:

- `tree` — شجرة `AddressTree` هرمية مع درجة ثقة لكل عقدة
- `kind` — نوع الاستعلام المكتشف (`structured_address`، و`postcode_only`، و`locality_only`، …) ودرجة الثقة
- `locale` — الإعداد المحلي المكتشف أو المحدَّد
- `queryShape` — المؤشرات البنيوية المسبقة للمدخل
- `timing` — تفصيل الزمن الفعلي لكل مرحلة

## الترميز الجغرافي للعناوين والطبقات المكانية

حمّل المعجم الجغرافي العالمي عبر `mailwoman data pull places`، أو ثبّت `@mailwoman/resolver-wof-sqlite` لتحليل الإحداثيات برمجيًا:

```sh
# Coordinate resolution (`mailwoman geocode` and `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

برمجيًا، اجمع بين `WOFCandidateTableLookup` (من `@mailwoman/resolver-wof-sqlite`) و`createWOFResolver` (من `@mailwoman/resolver`) ومرّر المُطابِق الجغرافي إلى `createRuntimePipeline` من `mailwoman/engine/runtime-pipeline`. عندها تحتوي الجذور المطابَقة في `result.tree` على `placeID` وإحداثيات.

عندما لا تتطابق أي طبقة لنقاط العناوين أو الاستيفاء على مستوى الشوارع، تتبع عملية المطابقة تدرجًا إداريًا للإحداثيات مضبوطًا وفق جغرافية كل بلد:

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germany                            →   postcode, locality, dependent_locality, region, country
all other countries                →   locality, dependent_locality, postcode, region, country
```

للنشر في المتصفح وبيئات Worker، راجع [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) للاستدلال عبر WASM SIMD (`model.mwn1`) وتشغيل Parser Web Worker خارج الخيط الرئيسي.

## تجميع نقاط الاهتمام (POI)

رتّب المدن أو المناطق أو البلدان من `poi-rollups.db` و`admin-global-priority.db` باستخدام `mailwoman/poi/aggregate`:

```ts
import { wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { aggregatePOIs, POIAggregateGroupBy, POIAggregateMetric } from "mailwoman/poi/aggregate"

using rollupsDB = await openBuiltClient<POIRollupDatabase>(poiRollupsDatabasePath())
using adminDB = await openBuiltClient<PopulationDatabase>(wofExtractPathsByName().adminGlobalPriority)

const result = await aggregatePOIs(
	{
		category: "Chinese restaurants",
		groupBy: POIAggregateGroupBy.Country,
		grouping: "europe",
		metric: POIAggregateMetric.PerCapita,
		limit: 10,
	},
	{ rollupsDB, adminDB }
)
```

## حزم المنظومة

تتوفر كل مرحلة من مراحل خط المعالجة وكل بيئة تشغيل في حزمة مستقلة، وتجمع حزمة `mailwoman` مكوّنات المنظومة الأساسية معًا لتعمل مباشرة دون إعداد إضافي.

| الحزمة                                                                                             | الدور                                                                                                                       |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | أداة CLI الجامعة ومكتبة `createParser`                                                                                      |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | منشئ مشاريع لسير عمل المتصفح وDocker والوكيل وإزالة التكرار وBYOD                                                           |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | الأنواع الأساسية ومنسق خط المعالجة ومفكك الترميز والقواميس                                                                    |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | بيئة تشغيل الاستدلال العصبي (Rust N-API `NativeNeuralRunner` افتراضيًا في Node مع ONNX Runtime كبديل، وWASM SIMD في المتصفحات) |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | أوزان نموذج الجذور البايتية العالمي المدمج en-US                                                                            |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | الجداول البريدية المرجعية وقواعد الدول وتنسيق العناوين                                                                      |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | محمّل إصدارات المتصفح وعميل المحلّل عبر Web Worker والحزم غير المتصلة                                                         |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | واجهة HTTP + OGC API موحّدة (Common وFeatures وSearch وDGGS) + OpenAPI 3.1                                                   |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | خادم MCP محلي لوكلاء الذكاء الاصطناعي                                                                                         |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | واجهة HTTP بديلة مباشرة متوافقة مع Nominatim                                                                                |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | واجهة HTTP بديلة مباشرة للإكمال التلقائي متوافقة مع Photon                                                                   |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | واجهة HTTP بديلة مباشرة للتحليل والتوسيع متوافقة مع libpostal                                                               |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | عنصر تحكم للترميز الجغرافي في MapLibre GL JS دون React ومحول HTTP                                                           |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | مكوّنات استكشاف لـ React وخطافات (Hooks) منفصلة عن الواجهة                                                                   |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | إزالة تكرار العناوين ومطابقة السجلات عبر مجموعات البيانات                                                                    |

## التوثيق

- [التوثيق والأدلة](https://mailwoman.post)
- [نظرة عامة على المنتج](https://mailwoman.post/product)
- [مستودع GitHub](https://github.com/sister-software/mailwoman)

## الترخيص

يُوزَّع بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية الخاصة بـ AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
