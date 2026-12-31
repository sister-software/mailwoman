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

# @mailwoman/maplibre-geocoder

Integra una barra de búsqueda geocodificadora accesible y personalizable en cualquier mapa de MapLibre GL JS — sin dependencias de React y con adaptadores tipados para Mailwoman, Photon, Nominatim y proveedores WASM sin conexión personalizados.

## Instalación

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## Inicio rápido

Añade `MailwomanGeocoderControl` a un mapa de MapLibre GL JS con accesibilidad ARIA combobox, navegación por teclado, autocompletado con debounce e integración de marcadores `flyTo`:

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

## Cliente HTTP headless y adaptador de protocolo

Importa `@mailwoman/maplibre-geocoder/api` en navegadores, Workers o Node.js sin dependencias del DOM. `createMailwomanGeocoderAPI` implementa la API de `@maplibre/maplibre-gl-geocoder` en los modos `native`, `photon`, `nominatim` y `custom`:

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

Cada entidad Carmen GeoJSON conserva el nivel de resolución, el estado epistémico, la procedencia de las coordenadas, la ubicación y los componentes analizados de Mailwoman en `feature.properties.mailwoman`.

## Personalización de temas CSS

Importa `@mailwoman/maplibre-geocoder/styles.css` para obtener temas claro y oscuro integrados. La hoja de estilos respeta `prefers-color-scheme: dark` automáticamente y responde a `data-theme="dark"` o `data-theme="light"` en `<html>` o `.mw-geocoder`.

Personaliza colores, radios, sombras, ancho y tipografía mediante las propiedades personalizadas CSS `--mw-geocoder-*`:

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## Licencia

Con licencia `Apache-2.0` (consulta [`LICENSE`](./LICENSE)). El servidor Mailwoman y los paquetes de ejecución en proceso mantienen su licencia dual `AGPL-3.0-only OR LicenseRef-Commercial` — consulta [mailwoman.post/license](https://mailwoman.post/license).
