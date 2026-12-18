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

# @mailwoman/react

أنشئ واجهات لتحليل العناوين، والترميز الجغرافي، واستكشاف نوايا نقاط الاهتمام (POI) في React باستخدام مستكشفات جاهزة للتشغيل، ومكوّنات عرض خالصة، وخطافات بدون واجهة (headless hooks).

لا يستورد أي مكوّن ملفات CSS تلقائيًا، مما يُبقي عمليات الاستيراد من الجذر آمنة للتصيير من جهة الخادم (SSR) وبيئة Node.js. كما تبقى الاعتماديات الثقيلة مثل WASM العصبي وSQLite وMapLibre خارج الحزمة الجذرية.

## التثبيت

```sh
npm install @mailwoman/react react react-dom
```

## البدء السريع

### مستكشف نوايا نقاط الاهتمام دون اتصال

يصنّف `POIExplorer` استعلامات نقاط الاهتمام النصية الحرة، ويستخرج الفئات أو العلامات التجارية، ويولّد استعلامات OverpassQL بالكامل دون اتصال بالإنترنت، ومن دون أي طلبات شبكية أو أوزان نماذج:

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

مرّر دالة الاستدعاء الاختيارية `runLiveSearch` عندما ترغب أيضًا في الحصول على نتائج فورية من `poi.db`.

### مستكشف تحليل العناوين وتحديد المواقع

يتصل `PipelineExplorer` بأي خادم خلفي للتحليل وتحديد المواقع عبر `PipelineRuntime` محقون — سواء كان خادم [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) مستضافًا، أو نقطة نهاية محلية، أو [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime):

```tsx
import { PipelineExplorer, type PipelineRuntime } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

const runtime: PipelineRuntime = {
	ready: true,
	parseStageLabels: ["Parsing address", "Resolving place"],
	async runParse(input, { onStage }) {
		onStage(0)
		const response = await fetch("https://api.mailwoman.post/parse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ address: input }),
		})
		const data = await response.json()
		onStage(1)
		return {
			input,
			nodes: data.tree.roots,
			candidates: [],
		}
	},
}

export function AddressParserPage() {
	return <PipelineExplorer runtime={runtime} defaultAddress="1600 Amphitheatre Parkway, Mountain View, CA 94043" />
}
```

## الخطافات دون واجهة واللبنات الأساسية

ركّب واجهات مستخدم مخصّصة مباشرة من الخطافات المصدَّرة والمكوّنات الخالصة:

- **الخطافات:** `usePOISearch` و`useParsePipeline` و`useReleaseRuntime`.
- **المكوّنات:** `ComponentTable` و`ResolvedPlace` و`CandidatePicker` و`SubjectPanel` و`OverpassBlock` و`LiveResultsBlock` و`KindBadge` و`PresetChips` و`CopyButton` و`LoadingIndicator`.
- **مكوّنات الخرائط:** استورد مكوّنات الخرائط المدعومة بـ MapLibre من `@mailwoman/react/map` (تتطلب الاعتماديات النظيرة الاختيارية `maplibre-gl` و`react-map-gl`) بحيث تبقى MapLibre خارج التطبيقات التي تقتصر على تحليل العناوين.

## الأنماط والسمات

استورد `@mailwoman/react/styles.css` مرة واحدة في جذر تطبيقك. تستخدم ورقة الأنماط فئات `mw-` بسيطة تعتمد على خصائص CSS المخصصة (يتم استيراد `@mailwoman/react/tokens.css` تلقائيًا).

- اضبط `data-theme="dark"` على عنصر `<html>` لتفعيل الوضع الداكن.
- استورد `@mailwoman/react/fonts.css` اختياريًا لاستخدام سلم الخطوط المضمّن.

## الترخيص

مرخّص بترخيص مزدوج تحت `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
