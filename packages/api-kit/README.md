# @mailwoman/api-kit

Build web-standard Hono APIs with live OpenAPI 3.1/3.0.3 generation, Node.js hosting, consistent error envelopes, and lightweight latency metrics.

`@mailwoman/api-kit` supplies the shared HTTP plumbing used across [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon), and [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal). Domain schemas and routes stay inside the packages that own them.

## Install

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## Quick start

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode` is the only Node-specific entry point. Your `OpenAPIHono` app remains a plain `fetch` handler that deploys directly to Cloudflare Workers, Deno, or Bun without modification.

## What's included

- **Node hosting (`serveNode`)** — binds any web-standard `fetch` app to a Node HTTP server.
- **OpenAPI emitters (`attachOpenAPIDocs`, `emitOpenAPIDocuments`)** — serves `/openapi.json` (OpenAPI 3.1) directly from your live route table, or emits both `{ v31, v30 }` documents for legacy 3.0.3 code generators.
- **Request canonicalization and limits** — normalizes GET query parameters and JSON POST bodies ahead of validation, with shared `bodyLimit` enforcement (`413` on oversized payloads).
- **Consistent errors and metrics** — emits `{ error, detail? }` envelopes via `errorResponse` and records per-tier latency histograms for `/metrics` endpoints.
- **OSM extraction guards** — shared rate-limit, attribution, and enumeration helpers for geocoding APIs that attach OpenStreetMap layers.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
