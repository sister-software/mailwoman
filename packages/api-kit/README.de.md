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

# @mailwoman/api-kit

Erstellen Sie Web-Standard-Hono-APIs mit Live-OpenAPI-3.1/3.0.3-Generierung, Node.js-Hosting, konsistenten Fehlerformaten und schlanken Latenzmetriken.

`@mailwoman/api-kit` stellt die gemeinsame HTTP-Infrastruktur für [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) und [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal) bereit. Domänenschemata und Routen verbleiben in den jeweiligen Paketen.

## Installation

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## Schnellstart

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode` ist der einzige Node-spezifische Einstiegspunkt. Ihre `OpenAPIHono`-Anwendung bleibt ein einfacher `fetch`-Handler, der ohne Anpassungen direkt auf Cloudflare Workers, Deno oder Bun bereitgestellt werden kann.

## Enthalten

- **Node-Hosting (`serveNode`)** — bindet jede Web-Standard-`fetch`-Anwendung an einen Node-HTTP-Server.
- **OpenAPI-Ausgabe (`attachOpenAPIDocs`, `emitOpenAPIDocuments`)** — stellt `/openapi.json` (OpenAPI 3.1) direkt aus Ihrer Live-Routentabelle bereit oder gibt beide Dokumente `{ v31, v30 }` für ältere 3.0.3-Codegeneratoren aus.
- **Anfrage-Kanonisierung und Limits** — normalisiert GET-Abfrageparameter und JSON-POST-Bodies vor der Validierung, einschließlich gemeinsamer `bodyLimit`-Durchsetzung (`413` bei zu großen Payloads).
- **Konsistente Fehler und Metriken** — gibt `{ error, detail? }`-Antworten über `errorResponse` aus und erfasst Latenzhistogramme pro Stufe für `/metrics`-Endpunkte.
- **OSM-Extraktionsschutz** — gemeinsame Hilfsfunktionen für Rate-Limiting, Attribution und Schutz gegen Enumeration für Geocoding-APIs mit OpenStreetMap-Layern.

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflichten zur Veröffentlichung des Quellcodes auf – siehe [mailwoman.post/license](https://mailwoman.post/license).
