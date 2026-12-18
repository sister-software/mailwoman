<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/react

在 React 中使用开箱即用的探索器、纯展示组件和无头 Hooks 构建地址解析、地理编码和 POI 意图识别界面。

没有任何组件会自动导入 CSS，因此根入口导入对服务端渲染（SSR）和 Node.js 保持安全。体积较大的神经 WASM、SQLite 和 MapLibre 依赖不会进入根打包产物。

## 安装

```sh
npm install @mailwoman/react react react-dom
```

## 快速开始

### 离线 POI 意图探索器

`POIExplorer` 可在完全离线的情况下对自由文本 POI 查询进行分类、提取类别或品牌并生成 OverpassQL，无需任何网络调用或模型权重：

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

如果还需要来自 `poi.db` 的实时检索结果，可传入可选的 `runLiveSearch` 回调。

### 地址解析与地理定位探索器

`PipelineExplorer` 通过注入的 `PipelineRuntime` 连接到任意解析与定位后端——无论是托管的 [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) 服务、本地接口，还是 [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)：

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

## 无头 Hooks 与基础构建模块

直接使用导出的 Hooks 和纯组件组合自定义界面：

- **Hooks：** `usePOISearch`、`useParsePipeline` 和 `useReleaseRuntime`。
- **组件：** `ComponentTable`、`ResolvedPlace`、`CandidatePicker`、`SubjectPanel`、`OverpassBlock`、`LiveResultsBlock`、`KindBadge`、`PresetChips`、`CopyButton` 和 `LoadingIndicator`。
- **地图组件：** 从 `@mailwoman/react/map` 导入基于 MapLibre 的地图组件（需要可选对等依赖 `maplibre-gl` 和 `react-map-gl`），从而避免仅做地址解析的应用引入 MapLibre。

## 样式与主题

在应用根部导入一次 `@mailwoman/react/styles.css`。该样式表使用由 CSS 自定义属性驱动的普通 `mw-` 类名（会自动导入 `@mailwoman/react/tokens.css`）。

- 在 `<html>` 上设置 `data-theme="dark"` 即可启用深色模式。
- 可按需导入 `@mailwoman/react/fonts.css` 以使用内置排版比例体系。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 的源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
