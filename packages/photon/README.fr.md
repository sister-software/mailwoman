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

# @mailwoman/photon

Servez une API d'autocomplétion et de géocodage inverse compatible Photon au-dessus de Mailwoman renvoyant des réponses GeoJSON `FeatureCollection` — sans Elasticsearch.

Placez `@mailwoman/photon` derrière des widgets de recherche cartographique tels que `leaflet-control-geocoder` ou [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder), ou associez-le à [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) pour les recherches structurées.

## Démarrage rapide

Téléchargez le répertoire mondial des lieux une seule fois, puis lancez le serveur :

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

Testez immédiatement des requêtes directes et inverses :

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

Vous souhaitez l'essayer avant de l'auto-héberger ? Testez-le sur le point de terminaison d'essai hébergé à l'adresse [https://photon.mailwoman.post](https://photon.mailwoman.post).

Ou installez-le dans un projet Node.js :

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## Points de terminaison

| Point de terminaison | Comportement                                                                   |
| -------------------- | ------------------------------------------------------------------------------ |
| `/`                  | Page d'accueil HTML avec index des points de terminaison et requêtes d'exemple |
| `/api`               | Géocodage direct et saisie prédictive en GeoJSON `FeatureCollection`           |
| `/reverse`           | Recherche inverse par `lat`/`lon` en GeoJSON `FeatureCollection`               |
| `/openapi.json`      | Document OpenAPI 3.1 en direct                                                 |

Les requêtes passent par le niveau d'autocomplétion FST et le pipeline d'analyse puis de résolution de Mailwoman.

## Intégration dans votre propre serveur

`@mailwoman/photon` expose une application Hono `fetch` conforme aux standards web :

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

Un CORS permissif (`Access-Control-Allow-Origin: *`) est activé par défaut pour les widgets cartographiques navigateur. Désactivez-le avec `--no-cors` (ou `createPhotonApp(engine, { cors: false })`) lorsqu'un proxy inverse gère les en-têtes CORS.

## Provenance des coordonnées et attribution OSM

Les entités principales résolues depuis un registre de points d'adresse ou d'interpolation de rues incluent une propriété `mailwoman.coordinate_source`. Lorsqu'un opérateur associe des couches OpenStreetMap locales sous `$MAILWOMAN_DATA_ROOT/db/osm/`, les entités concernées incluent également `mailwoman.attribution` (`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`) pour les contrôles d'attribution cartographique. Les déploiements sans couches OSM n'émettent jamais de données ni d'attribution OSM. Voir la [référence des interfaces HTTP](https://mailwoman.post/reference/http).

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
