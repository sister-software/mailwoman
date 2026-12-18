<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/api/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/api

Serve Mailwoman's unified HTTP API and standards-compliant OGC APIs (Common, Features, Search, and DGGS Part 1) from one lightweight Hono app, complete with live OpenAPI 3.1 docs.

`@mailwoman/api` is engine-agnostic and web-standard (`fetch`-based), so the same app runs on Node.js, Cloudflare Workers, or Deno. Unlike Mailwoman's drop-in siblings ([`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon), and [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)), its native routes use strict Zod-validated schemas and consistent JSON envelopes.

## Install

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## Quick start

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

Every `MailwomanAPIEngine` method is optional. An omitted method answers `501` (`/parse`) or `503` (`/geocode`, `/batch`, `/reverse`, `/resolve`, `/reload`). `/format` is wired in-package from [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) and works without any engine method.

For an OGC-only server, import `createOGCApp` from `@mailwoman/api` or `@mailwoman/api/ogc`.

## Endpoints

### Native Mailwoman routes

| Endpoint        | Method    | Body / query                                   | When engine method is absent |
| --------------- | --------- | ---------------------------------------------- | ---------------------------- |
| `/parse`        | GET, POST | `{ address, debug? }` or `?address=`           | `501`                        |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                        |
| `/geocode`      | POST      | `{ address }`                                  | `503`                        |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                        |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` or query       | `503`                        |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                        |
| `/reload`       | POST      | —                                              | `503`                        |
| `/format`       | POST      | `{ components, country, options? }`            | always available             |
| `/health`       | GET       | —                                              | `200` (status + uptime)      |
| `/metrics`      | GET       | —                                              | always available             |
| `/openapi.json` | GET       | —                                              | always available             |

### OGC API routes (Common, Features, Search, DGGS Part 1)

Mounted automatically when you pass `options.ogc`:

| Endpoint                         | Method | Query parameters                   | Notes                     |
| -------------------------------- | ------ | ---------------------------------- | ------------------------- |
| `/`                              | GET    | `?f=json\|html`                    | OGC landing page          |
| `/conformance`                   | GET    | `?f=json\|html`                    | OGC conformance classes   |
| `/api`                           | GET    | `?f=json`                          | OGC OpenAPI 3.1 document  |
| `/collections`                   | GET    | `?f=json\|html`                    | Registered collections    |
| `/collections/{id}`              | GET    | `?f=json\|html`                    | Single collection summary |
| `/collections/{id}/items`        | GET    | `?bbox=&limit=&offset=&f=`         | Opt-in (`ogc.serveItems`) |
| `/search`                        | GET    | `?q=&collections=&bbox=&limit=&f=` | OGC API Search            |
| `/dggs`                          | GET    | `?f=json\|html`                    | DGGS Part 1 catalog       |
| `/dggs/{dggrsId}`                | GET    | `?f=json\|html`                    | DGGRS metadata            |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET    | `?f=json\|html`                    | Zone summary              |

All error responses return `{ error: string, detail?: string }`. Request validation failures map into the same envelope instead of exposing raw Zod errors.

## Options

Pass a second argument to `createMailwomanAPI(engine, options?)`:

- `cors` — sends permissive CORS headers (`Access-Control-Allow-Origin: *`, `GET, POST, OPTIONS`) by default. Set `false` behind a reverse proxy that owns CORS.
- `bodyLimitBytes` — caps request body size before buffering (default `2 MiB`, returns `413`).
- `batchMax` — caps `addresses` length on `POST /batch` and `POST /parse/batch` (default `500`, returns `413`).
- `osmProtection` — configures per-key rate limits and daily quotas (`rateLimit`), sequential house-number enumeration logging (`enumeration`), batch exclusion (`excludeFromBatch`, default `true`), and custom client key extraction (`clientKey`).
- `ogc` — mounts the OGC API Common, Features, Search, and DGGS Part 1 routes using your `OGCEngine`, optional `baseURL`, optional `dggsLayerReader`, and opt-in `serveItems` (`false` by default).

## Coordinate provenance and OpenStreetMap safeguards

Every `GeocodeResult` names its source register verbatim in `coordinate_source` (or `null` for admin centroids, venues, or plus codes):

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

When an attached engine serves an `openstreetmap:` result or corroboration, `@mailwoman/api` enforces four safeguards automatically while leaving non-OSM tiers untouched:

- **Per-key rate limit and quota:** caps each client key to 60 OSM-sourced results per minute and 1,000 per day (`429` with `Retry-After`).
- **Batch exclusion:** passes `excludeOSMSources: true` on `POST /batch` and strips secondary OSM corroboration.
- **HTTP and JSON attribution:** attaches `X-Data-Attribution`, `Link: <https://www.openstreetmap.org/copyright>; rel="copyright"`, and a per-result `attribution` object.
- **Sequential enumeration logging:** tracks distinct house numbers per street in bounded LRU memory and logs `osm_enumeration_suspected` warnings.

## Metrics

`POST /geocode` and `POST /batch` record timing snapshots through [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit). `GET /metrics` exposes live latency percentiles and per-tier counts.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
