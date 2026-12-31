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

# @mailwoman/maplibre-geocoder

Fügen Sie eine barrierefreie, anpassbare Geocoder-Suchleiste in jede MapLibre-GL-JS-Karte ein — ohne React-Abhängigkeiten, mit typisierten Adaptern für Mailwoman, Photon, Nominatim und eigene Offline-WASM-Anbieter.

## Installation

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## Schnellstart

Fügen Sie `MailwomanGeocoderControl` zu einer MapLibre-GL-JS-Karte hinzu — mit ARIA-Combobox-Barrierefreiheit, Tastaturnavigation, entprellter Autovervollständigung und `flyTo`-Marker-Integration:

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

## Headless-HTTP-Client und Protokoll-Adapter

Importieren Sie `@mailwoman/maplibre-geocoder/api` in Browsern, Workers oder Node.js ohne DOM-Abhängigkeiten. `createMailwomanGeocoderAPI` implementiert die `@maplibre/maplibre-gl-geocoder`-API in den Modi `native`, `photon`, `nominatim` und `custom`:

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

Jedes Carmen-GeoJSON-Feature bewahrt Mailwomans Auflösungsstufe, den epistemischen Status, die Koordinatenherkunft, die Platzierung und die geparsten Komponenten unter `feature.properties.mailwoman`.

## CSS-Theming

Importieren Sie `@mailwoman/maplibre-geocoder/styles.css` für integrierte helle und dunkle Themes. Das Stylesheet berücksichtigt automatisch `prefers-color-scheme: dark` und reagiert auf `data-theme="dark"` oder `data-theme="light"` auf `<html>` oder `.mw-geocoder`.

Passen Sie Farben, Radien, Schatten, Breite und Typografie über `--mw-geocoder-*` CSS Custom Properties an:

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## Lizenz

Lizenziert unter `Apache-2.0` (siehe [`LICENSE`](./LICENSE)). Der Mailwoman-Server und die In-Process-Laufzeitpakete bleiben doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial` — siehe [mailwoman.post/license](https://mailwoman.post/license).
