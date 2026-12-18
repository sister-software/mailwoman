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
