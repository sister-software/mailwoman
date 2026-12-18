<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
