# @mailwoman/api

The **native [Mailwoman](https://mailwoman.post) HTTP API** — an engine-agnostic `/v1` surface
(parse, geocode, batch, resolve, format) plus health, metrics, and an emitted OpenAPI document. Unlike its
drop-in siblings ([`@mailwoman/nominatim`](../nominatim), [`@mailwoman/photon`](../photon),
[`@mailwoman/libpostal`](../libpostal)), no endpoint here mimics a third-party API — this is Mailwoman's own
wire interface, so request bodies are strict and validator-enforced.

## Engine interface

The package takes a `MailwomanAPIEngine` — every method optional. An absent method answers `501` (`/v1/parse`)
or `503` (`/v1/geocode`, `/v1/batch`, `/v1/resolve`, `/v1/reload` — deps missing in production). `format` is
the one exception: it's wired in-package from [`@mailwoman/formatter`](../formatter) and always available,
with no engine method at all.

```ts
import type { MailwomanAPIEngine } from "@mailwoman/api"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* → { input, components, tree, debug } */
	},
	geocode: async (address) => {
		/* → GeocodeResult, passed through verbatim */
	},
	batch: async (addresses) => {
		/* → { results } — one row per address, in order, per-row error isolation */
	},
	resolveTree: async (tree, opts) => {
		/* → { tree } — the same tree, decorated with gazetteer coords + attribution */
	},
	reload: async () => {
		/* → { reloaded, versions } — versioned data switchover */
	},
	health: () => {
		/* → model card / data-root inventory, spread into GET /health */
	},
}
```

The `mailwoman` CLI wires the real parse/geocode/resolve stack (phase 4b); tests inject fixtures.

## Endpoints

| Endpoint          | Method    | Body / query                                   | Absent-engine status       |
| ----------------- | --------- | ---------------------------------------------- | -------------------------- |
| `/v1/parse`       | GET, POST | `{ address, debug? }` (or `?address=`)         | `501`                      |
| `/v1/parse/batch` | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                      |
| `/v1/geocode`     | POST      | `{ address }`                                  | `503`                      |
| `/v1/batch`       | POST      | `{ addresses: string[] }`                      | `503`                      |
| `/v1/reverse`     | GET, POST | `{ lat, lon, layers?, limit? }` (or query)     | `503`                      |
| `/v1/resolve`     | POST      | `{ tree: AddressTree, opts? }`                 | `503`                      |
| `/v1/reload`      | POST      | —                                              | `503`                      |
| `/v1/format`      | POST      | `{ components, country, options? }`            | always available           |
| `/health`         | GET       | —                                              | `200` (status+uptime only) |
| `/metrics`        | GET       | —                                              | always available           |
| `/openapi.json`   | GET       | —                                              | always available           |

Every error response is the native envelope: `{ error: string, detail?: string }`. A validation failure on
a strict body (e.g. `/v1/format` with no `components`) maps through the same envelope — `{ error: "invalid
request body", detail: "<short zod summary>" }` — never the raw zod shape.

## Coordinate provenance and the OpenStreetMap credit

Each `GeocodeResult` names the register row behind a house-grade coordinate in `coordinate_source`,
verbatim, and is `null` when the gazetteer's admin ladder, a venue or a plus code placed it:

```jsonc
{ "resolution_tier": "address_point", "coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" } }
```

A row reads `openstreetmap:<cc>` only when an engine attached an OpenStreetMap address-point layer an
operator built, as `geocodeAddress`'s `osmDatabases` dependency does, and a row from any other register
reads that register's own stamp. `mailwoman serve` attaches no OpenStreetMap layer, so a deployment of it
serves no OpenStreetMap data. An engine that attaches one serves OpenStreetMap data, and the
OpenStreetMap Foundation's Geocoding Guideline asks a public geocoder serving that data for a
service-level credit in its documentation or interface:

> © OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright

Whenever a `/v1/geocode` result comes directly from an `openstreetmap:` source or includes an
`openstreetmap:` endpoint in its `corroboration` record, `@mailwoman/api` applies four extraction
safeguards by default while leaving non-OSM tiers unaffected:

- **Per-key rate limit and daily quota:** Limits each client key (derived from `Authorization`,
  `X-API-Key`, `CF-Connecting-IP`, or `X-Forwarded-For`) to `60` OSM-sourced results per minute and
  `1,000` per day, answering `429` with `Retry-After` and refusing to return OSM coordinates once a
  budget is spent.
- **Batch exclusion:** `POST /v1/batch` passes `excludeOSMSources: true`, replaces primary OSM rows
  with a row error (`openstreetmap tier is excluded from batch endpoints`), and strips secondary OSM
  corroboration from register rows while keeping non-OSM rows intact.
- **HTTP and JSON attribution:** Attaches `X-Data-Attribution`, `Link: <https://www.openstreetmap.org/copyright>; rel="copyright"`,
  and a per-result `attribution` object (`credit`, `license`, `url`, `notice`).
- **Sequential enumeration logging:** Tracks distinct house numbers per `(clientKey, country, street)`
  in bounded LRU memory and logs structured `osm_enumeration_suspected` warnings when a client walks
  sequential or high-cardinality house numbers along a street.

Building a geographic or address database from OSM-sourced API results is prohibited under the
OpenStreetMap Foundation's Geocoding Guideline and Mailwoman's Terms of Service. Bulk users should
build a local database from regional extracts with `@mailwoman/osm`.

## Library use

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	/* parse, geocode, batch, resolveTree, reload, health — backed by your Mailwoman pipeline */
}
const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

## Options

`createMailwomanAPI(engine, options?)`:

- `cors` — permissive CORS (`Access-Control-Allow-Origin: *`, `GET, POST, OPTIONS`) on by default. Browser
  clients (the demo, a map widget) need it for the mutating `/v1/*` preflight. Set `false` when a reverse
  proxy already owns the CORS headers.
- `bodyLimitBytes` — max request body size, enforced ahead of every `/v1/*` handler. Default 2 MiB (kept
  from the express server's `express.json({ limit: "2mb" })`). Oversized bodies answer `413` before the body
  is buffered into memory.
- `batchMax` — max `addresses` rows accepted by `POST /v1/batch` and `POST /v1/parse/batch`. Default 500. Both endpoints answer `413` when the request exceeds this limit.
- `osmProtection` — configures per-key OSM rate limits and daily quotas (`rateLimit`), sequential house-number enumeration logging (`enumeration`), batch exclusion (`excludeFromBatch`, default `true`), and custom client key extraction (`clientKey`).

## Metrics

`POST /v1/geocode` and `POST /v1/batch` record timing to [`@mailwoman/api-kit`](../api-kit)'s generic
in-process metrics — `GET /metrics` returns the live snapshot (latency percentiles, per-tier counts).
`/v1/geocode`'s tier is read from `result["resolution_tier"]` (falling back to `"admin"`); `/v1/batch`
records whole-call latency under the fixed `"batch"` tier — per-row tier metrics are the engine's job
(phase 4b). A thrown engine error records the reserved `"error"` tier before rethrowing into the `500`
safety net.

## Status

Phase 4a: the routes, app, and OpenAPI document ship engine-agnostic, with fixture-backed tests. Phase 4b
wires the real engine into the `mailwoman serve` CLI and repoints `RemoteResolver` at `/v1/resolve`.
