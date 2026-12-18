<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
