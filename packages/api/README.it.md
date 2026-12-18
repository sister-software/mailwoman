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

# @mailwoman/api

Offre l'API HTTP unificata di Mailwoman e le API OGC conformi agli standard (Common, Features, Search e DGGS Part 1) da un'unica app Hono leggera, completa di documentazione OpenAPI 3.1 live.

`@mailwoman/api` è indipendente dal motore e basato sugli standard web (`fetch`), quindi la stessa app gira su Node.js, Cloudflare Workers o Deno. A differenza dei pacchetti fratelli drop-in di Mailwoman ([`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) e [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)), le sue rotte native utilizzano schemi rigorosi validati con Zod e strutture JSON coerenti.

## Installazione

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## Avvio rapido

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* return { input, components, tree, debug } from your Mailwoman pipeline */
	},
	geocode: async (address) => {
		/* return GeocodeResult */
	},
}

const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

Ogni metodo di `MailwomanAPIEngine` è facoltativo. Un metodo omesso risponde `501` (`/parse`) oppure `503` (`/geocode`, `/batch`, `/reverse`, `/resolve`, `/reload`). `/format` è integrato nel pacchetto tramite [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) e funziona senza alcun metodo del motore.

Per un server esclusivamente OGC, importa `createOGCApp` da `@mailwoman/api` o `@mailwoman/api/ogc`.

## Endpoint

### Rotte native Mailwoman

| Endpoint        | Metodo    | Body / query                                   | Quando il metodo del motore è assente |
| --------------- | --------- | ---------------------------------------------- | ------------------------------------- |
| `/parse`        | GET, POST | `{ address, debug? }` o `?address=`            | `501`                                 |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                                 |
| `/geocode`      | POST      | `{ address }`                                  | `503`                                 |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                                 |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` o query        | `503`                                 |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                                 |
| `/reload`       | POST      | —                                              | `503`                                 |
| `/format`       | POST      | `{ components, country, options? }`            | sempre disponibile                    |
| `/health`       | GET       | —                                              | `200` (stato + uptime)                |
| `/metrics`      | GET       | —                                              | sempre disponibile                    |
| `/openapi.json` | GET       | —                                              | sempre disponibile                    |

### Rotte OGC API (Common, Features, Search, DGGS Part 1)

Montate automaticamente quando passi `options.ogc`:

| Endpoint                         | Metodo | Parametri query                    | Note                         |
| -------------------------------- | ------ | ---------------------------------- | ---------------------------- |
| `/`                              | GET    | `?f=json\|html`                    | Pagina iniziale OGC          |
| `/conformance`                   | GET    | `?f=json\|html`                    | Classi di conformità OGC     |
| `/api`                           | GET    | `?f=json`                          | Documento OpenAPI 3.1 OGC    |
| `/collections`                   | GET    | `?f=json\|html`                    | Collezioni registrate        |
| `/collections/{id}`              | GET    | `?f=json\|html`                    | Riepilogo singola collezione |
| `/collections/{id}/items`        | GET    | `?bbox=&limit=&offset=&f=`         | Opt-in (`ogc.serveItems`)    |
| `/search`                        | GET    | `?q=&collections=&bbox=&limit=&f=` | OGC API Search               |
| `/dggs`                          | GET    | `?f=json\|html`                    | Catalogo DGGS Part 1         |
| `/dggs/{dggrsId}`                | GET    | `?f=json\|html`                    | Metadati DGGRS               |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET    | `?f=json\|html`                    | Riepilogo zona               |

Tutte le risposte di errore restituiscono `{ error: string, detail?: string }`. Gli errori di validazione della richiesta vengono mappati nella stessa struttura invece di esporre errori Zod grezzi.

## Opzioni

Passa un secondo argomento a `createMailwomanAPI(engine, options?)`:

- `cors` — invia per impostazione predefinita intestazioni CORS permissive (`Access-Control-Allow-Origin: *`, `GET, POST, OPTIONS`). Imposta `false` dietro un reverse proxy che gestisce CORS.
- `bodyLimitBytes` — limita la dimensione del corpo della richiesta prima del buffering (predefinito `2 MiB`, restituisce `413`).
- `batchMax` — limita la lunghezza di `addresses` su `POST /batch` e `POST /parse/batch` (predefinito `500`, restituisce `413`).
- `osmProtection` — configura limiti di frequenza e quote giornaliere per chiave (`rateLimit`), registrazione dell'enumerazione sequenziale dei numeri civici (`enumeration`), esclusione dai batch (`excludeFromBatch`, predefinito `true`) ed estrazione personalizzata della chiave client (`clientKey`).
- `ogc` — monta le rotte OGC API Common, Features, Search e DGGS Part 1 usando la tua `OGCEngine`, `baseURL` facoltativo, `dggsLayerReader` facoltativo e `serveItems` opt-in (`false` per impostazione predefinita).

## Provenienza delle coordinate e tutele OpenStreetMap

Ogni `GeocodeResult` indica letteralmente il proprio registro sorgente in `coordinate_source` (oppure `null` per centroidi amministrativi, luoghi o Plus Codes):

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

Quando un motore collegato restituisce un risultato o una conferma `openstreetmap:`, `@mailwoman/api` applica automaticamente quattro tutele lasciando invariati i livelli non OSM:

- **Limite di frequenza e quota per chiave:** limita ciascuna chiave client a 60 risultati provenienti da OSM al minuto e 1.000 al giorno (`429` con `Retry-After`).
- **Esclusione dai batch:** passa `excludeOSMSources: true` su `POST /batch` e rimuove le conferme OSM secondarie.
- **Attribuzione HTTP e JSON:** allega `X-Data-Attribution`, `Link: <https://www.openstreetmap.org/copyright>; rel="copyright"` e un oggetto `attribution` per risultato.
- **Registrazione dell'enumerazione sequenziale:** traccia i numeri civici distinti per strada in memoria LRU limitata e registra avvisi `osm_enumeration_suspected`.

## Metriche

`POST /geocode` e `POST /batch` registrano snapshot dei tempi tramite [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit). `GET /metrics` espone percentili di latenza live e conteggi per livello.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi AGPL di condivisione del codice sorgente — consulta [mailwoman.post/license](https://mailwoman.post/license).
