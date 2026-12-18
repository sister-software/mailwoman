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
