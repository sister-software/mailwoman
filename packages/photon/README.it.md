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
