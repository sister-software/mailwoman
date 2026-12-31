<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/fastify

Add local address parsing, geocoding, and POI search to any Fastify 5 app with one plugin registration — no external geocoding service required.

Register `@mailwoman/fastify` to mount `/parse`, `/geocode`, `/poi`, and `/health` routes matching [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), plus a typed `fastify.mailwoman` decorator for direct programmatic calls.

## Install

```sh
npm install @mailwoman/fastify fastify
```

## Quick start

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## Routes

Every route shares request and response schemas with `@mailwoman/api`:

| Route           | Body / query               | Response                                                                          |
| --------------- | -------------------------- | --------------------------------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | Parsed components and tree (`debug` is `null`)                                    |
| `GET /parse`    | `?address=`                | Same as `POST /parse`                                                             |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult` (coordinate, resolution tier, admin hierarchy, ranked candidates) |
| `POST /poi`     | `{ query }`                | POI intent and results (`501` when `poiDatabasePath` is unset)                    |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                                                   |

Missing or blank `address` or `query` inputs answer `400 { error, detail }`.

## Programmatic decorator

Call the same engine directly anywhere in your Fastify handlers:

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)` accepts per-call request options:

| Option           | Type                                       | Effect                                           |
| ---------------- | ------------------------------------------ | ------------------------------------------------ |
| `inputMode`      | `"auto"`, `"formatted"`, or `"fragmented"` | Input register used during parsing               |
| `bias`           | `Array<{ lat, lon, weight? }>`             | Points the resolver prefers candidates near      |
| `parentPlace`    | `{ id, source, strength }`                 | Parent place scoping every lookup for this query |
| `defaultCountry` | ISO 3166-1 alpha-2 code                    | Country filter scoped to this single call        |

## Plugin options

The plugin initializes its engine lazily on the first request and closes it automatically when Fastify shuts down.

| Option                  | Type               | Purpose                                                                                                    |
| ----------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | Path to `candidate.db`. Enables full geocode sessions across installed layers under `$MAILWOMAN_DATA_ROOT` |
| `resolveDatabasePath`   | `string`           | WOF admin database fallback when no candidate gazetteer resolves                                           |
| `poiDatabasePath`       | `string`           | Path to `poi.db`. Enables `POST /poi` and `app.mailwoman.poi`                                              |
| `locale`                | `string`           | Pin a weights locale for this registration (register twice under separate prefixes for multiple locales)   |
| `prefix`                | `string`           | Route prefix such as `"/geo"`                                                                              |
| `pipeline`              | `InjectedPipeline` | Pre-built parse function or test double. Skips weight loading. You own its lifecycle                       |

When both `candidateDatabasePath` and `resolveDatabasePath` are omitted, the plugin runs weights-only: `/parse` works offline and `/geocode` returns parsed components with `lat` and `lon` set to `null`.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
