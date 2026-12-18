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

# @mailwoman/match

طابِق السجلات وأزل التكرارات عبر مجموعات البيانات غير المنتظمة باستخدام بدائيات قابلة للتركيب لـ **الحجب والتسجيل والتجميع**. قارن الإحداثيات المحلولة إلى جانب الأسماء والمعرّفات بحيث ترتبط السجلات في الموقع نفسه حتى عندما تختلف سلاسل عناوينها.

## التثبيت

```sh
npm install @mailwoman/match
```

## البداية السريعة

```ts
import {
	DEFAULT_DISTANCE_LEVELS,
	block,
	cluster,
	distanceComparison,
	exactKey,
	geoCellKey,
	scorePair,
	similarityComparison,
} from "@mailwoman/match"

const { pairs } = block(records, [geoCellKey((r) => r.coordinate), exactKey((r) => r.postalCode)])

const model = {
	lambda: 0.01,
	comparisons: [
		distanceComparison({ name: "distance", extract: (r) => r.coordinate, levels: DEFAULT_DISTANCE_LEVELS }),
		similarityComparison({
			name: "name",
			extract: (r) => r.name,
			levels: [
				{ label: "exact", minSimilarity: 1, m: 0.8, u: 0.01 },
				{ label: "high", minSimilarity: 0.88, m: 0.15, u: 0.03 },
				{ label: "different", minSimilarity: 0, m: 0.05, u: 0.96 },
			],
		}),
	],
}

const links = pairs.map(([a, b]) => ({ a, b, weight: scorePair(model, a, b).weight }))
const groups = cluster(records, links, { threshold: 2, linkage: "average" })
```

## مراحل خط المعالجة

- **الحجب** — تُنشئ الدوال `block()` و`geoCellKey()` و`exactKey()` و`conjunction()` أزواجًا مرشحة خالية من التكرار مع إظهار الكتل ذات الحجم الزائد عبر `droppedBlocks`.
- **التسجيل** — تحسب الدوال `scorePair()` و`decide()` و`jaroWinkler()` و`nameSimilarity()` و`distanceComparison()` و`spatialComparison()` أوزان لوغاريتم الأرجحية وفق Fellegi-Sunter لكل حقل واحتمالات التطابق.
- **المعايرة دون تسميات** — تقدّر الدالة `estimateParameters()` أوزان `m`/`u` باستخدام خوارزمية تعظيم التوقع (EM)، وتزيد `buildTermFrequencyTable()` + `withTermFrequency()` وزن القيم النادرة تلقائيًا.
- **التجميع والنماذج المتعلَّمة** — تدعم الدالة `cluster()` خوارزمية union-find (`"single"`) والربط المتوسط (`"average"`)، وتختار `representative()` سجلًا معياريًا، وتوفر `trainGBT()` + `gbtScore()` أشجار تعزيز متدرج خفيفة الوزن.

للحصول على خط معالجة متكامل من CSV إلى GeoJSON مبني على هذه البدائيات، استخدم [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution). اجمعه مع [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) للربط الحتمي بالتطابق التام، ومع [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) لموحِّدات الحقول.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
