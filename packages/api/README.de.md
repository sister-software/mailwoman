<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/api

Stellen Sie die einheitliche HTTP-API von Mailwoman sowie standardkonforme OGC-APIs (Common, Features, Search und DGGS Part 1) über eine leichtgewichtige Hono-Anwendung bereit — inklusive dynamischer OpenAPI-3.1-Dokumentation.

`@mailwoman/api` ist Engine-unabhängig und basiert auf Webstandards (`fetch`), sodass dieselbe Anwendung unter Node.js, Cloudflare Workers oder Deno läuft. Im Gegensatz zu den Drop-in-Schwesterpaketen von Mailwoman ([`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) und [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)) verwenden die nativen Routen strikte, mit Zod validierte Schemata und konsistente JSON-Antwortstrukturen.

## Installation

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## Schnellstart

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

Jede Methode von `MailwomanAPIEngine` ist optional. Eine nicht angegebene Methode antwortet mit `501` (`/parse`) oder `503` (`/geocode`, `/batch`, `/reverse`, `/resolve`, `/reload`). `/format` ist im Paket direkt über [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) eingebunden und funktioniert ohne Engine-Methode.

Für einen reinen OGC-Server importieren Sie `createOGCApp` aus `@mailwoman/api` oder `@mailwoman/api/ogc`.

## Endpunkte

### Native Mailwoman-Routen

| Endpunkt        | Methode   | Body / Query                                   | Wenn die Engine-Methode fehlt |
| --------------- | --------- | ---------------------------------------------- | ----------------------------- |
| `/parse`        | GET, POST | `{ address, debug? }` oder `?address=`         | `501`                         |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                         |
| `/geocode`      | POST      | `{ address }`                                  | `503`                         |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                         |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` oder Query     | `503`                         |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                         |
| `/reload`       | POST      | —                                              | `503`                         |
| `/format`       | POST      | `{ components, country, options? }`            | immer verfügbar               |
| `/health`       | GET       | —                                              | `200` (Status + Laufzeit)     |
| `/metrics`      | GET       | —                                              | immer verfügbar               |
| `/openapi.json` | GET       | —                                              | immer verfügbar               |

### OGC-API-Routen (Common, Features, Search, DGGS Part 1)

Werden automatisch eingebunden, wenn Sie `options.ogc` übergeben:

| Endpunkt                         | Methode | Query-Parameter                    | Hinweise                  |
| -------------------------------- | ------- | ---------------------------------- | ------------------------- |
| `/`                              | GET     | `?f=json\|html`                    | OGC-Startseite            |
| `/conformance`                   | GET     | `?f=json\|html`                    | OGC-Konformitätsklassen   |
| `/api`                           | GET     | `?f=json`                          | OGC-OpenAPI-3.1-Dokument  |
| `/collections`                   | GET     | `?f=json\|html`                    | Registrierte Sammlungen   |
| `/collections/{id}`              | GET     | `?f=json\|html`                    | Übersicht einer Sammlung  |
| `/collections/{id}/items`        | GET     | `?bbox=&limit=&offset=&f=`         | Opt-in (`ogc.serveItems`) |
| `/search`                        | GET     | `?q=&collections=&bbox=&limit=&f=` | OGC API Search            |
| `/dggs`                          | GET     | `?f=json\|html`                    | DGGS-Part-1-Katalog       |
| `/dggs/{dggrsId}`                | GET     | `?f=json\|html`                    | DGGRS-Metadaten           |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET     | `?f=json\|html`                    | Zonenübersicht            |

Alle Fehlerantworten liefern `{ error: string, detail?: string }`. Validierungsfehler bei Anfragen werden auf dasselbe Format abgebildet, anstatt rohe Zod-Fehler offenzulegen.

## Optionen

Übergeben Sie ein zweites Argument an `createMailwomanAPI(engine, options?)`:

- `cors` — sendet standardmäßig offene CORS-Header (`Access-Control-Allow-Origin: *`, `GET, POST, OPTIONS`). Setzen Sie den Wert auf `false`, wenn ein vorgelagerter Reverse-Proxy CORS verwaltet.
- `bodyLimitBytes` — begrenzt die Größe des Anfrage-Bodys vor dem Puffern (Standard `2 MiB`, antwortet mit `413`).
- `batchMax` — begrenzt die Länge von `addresses` bei `POST /batch` und `POST /parse/batch` (Standard `500`, antwortet mit `413`).
- `osmProtection` — konfiguriert Ratenbegrenzungen und Tageskontingente pro Schlüssel (`rateLimit`), Protokollierung sequenzieller Hausnummernabfragen (`enumeration`), Batch-Ausschluss (`excludeFromBatch`, Standard `true`) sowie benutzerdefinierte Client-Schlüssel-Extraktion (`clientKey`).
- `ogc` — bindet die OGC-API-Routen für Common, Features, Search und DGGS Part 1 mithilfe Ihrer `OGCEngine`, optionaler `baseURL`, optionalem `dggsLayerReader` und Opt-in-Option `serveItems` (standardmäßig `false`) ein.

## Koordinatenherkunft und OpenStreetMap-Schutzmaßnahmen

Jedes `GeocodeResult` nennt sein Quellregister wortwörtlich in `coordinate_source` (oder `null` für administrative Schwerpunkte, Veranstaltungsorte oder Plus Codes):

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

Wenn eine angebundene Engine ein `openstreetmap:`-Ergebnis oder eine entsprechende Bestätigung liefert, setzt `@mailwoman/api` automatisch vier Schutzmaßnahmen durch, während Nicht-OSM-Stufen unverändert bleiben:

- **Ratenbegrenzung und Kontingent pro Schlüssel:** begrenzt jeden Client-Schlüssel auf 60 OSM-basierte Ergebnisse pro Minute und 1.000 pro Tag (`429` mit `Retry-After`).
- **Batch-Ausschluss:** übergibt `excludeOSMSources: true` bei `POST /batch` und entfernt sekundäre OSM-Bestätigungen.
- **HTTP- und JSON-Attribuierung:** fügt `X-Data-Attribution`, `Link: <https://www.openstreetmap.org/copyright>; rel="copyright"` sowie ein `attribution`-Objekt pro Ergebnis hinzu.
- **Protokollierung sequenzieller Enumeration:** verfolgt eindeutige Hausnummern pro Straße in begrenztem LRU-Speicher und protokolliert `osm_enumeration_suspected`-Warnungen.

## Metriken

`POST /geocode` und `POST /batch` zeichnen Zeitmessungs-Snapshots über [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit) auf. `GET /metrics` stellt Live-Latenzperzentile und Zähler pro Auflösungsstufe bereit.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
