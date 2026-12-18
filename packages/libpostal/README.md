# @mailwoman/libpostal

Run a libpostal-compatible `/parse` and `/expand` HTTP API over Mailwoman's neural address parser without a C toolchain, native `libpostal` build, or gazetteer.

Start the server in one command and point existing `libpostal` HTTP clients straight at it.

## Quick start

```sh
npx @mailwoman/libpostal serve --port 8081
```

```sh
curl -s "http://localhost:8081/parse?query=1600+Pennsylvania+Ave+NW,+Washington+DC+20500"
# [
#   {"label":"house_number","value":"1600"},
#   {"label":"road","value":"Pennsylvania Ave NW"},
#   {"label":"city","value":"Washington"},
#   {"label":"state","value":"DC"},
#   {"label":"postcode","value":"20500"}
# ]
```

Or install it in a Node.js project:

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## Endpoints

| Endpoint        | libpostal equivalent                                 |
| --------------- | ---------------------------------------------------- |
| `/`             | HTML landing page with endpoint index and examples   |
| `/parse`        | `parse_address` — ordered `[{ label, value }]` pairs |
| `/expand`       | `expand_address` — deterministic normalized variants |
| `/openapi.json` | Live OpenAPI 3.1 document                            |

Both `/parse` and `/expand` accept `GET` query strings and `POST` JSON bodies. `/parse` maps Mailwoman's `ComponentTag` labels to libpostal labels (`street` → `road`, `locality` → `city`, `region` → `state`, …) through `COMPONENT_TO_LIBPOSTAL`.

Mailwoman's normalization is deterministic, so `/expand` returns the original input alongside its normalized and abbreviation-expanded forms rather than libpostal's probabilistic multi-variant hypotheses.

## Embed in your own server

`createLibpostalApp` returns a plain web-standard `fetch` Hono app ready for Node.js, Cloudflare Workers, Deno, or Bun:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createLibpostalApp, type LibpostalEngine } from "@mailwoman/libpostal"

const engine: LibpostalEngine = {
	async parse(query) {
		/* return [{ classification, value }] from your parser */
	},
}

const app = createLibpostalApp(engine)
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

Permissive CORS (`Access-Control-Allow-Origin: *`) is enabled by default for browser clients. Disable it with `--no-cors` (or `createLibpostalApp(engine, { cors: false })`) when a reverse proxy handles CORS.

## Data provenance

Because libpostal returns parses and expansions without coordinates, `@mailwoman/libpostal` reads no address-point layers and serves no OpenStreetMap data. For geocoding surfaces with provenance and attribution fields, see the [HTTP interfaces reference](https://mailwoman.post/reference/http).

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
