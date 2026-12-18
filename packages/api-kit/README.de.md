<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
