<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
