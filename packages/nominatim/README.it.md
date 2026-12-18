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

# @mailwoman/nominatim

Esegui una API HTTP di geocodifica diretta e inversa compatibile con Nominatim sopra Mailwoman — senza PostgreSQL e senza importazioni `osm2pgsql`.

Indirizza qualsiasi client Nominatim esistente (`geopy`, Leaflet, codice HTTP personalizzato) verso `@mailwoman/nominatim` per ottenere geocodifica strutturata e ricche annotazioni in stile OpenCage pronte all'uso.

## Avvio rapido

Scarica una sola volta il dizionario geografico mondiale dei luoghi, quindi avvia il server:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

Interrogalo da qualsiasi client Nominatim:

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

Oppure installalo in un progetto Node.js:

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## Endpoint

| Endpoint        | Comportamento                                                     | Stato       |
| --------------- | ----------------------------------------------------------------- | ----------- |
| `/`             | Pagina iniziale HTML con indice degli endpoint e query di esempio | disponibile |
| `/search`       | Geocodifica diretta strutturata e a testo libero con `q`          | disponibile |
| `/reverse`      | Geocodifica inversa punto-in-poligono con `lat`/`lon`             | disponibile |
| `/status`       | Controllo di stato e date di compilazione dei database integrati  | disponibile |
| `/openapi.json` | Documento OpenAPI 3.1 live                                        | disponibile |
| `/lookup`       | Risoluzione di ID di luoghi noti                                  | pianificato |

`addressdetails=1` risolve fino a `house_number` e `road` quando presenti. Ti serve il completamento automatico durante la digitazione? Abbina questo pacchetto a [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon).

## Integrazione nel proprio server

`@mailwoman/nominatim` è indipendente dal motore ed espone una semplice app Hono basata sullo standard web `fetch`:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

Il CORS permissivo (`Access-Control-Allow-Origin: *`) è abilitato per impostazione predefinita per i client browser. Passa `--no-cors` (oppure `createNominatimApp(engine, { cors: false })`) dietro un reverse proxy che gestisce gli header CORS.

## Annotazioni ricche e aggiornamento dei dati

- **`annotations` in stile OpenCage:** Include DMS, MGRS, geohash, Maidenhead, coordinate Mercator, orari solari, direzione della qibla, bandiera, prefisso telefonico e valuta, oltre a fuso orario IANA, UN/LOCODE e codici EU NUTS quando i rispettivi bundle sono installati.
- **Provenienza integrata in `/status`:** Riporta `data_updated` dal `layer_manifest` sigillato di ciascun database insieme a un inventario nativo `mailwoman.artifacts` per conoscere sempre le date esatte di compilazione.
- **Provenienza delle coordinate e attribuzione OSM:** I risultati di punti di indirizzo includono `mailwoman.coordinate_source`. Quando un operatore collega layer locali di OpenStreetMap sotto `$MAILWOMAN_DATA_ROOT/db/osm/`, i risultati interessati aggiungono automaticamente la dicitura ODbL a `licence`. Le distribuzioni prive di layer OSM non emettono mai dati o attribuzioni OSM. Consulta il [riferimento delle interfacce HTTP](https://mailwoman.post/reference/http).

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
