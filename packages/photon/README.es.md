<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/photon

Sirve una API de autocompletado y geocodificación inversa compatible con Photon sobre Mailwoman que devuelve respuestas GeoJSON `FeatureCollection` — sin necesidad de Elasticsearch.

Coloca `@mailwoman/photon` detrás de widgets de búsqueda en mapas como `leaflet-control-geocoder` o [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder), o combínalo con [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) para búsquedas estructuradas.

## Inicio rápido

Descarga el nomenclátor mundial de lugares una vez y luego inicia el servidor:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

Prueba consultas directas e inversas al instante:

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

¿Quieres probarlo antes de alojarlo por tu cuenta? Haz pruebas contra el endpoint hospedado en [https://photon.mailwoman.post](https://photon.mailwoman.post).

O instálalo en un proyecto de Node.js:

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## Endpoints

| Endpoint        | Comportamiento                                                        |
| --------------- | --------------------------------------------------------------------- |
| `/`             | Página de inicio HTML con índice de endpoints y consultas de ejemplo  |
| `/api`          | Geocodificación directa y predictiva como GeoJSON `FeatureCollection` |
| `/reverse`      | Búsqueda inversa por `lat`/`lon` como GeoJSON `FeatureCollection`     |
| `/openapi.json` | Documento OpenAPI 3.1 en vivo                                         |

Las consultas se ejecutan mediante el nivel de autocompletado FST y la canalización de análisis y resolución de Mailwoman.

## Integración en tu propio servidor

`@mailwoman/photon` expone una aplicación Hono basada en el estándar web `fetch`:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

El CORS permisivo (`Access-Control-Allow-Origin: *`) está activado de forma predeterminada para widgets de mapas en navegador. Desactívalo con `--no-cors` (o `createPhotonApp(engine, { cors: false })`) cuando un proxy inverso gestione las cabeceras CORS.

## Procedencia de coordenadas y atribución OSM

Los elementos principales resueltos a partir de un registro de puntos de dirección o de interpolación vial incluyen la propiedad `mailwoman.coordinate_source`. Cuando un operador adjunta capas locales de OpenStreetMap bajo `$MAILWOMAN_DATA_ROOT/db/osm/`, los elementos afectados también incluyen `mailwoman.attribution` (`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`) para controles de atribución de mapas. Los despliegues sin capas OSM nunca emiten datos ni atribución de OSM. Consulta la [referencia de interfaces HTTP](https://mailwoman.post/reference/http).

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
