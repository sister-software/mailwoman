<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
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

Construye interfaces de análisis de direcciones, geocodificación e intención de POI en React con exploradores listos para montar, componentes puramente presentacionales y hooks headless.

Ningún componente importa CSS automáticamente, por lo que las importaciones desde la raíz siguen siendo seguras para renderizado en servidor y Node.js. Las dependencias pesadas de WASM neuronal, SQLite y MapLibre quedan fuera del paquete raíz.

## Instalación

```sh
npm install @mailwoman/react react react-dom
```

## Inicio rápido

### Explorador de intención de POI sin conexión

`POIExplorer` clasifica consultas de POI en texto libre, extrae categorías o marcas y genera OverpassQL completamente sin conexión, sin llamadas de red ni pesos de modelo:

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

Pasa un callback opcional `runLiveSearch` cuando también quieras resultados en vivo de `poi.db`.

### Explorador de análisis y resolución de direcciones

`PipelineExplorer` se conecta a cualquier backend de análisis y resolución mediante una `PipelineRuntime` inyectada: un servidor alojado de [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), un endpoint local o [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime):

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

## Hooks headless y bloques de construcción

Compón interfaces personalizadas directamente a partir de los hooks exportados y los componentes puros:

- **Hooks:** `usePOISearch`, `useParsePipeline` y `useReleaseRuntime`.
- **Componentes:** `ComponentTable`, `ResolvedPlace`, `CandidatePicker`, `SubjectPanel`, `OverpassBlock`, `LiveResultsBlock`, `KindBadge`, `PresetChips`, `CopyButton` y `LoadingIndicator`.
- **Componentes de mapa:** Importa los componentes de mapa basados en MapLibre desde `@mailwoman/react/map` (requiere las dependencias opcionales `maplibre-gl` y `react-map-gl`) para mantener MapLibre fuera de las aplicaciones que solo analizan direcciones.

## Estilos y temas

Importa `@mailwoman/react/styles.css` una sola vez en la raíz de tu aplicación. La hoja de estilos usa clases `mw-` simples controladas por propiedades personalizadas de CSS (`@mailwoman/react/tokens.css` se importa automáticamente).

- Establece `data-theme="dark"` en `<html>` para activar el modo oscuro.
- Importa `@mailwoman/react/fonts.css` opcionalmente para obtener la escala tipográfica incluida.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
