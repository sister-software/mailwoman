<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/react

Costruisci interfacce per l'analisi degli indirizzi, la geocodifica e il rilevamento dell'intento POI in React con explorer pronti all'uso, componenti puramente presentazionali e hook headless.

Nessun componente importa automaticamente file CSS, quindi gli import dalla root restano sicuri per il server-side rendering e Node.js. Le dipendenze pesanti come WASM neurale, SQLite e MapLibre restano fuori dal bundle principale.

## Installazione

```sh
npm install @mailwoman/react react react-dom
```

## Avvio rapido

### Explorer offline dell'intento POI

`POIExplorer` classifica query POI in testo libero, estrae categorie o marchi e genera OverpassQL completamente offline, senza chiamate di rete né pesi di modello:

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

Passa una callback opzionale `runLiveSearch` quando desideri anche risultati live da `poi.db`.

### Explorer di analisi e risoluzione degli indirizzi

`PipelineExplorer` si collega a qualsiasi backend di analisi e risoluzione tramite una `PipelineRuntime` iniettata — un server ospitato [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), un endpoint locale oppure [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime):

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

## Hook headless e componenti base

Componi interfacce personalizzate direttamente a partire dagli hook esportati e dai componenti puri:

- **Hook:** `usePOISearch`, `useParsePipeline` e `useReleaseRuntime`.
- **Componenti:** `ComponentTable`, `ResolvedPlace`, `CandidatePicker`, `SubjectPanel`, `OverpassBlock`, `LiveResultsBlock`, `KindBadge`, `PresetChips`, `CopyButton` e `LoadingIndicator`.
- **Componenti mappa:** Importa i componenti mappa basati su MapLibre da `@mailwoman/react/map` (richiede le peer dependency opzionali `maplibre-gl` e `react-map-gl`) così MapLibre resta escluso dalle applicazioni che analizzano soltanto indirizzi.

## Stili e temi

Importa `@mailwoman/react/styles.css` una sola volta alla radice della tua applicazione. Il foglio di stile usa semplici classi `mw-` guidate da proprietà personalizzate CSS (`@mailwoman/react/tokens.css` viene importato automaticamente).

- Imposta `data-theme="dark"` su `<html>` per attivare la modalità scura.
- Importa facoltativamente `@mailwoman/react/fonts.css` per la scala tipografica inclusa.

## Licenza

Con doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente previsti dalla AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
