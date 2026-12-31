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

# @mailwoman/maplibre-geocoder

Adicione uma barra de busca de geocodificação acessível e personalizável a qualquer mapa MapLibre GL JS — sem dependências de React, com adaptadores tipados para Mailwoman, Photon, Nominatim e provedores WASM offline personalizados.

## Instalação

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## Início rápido

Adicione `MailwomanGeocoderControl` a um mapa MapLibre GL JS com acessibilidade ARIA combobox, navegação por teclado, preenchimento automático com debounce e integração de marcadores `flyTo`:

```ts
import { MailwomanGeocoderControl } from "@mailwoman/maplibre-geocoder"
import * as maplibregl from "maplibre-gl"

import "@mailwoman/maplibre-geocoder/styles.css"

const map = new maplibregl.Map({
	container: "map",
	style: "https://tiles.mailwoman.post/styles/light.json",
	center: [-73.9857, 40.7484],
	zoom: 12,
})

map.addControl(
	new MailwomanGeocoderControl({
		apiURL: "https://api.mailwoman.post",
		autocompleteURL: "https://places.mailwoman.post",
		maplibre: maplibregl,
		onResult(feature) {
			console.log(feature.place_name, feature.center, feature.properties.mailwoman)
		},
	}),
	"top-left"
)
```

## Cliente HTTP headless e adaptador de protocolo

Importe `@mailwoman/maplibre-geocoder/api` em navegadores, Workers ou Node.js sem dependências de DOM. `createMailwomanGeocoderAPI` implementa a API `@maplibre/maplibre-gl-geocoder` nos modos `native`, `photon`, `nominatim` e `custom`:

```ts
import { createMailwomanAPIClient, createMailwomanGeocoderAPI } from "@mailwoman/maplibre-geocoder/api"

// MapLibre GL Geocoder adapter (works with native, photon, nominatim, or custom providers)
const geocoderAPI = createMailwomanGeocoderAPI({
	mode: "photon",
	apiURL: "http://localhost:2322",
	limit: 5,
})

const collection = await geocoderAPI.forwardGeocode({ query: "1600 Pennsylvania Ave NW" })

// Direct typed client for native Mailwoman endpoints
const client = createMailwomanAPIClient({
	apiURL: "https://api.mailwoman.post",
	autocompleteURL: "https://places.mailwoman.post",
})

const result = await client.geocode("350 5th Ave, New York, NY 10118")
const suggestions = await client.suggest("New Yo", { limit: 5 })
```

Cada feição Carmen GeoJSON preserva o nível de resolução, o status epistêmico, a procedência das coordenadas, o posicionamento e os componentes analisados do Mailwoman em `feature.properties.mailwoman`.

## Temas CSS

Importe `@mailwoman/maplibre-geocoder/styles.css` para temas claro e escuro integrados. A folha de estilos respeita `prefers-color-scheme: dark` automaticamente e responde a `data-theme="dark"` ou `data-theme="light"` em `<html>` ou `.mw-geocoder`.

Personalize cores, raios, sombras, largura e tipografia com as propriedades personalizadas de CSS `--mw-geocoder-*`:

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## Licença

Licenciado sob `Apache-2.0` (veja [`LICENSE`](./LICENSE)). O servidor Mailwoman e os pacotes de execução em processo permanecem sob licença dupla `AGPL-3.0-only OR LicenseRef-Commercial` — veja [mailwoman.post/license](https://mailwoman.post/license).
