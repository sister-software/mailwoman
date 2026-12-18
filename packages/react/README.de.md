<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/react

Entwickeln Sie Benutzeroberflächen für Adressanalyse, Geokodierung und POI-Intent-Erkennung in React mit sofort einsetzbaren Explorern, rein präsentationalen Komponenten und Headless-Hooks.

Keine Komponente importiert automatisch CSS, sodass Root-Importe für Server-Side Rendering und Node.js sicher bleiben. Große Abhängigkeiten wie neuronales WASM, SQLite und MapLibre bleiben außerhalb des Root-Bundles.

## Installation

```sh
npm install @mailwoman/react react react-dom
```

## Schnellstart

### Offline-POI-Intent-Explorer

`POIExplorer` klassifiziert Freitext-POI-Anfragen, extrahiert Kategorien oder Marken und erzeugt OverpassQL vollständig offline ohne Netzwerkaufrufe oder Modellgewichte:

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

Übergeben Sie optional einen `runLiveSearch`-Callback, wenn Sie zusätzlich Live-Ergebnisse aus `poi.db` wünschen.

### Explorer für Adressanalyse und Ortsauflösung

`PipelineExplorer` verbindet sich über eine injizierte `PipelineRuntime` mit jedem Analyse- und Auflösungs-Backend — einem gehosteten [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)-Server, einem lokalen Endpunkt oder [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime):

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

## Headless-Hooks und Bausteine

Stellen Sie eigene Benutzeroberflächen direkt aus den exportierten Hooks und reinen Komponenten zusammen:

- **Hooks:** `usePOISearch`, `useParsePipeline` und `useReleaseRuntime`.
- **Komponenten:** `ComponentTable`, `ResolvedPlace`, `CandidatePicker`, `SubjectPanel`, `OverpassBlock`, `LiveResultsBlock`, `KindBadge`, `PresetChips`, `CopyButton` und `LoadingIndicator`.
- **Kartenkomponenten:** Importieren Sie MapLibre-gestützte Kartenkomponenten aus `@mailwoman/react/map` (erfordert die optionalen Peer-Abhängigkeiten `maplibre-gl` und `react-map-gl`), damit MapLibre aus Anwendungen herausbleibt, die lediglich Adressen parsen.

## Stile und Themes

Importieren Sie `@mailwoman/react/styles.css` einmalig am Einstiegspunkt Ihrer Anwendung. Das Stylesheet verwendet schlichte `mw-`-Klassen, die über CSS Custom Properties gesteuert werden (`@mailwoman/react/tokens.css` wird automatisch importiert).

- Setzen Sie `data-theme="dark"` auf `<html>`, um den Dunkelmodus zu aktivieren.
- Importieren Sie optional `@mailwoman/react/fonts.css` für die mitgelieferte Typografie-Skala.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Quelltext-Offenlegungspflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
