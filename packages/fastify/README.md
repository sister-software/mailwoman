<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/fastify/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
