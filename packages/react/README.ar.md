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
