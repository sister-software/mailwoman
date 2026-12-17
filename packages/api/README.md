# @mailwoman/api

The **native [Mailwoman](https://mailwoman.post) HTTP and OGC API** — an engine-agnostic surface
(parse, geocode, batch, resolve, format) plus health, metrics, OpenAPI, and OGC API Common, Features,
Search, and DGGS Part 1 routes (`/`, `/conformance`, `/api`, `/collections`, `/search`, `/dggs`). Unlike its
drop-in siblings ([`@mailwoman/nominatim`](../nominatim), [`@mailwoman/photon`](../photon),
[`@mailwoman/libpostal`](../libpostal)), `/parse`, `/geocode`, `/batch`, `/reverse`, `/resolve`, `/reload`,
and `/format` form Mailwoman's own wire interface with strict, validator-enforced request bodies, while the
OGC routes implement the OGC API standards and can also be mounted standalone with `createOGCApp`.

## Engine interface

The package takes a `MailwomanAPIEngine` — every method optional. An absent method answers `501` (`/parse`)
or `503` (`/geocode`, `/batch`, `/resolve`, `/reload` — deps missing in production). `format` is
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

The `mailwoman serve` CLI wires the full parse, geocode, and resolve engine; standalone callers and tests can supply a custom `MailwomanAPIEngine`.

## Endpoints

| Endpoint                         | Method    | Body / query                                   | Absent-engine status       |
| -------------------------------- | --------- | ---------------------------------------------- | -------------------------- |
| `/parse`                         | GET, POST | `{ address, debug? }` (or `?address=`)         | `501`                      |
| `/parse/batch`                   | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                      |
| `/geocode`                       | POST      | `{ address }`                                  | `503`                      |
| `/batch`                         | POST      | `{ addresses: string[] }`                      | `503`                      |
| `/reverse`                       | GET, POST | `{ lat, lon, layers?, limit? }` (or query)     | `503`                      |
| `/resolve`                       | POST      | `{ tree: AddressTree, opts? }`                 | `503`                      |
| `/reload`                        | POST      | —                                              | `503`                      |
| `/format`                        | POST      | `{ components, country, options? }`            | always available           |
| `/health`                        | GET       | —                                              | `200` (status+uptime only) |
| `/metrics`                       | GET       | —                                              | always available           |
| `/openapi.json`                  | GET       | —                                              | always available           |
| `/`                              | GET       | `?f=json\|html`                                | mounted when `ogc` is set  |
| `/conformance`                   | GET       | `?f=json\|html`                                | mounted when `ogc` is set  |
| `/api`                           | GET       | `?f=json`                                      | mounted when `ogc` is set  |
| `/collections`                   | GET       | `?f=json\|html`                                | mounted when `ogc` is set  |
| `/collections/{id}`              | GET       | `?f=json\|html`                                | mounted when `ogc` is set  |
| `/collections/{id}/items`        | GET       | `?bbox=&limit=&offset=&f=`                     | opt-in (`ogc.serveItems`)  |
| `/search`                        | GET       | `?q=&collections=&bbox=&limit=&f=`             | mounted when `ogc` is set  |
| `/dggs`                          | GET       | `?f=json\|html`                                | mounted when `ogc` is set  |
| `/dggs/{dggrsId}`                | GET       | `?f=json\|html`                                | mounted when `ogc` is set  |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET       | `?f=json\|html`                                | mounted when `ogc` is set  |

Every error response is the native envelope: `{ error: string, detail?: string }`. A validation failure on
a strict body (e.g. `/format` with no `components`) maps through the same envelope — `{ error: "invalid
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

Whenever a `/geocode` result comes directly from an `openstreetmap:` source or includes an
`openstreetmap:` endpoint in its `corroboration` record, `@mailwoman/api` applies four extraction
safeguards by default while leaving non-OSM tiers unaffected:

- **Per-key rate limit and daily quota:** Limits each client key (derived from `Authorization`,
  `X-API-Key`, `CF-Connecting-IP`, or `X-Forwarded-For`) to `60` OSM-sourced results per minute and
  `1,000` per day, answering `429` with `Retry-After` and refusing to return OSM coordinates once a
  budget is spent.
- **Batch exclusion:** `POST /batch` passes `excludeOSMSources: true`, replaces primary OSM rows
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
  clients (the demo, a map widget) need it for the mutating JSON preflights. Set `false` when a reverse
  proxy already owns the CORS headers.
- `bodyLimitBytes` — max request body size, enforced ahead of every route handler. Default 2 MiB. Oversized bodies answer `413` before the body is buffered into memory.
- `batchMax` — max `addresses` rows accepted by `POST /batch` and `POST /parse/batch`. Default 500. Both endpoints answer `413` when the request exceeds this limit.
- `osmProtection` — configures per-key OSM rate limits and daily quotas (`rateLimit`), sequential house-number enumeration logging (`enumeration`), batch exclusion (`excludeFromBatch`, default `true`), and custom client key extraction (`clientKey`).
- `ogc` — mounts the OGC API Common, Features, Search, and DGGS Part 1 surface (`/`, `/conformance`, `/api`, `/collections`, `/search`, `/dggs`) alongside the native routes using the provided `OGCEngine`, optional `baseURL`, optional `dggsLayerReader`, and opt-in `serveItems` (`false` by default). For an OGC-only server, import `createOGCApp` from `@mailwoman/api` or `@mailwoman/api/ogc`.

## Metrics

`POST /geocode` and `POST /batch` record timing to [`@mailwoman/api-kit`](../api-kit)'s generic
in-process metrics — `GET /metrics` returns the live snapshot (latency percentiles, per-tier counts).
`/geocode`'s tier is read from `result["resolution_tier"]` (falling back to `"admin"`); `/batch`
records whole-call latency under the fixed `"batch"` tier, while per-row tier metrics are recorded by the
engine. A thrown engine error records the reserved `"error"` tier before rethrowing into the `500` safety
net.
