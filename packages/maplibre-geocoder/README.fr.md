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

# @mailwoman/maplibre-geocoder

Intégrez une barre de recherche de géocodage accessible et personnalisable dans n'importe quelle carte MapLibre GL JS — sans dépendance à React, avec des adaptateurs typés pour Mailwoman, Photon, Nominatim et les fournisseurs WASM hors ligne personnalisés.

## Installation

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## Démarrage rapide

Ajoutez `MailwomanGeocoderControl` à une carte MapLibre GL JS avec accessibilité ARIA combobox, navigation au clavier, saisie semi-automatique avec anti-rebond et intégration des marqueurs `flyTo` :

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

## Client HTTP headless et adaptateur de protocole

Importez `@mailwoman/maplibre-geocoder/api` dans les navigateurs, Workers ou Node.js sans aucune dépendance au DOM. `createMailwomanGeocoderAPI` implémente l'API `@maplibre/maplibre-gl-geocoder` dans les modes `native`, `photon`, `nominatim` et `custom` :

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

Chaque entité Carmen GeoJSON conserve le niveau de résolution, le statut épistémique, la provenance des coordonnées, le positionnement et les composants analysés de Mailwoman sous `feature.properties.mailwoman`.

## Personnalisation des thèmes CSS

Importez `@mailwoman/maplibre-geocoder/styles.css` pour bénéficier des thèmes clair et sombre intégrés. La feuille de style respecte automatiquement `prefers-color-scheme: dark` et répond à `data-theme="dark"` ou `data-theme="light"` sur `<html>` ou `.mw-geocoder`.

Personnalisez les couleurs, les rayons, les ombres, la largeur et la typographie à l'aide des propriétés personnalisées CSS `--mw-geocoder-*` :

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## Licence

Sous licence `Apache-2.0` (voir [`LICENSE`](./LICENSE)). Le serveur Mailwoman et les paquets d'exécution en processus restent sous double licence `AGPL-3.0-only OR LicenseRef-Commercial` — voir [mailwoman.post/license](https://mailwoman.post/license).
