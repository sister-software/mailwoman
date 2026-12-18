<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/react

Crie interfaces de análise de endereços, geocodificação e intenção de POI em React com exploradores prontos para montar, componentes puramente apresentacionais e hooks headless.

Nenhum componente importa CSS automaticamente, mantendo os imports da raiz seguros para renderização no servidor e Node.js. Dependências pesadas como WASM neural, SQLite e MapLibre ficam fora do bundle raiz.

## Instalação

```sh
npm install @mailwoman/react react react-dom
```

## Início rápido

### Explorador offline de intenção de POI

`POIExplorer` classifica consultas de POI em texto livre, extrai categorias ou marcas e gera OverpassQL totalmente offline, sem chamadas de rede nem pesos de modelo:

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

Passe um callback opcional `runLiveSearch` quando também quiser resultados em tempo real do `poi.db`.

### Explorador de análise e resolução de endereços

`PipelineExplorer` conecta-se a qualquer backend de análise e resolução por meio de uma `PipelineRuntime` injetada — um servidor hospedado [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), um endpoint local ou [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime):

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

## Hooks headless e blocos de construção

Componha interfaces personalizadas diretamente a partir dos hooks exportados e dos componentes puros:

- **Hooks:** `usePOISearch`, `useParsePipeline` e `useReleaseRuntime`.
- **Componentes:** `ComponentTable`, `ResolvedPlace`, `CandidatePicker`, `SubjectPanel`, `OverpassBlock`, `LiveResultsBlock`, `KindBadge`, `PresetChips`, `CopyButton` e `LoadingIndicator`.
- **Componentes de mapa:** Importe componentes de mapa baseados em MapLibre a partir de `@mailwoman/react/map` (requer as dependências peer opcionais `maplibre-gl` e `react-map-gl`) para manter o MapLibre fora de aplicações que apenas analisam endereços.

## Estilos e temas

Importe `@mailwoman/react/styles.css` uma única vez na raiz da sua aplicação. A folha de estilos utiliza classes `mw-` simples controladas por propriedades personalizadas de CSS (`@mailwoman/react/tokens.css` é importado automaticamente).

- Defina `data-theme="dark"` em `<html>` para ativar o modo escuro.
- Importe `@mailwoman/react/fonts.css` opcionalmente para a escala tipográfica incluída.

## Licença

Sob licença dupla `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
