# @mailwoman/timezone-lookup

Resolve any latitude and longitude to its IANA timezone identifier and current UTC offset offline on the server. Runs fast bounding-box prefiltered point-in-polygon queries over `node:sqlite`, computes offsets via native `Intl` with no tz-database dependency, and plugs directly into [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Install

```sh
npm install @mailwoman/timezone-lookup
```

## Quick start

Build a SQLite database from a [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) GeoJSON release, then query from the CLI or Node:

```sh
npx @mailwoman/timezone-lookup build --geojson combined-with-oceans.json --out timezone.db
npx @mailwoman/timezone-lookup --db timezone.db -- 40.7128 -74.0060
# {"timezone":"America/New_York","offsetSec":-18000}
```

```ts
import { TimezoneLookup, makeTimezoneAnnotator, offsetSecForTimezone } from "@mailwoman/timezone-lookup"

using lookup = new TimezoneLookup({ databasePath: "timezone.db" })
const tz = lookup.explore(35.6762, 139.6503) // "Asia/Tokyo"
const offsetSec = tz ? offsetSecForTimezone(tz) : null // 32400

const annotator = makeTimezoneAnnotator(lookup)
```

## Data attribution

Built from [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) polygons (ODbL). Attribution and share-alike terms apply to any built timezone database you redistribute.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
