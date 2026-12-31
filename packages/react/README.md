<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/react/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/react

Build address-parsing, geocoding, and POI-intent interfaces in React with ready-to-mount explorers, pure presentational components, and headless hooks.

No component imports CSS automatically, so root imports stay safe for server-side rendering and Node.js. Heavy neural WASM, SQLite, and MapLibre dependencies stay out of the root bundle.

## Install

```sh
npm install @mailwoman/react react react-dom
```

## Quick start

### Offline POI intent explorer

`POIExplorer` classifies free-text POI queries, extracts categories or brands, and emits OverpassQL completely offline with zero network calls or model weights:

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

Pass an optional `runLiveSearch` callback when you also want live `poi.db` results.

### Address parse and resolve explorer

`PipelineExplorer` connects to any parse-and-resolve backend through an injected `PipelineRuntime` — a hosted [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) server, a local endpoint, or [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime):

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

## Headless hooks and building blocks

Compose custom UIs directly from the exported hooks and pure components:

- **Hooks:** `usePOISearch`, `useParsePipeline`, and `useReleaseRuntime`.
- **Components:** `ComponentTable`, `ResolvedPlace`, `CandidatePicker`, `SubjectPanel`, `OverpassBlock`, `LiveResultsBlock`, `KindBadge`, `PresetChips`, `CopyButton`, and `LoadingIndicator`.
- **Map components:** Import MapLibre-powered map components from `@mailwoman/react/map` (requires optional peers `maplibre-gl` and `react-map-gl`) so MapLibre stays out of apps that only parse addresses.

## Styles and themes

Import `@mailwoman/react/styles.css` once at your app root. The stylesheet uses plain `mw-` classes driven by CSS custom properties (`@mailwoman/react/tokens.css` is imported automatically).

- Set `data-theme="dark"` on `<html>` to enable dark mode.
- Import `@mailwoman/react/fonts.css` optionally for the bundled typography scale.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
