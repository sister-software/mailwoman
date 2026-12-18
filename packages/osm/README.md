<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/osm

Build and query per-country OpenStreetMap rooftop address-point databases locally from Geofabrik `.osm.pbf` extracts. This package contains code only and ships zero OpenStreetMap data bytes.

## Install

```sh
npm install mailwoman @mailwoman/osm
```

Requires Node.js `^24.22.3 || >=26.13.1`. Building databases from `.osm.pbf` extracts also requires GDAL (`ogr2ogr`) on your `PATH`.

## Quick start

Build and activate a local per-country database through the [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI:

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

Open locally built extracts programmatically with `OSMRegionDatabaseProvider`:

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## Capabilities

- **Address-point-first extraction:** Writes exact `addr:housenumber` node coordinates and building-polygon centroids, never synthesizing house-number ranges from scattered points.
- **Bounded LRU handle cache:** `OSMRegionDatabaseProvider` caches up to 16 open country handles (`maxOpenFiles`) with an 8 MiB SQLite page cache per file (`cacheSizeKiB`) and disposes evicted handles synchronously.
- **Locale-aligned street normalization:** Supports locale-aware street folding across `AU`, `CA`, `DE`, `FR`, `GB`, `ID`, `NL`, `NZ`, `PK`, `PL`, and `VN` (`streetLocaleForOSMCountry`, `supportedOSMCountries`).
- **Country-outline clipping:** Clips regional Geofabrik extracts to ADM0 boundaries so border towns from neighboring countries do not leak into a country's database.
- **License policy checks:** Pass an `admit` callback to `OSMRegionDatabaseProvider.create` or set `MAILWOMAN_DATA_POLICY=no-share-alike` to reject share-alike databases at startup.

## OpenStreetMap ODbL boundary and attribution

OpenStreetMap data is published under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL).

- **Code-only npm package:** This package contains no OpenStreetMap extracts, databases, or fixtures. Under ODbL section 2.3(a), the software used to build or read a database remains under Mailwoman's code license.
- **Local Derivative Databases:** Each built database is an OpenStreetMap Derivative Database created on your machine from a Geofabrik extract you download. Mailwoman doesn't publish prebuilt OpenStreetMap databases, and Mailwoman's core gazetteer contains no OpenStreetMap data.
- **Attribution and share-alike obligations:** When you publicly use a built OpenStreetMap database or a public geocoding service backed by it, credit `© OpenStreetMap contributors` with a link to [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) and fulfill ODbL sections 4.4 and 4.6. Every built database records `ODbL-1.0`, its source URL, and its SHA-256 digest in `layer_manifest`. See the [OpenStreetMap attribution guide](https://mailwoman.post/resources/osm/attribution) for full details.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
