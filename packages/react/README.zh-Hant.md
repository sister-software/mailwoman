<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/react

在 React 中透過隨插即用的探索器、純展示元件與無頭 Hooks 建構地址解析、地理編碼及 POI 意圖辨識介面。

沒有任何元件會自動匯入 CSS，因此根入口匯入對伺服器端算繪（SSR）與 Node.js 維持安全。體積較大的神經 WASM、SQLite 與 MapLibre 相依套件不會進入根封裝檔。

## 安裝

```sh
npm install @mailwoman/react react react-dom
```

## 快速開始

### 離線 POI 意圖探索器

`POIExplorer` 能在完全離線的環境下分類自由文字 POI 查詢、擷取類別或品牌並輸出 OverpassQL，不需要任何網路呼叫或模型權重：

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

若同時需要來自 `poi.db` 的即時搜尋結果，請傳入選用的 `runLiveSearch` 回呼函式。

### 地址解析與地理定位探索器

`PipelineExplorer` 透過注入的 `PipelineRuntime` 連接至任何解析與定位後端——無論是託管的 [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) 伺服器、本機端點，或 [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)：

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

## 無頭 Hooks 與基礎建構元件

直接使用匯出的 Hooks 與純元件組合自訂介面：

- **Hooks：** `usePOISearch`、`useParsePipeline` 與 `useReleaseRuntime`。
- **元件：** `ComponentTable`、`ResolvedPlace`、`CandidatePicker`、`SubjectPanel`、`OverpassBlock`、`LiveResultsBlock`、`KindBadge`、`PresetChips`、`CopyButton` 與 `LoadingIndicator`。
- **地圖元件：** 從 `@mailwoman/react/map` 匯入以 MapLibre 驅動的地圖元件（需要選用對等相依套件 `maplibre-gl` 與 `react-map-gl`），讓僅需解析地址的應用程式不會載入 MapLibre。

## 樣式與佈景主題

在應用程式根層匯入一次 `@mailwoman/react/styles.css`。樣式表採用由 CSS 自訂屬性驅動的簡潔 `mw-` 類別（會自動匯入 `@mailwoman/react/tokens.css`）。

- 在 `<html>` 上設定 `data-theme="dark"` 以啟用深色模式。
- 可選用匯入 `@mailwoman/react/fonts.css` 以使用隨附的字體排版比例。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼共享義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
