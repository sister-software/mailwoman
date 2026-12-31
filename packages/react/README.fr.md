<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/react

Créez des interfaces d'analyse d'adresses, de géocodage et de détection d'intention POI dans React avec des explorateurs prêts à monter, des composants purement présentationnels et des hooks headless.

Aucun composant n'importe automatiquement de CSS, de sorte que les imports racine restent sûrs pour le rendu côté serveur et Node.js. Les dépendances lourdes telles que WASM neuronal, SQLite et MapLibre restent hors du bundle racine.

## Installation

```sh
npm install @mailwoman/react react react-dom
```

## Démarrage rapide

### Explorateur d'intention POI hors ligne

`POIExplorer` classe les requêtes POI en texte libre, extrait les catégories ou les marques et génère du OverpassQL entièrement hors ligne, sans appel réseau ni poids de modèle :

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

Passez un callback `runLiveSearch` optionnel lorsque vous souhaitez également des résultats en direct depuis `poi.db`.

### Explorateur d'analyse et de résolution d'adresses

`PipelineExplorer` se connecte à n'importe quel backend d'analyse et de résolution via un `PipelineRuntime` injecté — un serveur hébergé [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), un point de terminaison local ou [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) :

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

## Hooks headless et composants de base

Composez des interfaces personnalisées directement à partir des hooks exportés et des composants purs :

- **Hooks :** `usePOISearch`, `useParsePipeline` et `useReleaseRuntime`.
- **Composants :** `ComponentTable`, `ResolvedPlace`, `CandidatePicker`, `SubjectPanel`, `OverpassBlock`, `LiveResultsBlock`, `KindBadge`, `PresetChips`, `CopyButton` et `LoadingIndicator`.
- **Composants cartographiques :** Importez les composants cartographiques basés sur MapLibre depuis `@mailwoman/react/map` (nécessite les dépendances peer optionnelles `maplibre-gl` et `react-map-gl`) afin que MapLibre reste hors des applications qui ne font qu'analyser des adresses.

## Styles et thèmes

Importez `@mailwoman/react/styles.css` une seule fois à la racine de votre application. La feuille de style utilise de simples classes `mw-` pilotées par des propriétés personnalisées CSS (`@mailwoman/react/tokens.css` est importé automatiquement).

- Définissez `data-theme="dark"` sur `<html>` pour activer le mode sombre.
- Importez `@mailwoman/react/fonts.css` en option pour bénéficier de l'échelle typographique fournie.

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
