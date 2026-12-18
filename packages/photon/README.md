<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/photon/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/photon

Serve a Photon-compatible autocomplete and reverse geocoding API over Mailwoman returning GeoJSON `FeatureCollection` responses — zero Elasticsearch required.

Drop `@mailwoman/photon` behind map search widgets such as `leaflet-control-geocoder` or [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder), or pair it with [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) for structured lookups.

## Quick start

Pull the worldwide places gazetteer once, then start the server:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

Test forward and reverse queries right away:

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

Want to try it before self-hosting? Test against the hosted trial endpoint at [https://photon.mailwoman.post](https://photon.mailwoman.post).

Or install it in a Node.js project:

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## Endpoints

| Endpoint        | Behavior                                                          |
| --------------- | ----------------------------------------------------------------- |
| `/`             | HTML landing page with endpoint index and example queries         |
| `/api`          | Forward and type-ahead geocoding as a GeoJSON `FeatureCollection` |
| `/reverse`      | `lat`/`lon` reverse lookup as a GeoJSON `FeatureCollection`       |
| `/openapi.json` | Live OpenAPI 3.1 document                                         |

Queries run through Mailwoman's FST autocomplete tier and parse-then-resolve pipeline.

## Embed in your own server

`@mailwoman/photon` exposes a plain web-standard `fetch` Hono app:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

Permissive CORS (`Access-Control-Allow-Origin: *`) is enabled by default for browser map widgets. Turn it off with `--no-cors` (or `createPhotonApp(engine, { cors: false })`) when a reverse proxy manages CORS headers.

## Coordinate provenance and OSM attribution

Primary features resolved from an address-point or street-interpolation register include a `mailwoman.coordinate_source` property. When an operator attaches local OpenStreetMap layers under `$MAILWOMAN_DATA_ROOT/db/osm/`, affected features also include `mailwoman.attribution` (`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`) for map attribution controls. Deployments without OSM layers never emit OSM data or attribution. See the [HTTP interfaces reference](https://mailwoman.post/reference/http).

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
