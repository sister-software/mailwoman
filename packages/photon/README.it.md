<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/photon

Offri un'API di completamento automatico e geocodifica inversa compatibile con Photon sopra Mailwoman con risposte GeoJSON `FeatureCollection` — senza Elasticsearch.

Inserisci `@mailwoman/photon` dietro widget di ricerca su mappa come `leaflet-control-geocoder` o [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder), oppure abbinalo a [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) per ricerche strutturate.

## Avvio rapido

Scarica una sola volta il dizionario geografico mondiale dei luoghi, quindi avvia il server:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

Prova subito le query dirette e inverse:

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

Vuoi provarlo prima del self-hosting? Esegui un test sull'endpoint ospitato di prova su [https://photon.mailwoman.post](https://photon.mailwoman.post).

Oppure installalo in un progetto Node.js:

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## Endpoint

| Endpoint        | Comportamento                                                     |
| --------------- | ----------------------------------------------------------------- |
| `/`             | Pagina iniziale HTML con indice degli endpoint e query di esempio |
| `/api`          | Geocodifica diretta e type-ahead come GeoJSON `FeatureCollection` |
| `/reverse`      | Ricerca inversa per `lat`/`lon` come GeoJSON `FeatureCollection`  |
| `/openapi.json` | Documento OpenAPI 3.1 live                                        |

Le query vengono eseguite attraverso il livello di completamento automatico FST e la pipeline parse-then-resolve di Mailwoman.

## Integrazione nel proprio server

`@mailwoman/photon` espone una semplice app Hono basata sullo standard web `fetch`:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

Il CORS permissivo (`Access-Control-Allow-Origin: *`) è abilitato per impostazione predefinita per i widget di mappa nel browser. Disattivalo con `--no-cors` (oppure `createPhotonApp(engine, { cors: false })`) quando un reverse proxy gestisce gli header CORS.

## Provenienza delle coordinate e attribuzione OSM

Le feature primarie risolte da un registro di punti di indirizzo o di interpolazione stradale includono la proprietà `mailwoman.coordinate_source`. Quando un operatore collega layer locali di OpenStreetMap sotto `$MAILWOMAN_DATA_ROOT/db/osm/`, le feature interessate includono anche `mailwoman.attribution` (`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`) per i controlli di attribuzione sulla mappa. Le distribuzioni prive di layer OSM non emettono mai dati o attribuzioni OSM. Consulta il [riferimento delle interfacce HTTP](https://mailwoman.post/reference/http).

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
