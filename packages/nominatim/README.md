<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/nominatim/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/nominatim

Run a Nominatim-compatible forward and reverse geocoding API over Mailwoman — zero PostgreSQL, zero `osm2pgsql` imports.

Point any existing Nominatim client (`geopy`, Leaflet, custom HTTP code) at `@mailwoman/nominatim` and get structured geocoding plus rich OpenCage-style annotations out of the box.

## Quick start

Pull the worldwide places gazetteer once, then start the server:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

Query it from any Nominatim client:

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

Or install it in a Node.js project:

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## Endpoints

| Endpoint        | Behavior                                                  | Status  |
| --------------- | --------------------------------------------------------- | ------- |
| `/`             | HTML landing page with endpoint index and example queries | shipped |
| `/search`       | Free-text `q` and structured forward geocoding            | shipped |
| `/reverse`      | `lat`/`lon` point-in-polygon reverse geocoding            | shipped |
| `/status`       | Health check and embedded database build dates            | shipped |
| `/openapi.json` | Live OpenAPI 3.1 document                                 | shipped |
| `/lookup`       | Resolve known place IDs                                   | planned |

`addressdetails=1` resolves down to `house_number` and `road` when present. Need search-as-you-type autocomplete? Pair this package with [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon).

## Embed in your own server

`@mailwoman/nominatim` is engine-agnostic and exposes a plain web-standard `fetch` Hono app:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

Permissive CORS (`Access-Control-Allow-Origin: *`) is enabled by default for browser clients. Pass `--no-cors` (or `createNominatimApp(engine, { cors: false })`) behind a reverse proxy that owns CORS headers.

## Rich annotations and data freshness

- **OpenCage-style `annotations`:** Includes DMS, MGRS, geohash, Maidenhead, Mercator coordinates, sun times, qibla direction, flag, calling code, and currency, plus IANA timezone, UN/LOCODE, and EU NUTS codes when their bundles are installed.
- **Built-in `/status` provenance:** Reports `data_updated` from each database's sealed `layer_manifest` alongside a native `mailwoman.artifacts` inventory so you always know exact build dates.
- **Coordinate provenance and OSM credit:** Address-point results include `mailwoman.coordinate_source`. When an operator attaches local OpenStreetMap layers under `$MAILWOMAN_DATA_ROOT/db/osm/`, affected results automatically append the ODbL credit to `licence`. Deployments without OSM layers never emit OSM data or credits. See the [HTTP interfaces reference](https://mailwoman.post/reference/http).

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
