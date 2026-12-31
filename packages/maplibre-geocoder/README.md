<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/maplibre-geocoder/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/maplibre-geocoder

Drop an accessible, themeable geocoder search bar into any MapLibre GL JS map — zero React dependencies, with typed adapters for Mailwoman, Photon, Nominatim, and custom offline WASM providers.

## Install

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## Quick start

Add `MailwomanGeocoderControl` to a MapLibre GL JS map with ARIA combobox accessibility, keyboard navigation, debounced autocomplete, and `flyTo` marker integration:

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

## Headless HTTP client and protocol adapter

Import `@mailwoman/maplibre-geocoder/api` in browsers, Workers, or Node.js with zero DOM dependencies. `createMailwomanGeocoderAPI` implements the `@maplibre/maplibre-gl-geocoder` API across `native`, `photon`, `nominatim`, and `custom` modes:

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

Every Carmen GeoJSON feature preserves Mailwoman's resolution tier, epistemic status, coordinate provenance, placement, and parsed components under `feature.properties.mailwoman`.

## CSS theming

Import `@mailwoman/maplibre-geocoder/styles.css` for built-in light and dark themes. The stylesheet honors `prefers-color-scheme: dark` automatically and responds to `data-theme="dark"` or `data-theme="light"` on `<html>` or `.mw-geocoder`.

Customize colors, radii, shadows, width, and typography with `--mw-geocoder-*` CSS custom properties:

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## License

Licensed under `Apache-2.0` (see [`LICENSE`](./LICENSE)). The Mailwoman server and in-process runtime packages remain dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial` — see [mailwoman.post/license](https://mailwoman.post/license).
