# @mailwoman/nuts-lookup

Resolve any European Union latitude and longitude to its Eurostat NUTS statistical-region hierarchy (levels 1, 2, and 3) offline in milliseconds. Runs point-in-polygon queries over a local `node:sqlite` database and plugs straight into [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Install

```sh
npm install @mailwoman/nuts-lookup
```

## Quick start

Build a SQLite lookup database from a [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco) NUTS GeoJSON file, then query from the CLI or Node:

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

Because NUTS codes nest by prefix (`DE3` → `DE30` → `DE300`), `explore()` locates the deepest containing polygon and derives its parent levels automatically. Coordinates outside EU NUTS coverage return `null`.

## Data attribution

Built from Eurostat GISCO NUTS boundary files (© EuroGeographics for the administrative boundaries). This package ships no boundary data. Build the database from Eurostat's GeoJSON download.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
