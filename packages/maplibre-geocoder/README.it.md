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

# @mailwoman/maplibre-geocoder

Aggiungi una barra di ricerca geocoder accessibile e personalizzabile a qualsiasi mappa MapLibre GL JS — senza dipendenze da React, con adattatori tipizzati per Mailwoman, Photon, Nominatim e provider WASM offline personalizzati.

## Installazione

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## Avvio rapido

Aggiungi `MailwomanGeocoderControl` a una mappa MapLibre GL JS con accessibilità ARIA combobox, navigazione da tastiera, completamento automatico con debounce e integrazione dei marker `flyTo`:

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

## Client HTTP headless e adattatore di protocollo

Importa `@mailwoman/maplibre-geocoder/api` in browser, Worker o Node.js senza dipendenze dal DOM. `createMailwomanGeocoderAPI` implementa l'API `@maplibre/maplibre-gl-geocoder` nelle modalità `native`, `photon`, `nominatim` e `custom`:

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

Ogni feature Carmen GeoJSON conserva il livello di risoluzione, lo stato epistemico, la provenienza delle coordinate, il posizionamento e i componenti analizzati di Mailwoman in `feature.properties.mailwoman`.

## Temi CSS

Importa `@mailwoman/maplibre-geocoder/styles.css` per i temi chiaro e scuro integrati. Il foglio di stile rispetta automaticamente `prefers-color-scheme: dark` e risponde a `data-theme="dark"` o `data-theme="light"` su `<html>` o `.mw-geocoder`.

Personalizza colori, raggi, ombre, larghezza e tipografia tramite le proprietà personalizzate CSS `--mw-geocoder-*`:

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## Licenza

Concesso in licenza `Apache-2.0` (vedi [`LICENSE`](./LICENSE)). Il server Mailwoman e i pacchetti runtime in-process mantengono la doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial` — consulta [mailwoman.post/license](https://mailwoman.post/license).
