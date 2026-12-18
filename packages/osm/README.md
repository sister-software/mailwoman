<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/osm/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
