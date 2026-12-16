# `@mailwoman/maplibre-geocoder`

Framework-agnostic MapLibre GL JS geocoder control and typed Mailwoman HTTP API adapter with zero React dependencies.

## Entry points

- `@mailwoman/maplibre-geocoder/api`: Zero-DOM typed HTTP client (`createMailwomanAPIClient`) and `@maplibre/maplibre-gl-geocoder`-compatible adapter (`createMailwomanGeocoderAPI`) supporting `native`, `photon`, `nominatim`, and custom local/browser providers.
- `@mailwoman/maplibre-geocoder`: Exports `MailwomanGeocoderControl` implementing MapLibre GL JS `IControl` with ARIA combobox accessibility, keyboard navigation, debounced suggestions, map `flyTo`/marker integration, and CSS custom property theming.
- `@mailwoman/maplibre-geocoder/styles.css`: Light and dark stylesheet driven by `--mw-geocoder-*` custom properties.

## Quick start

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

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`.
