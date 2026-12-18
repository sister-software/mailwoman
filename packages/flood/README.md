# @mailwoman/flood

Look up the Environment Agency's Flood Map for Planning designations for England at rooftop precision. This package provides a fast H3-indexed SQLite reader over unsimplified authority polygons and the build pipeline for `flood.db`.

## Install

```sh
npm install @mailwoman/flood
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## Readings

The reader keeps designated zones, designated absences, and unmapped territory strictly separate:

| Kind                 | Meaning                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| `designated`         | The Environment Agency assigns `FZ2` or `FZ3` at this coordinate, verified against unsimplified rings.  |
| `designated_absence` | The point lies inside England's mapped footprint outside `FZ2` and `FZ3` (Flood Zone 1).                |
| `unknown`            | The point lies outside England's coverage footprint (for example Wales, Scotland, or Northern Ireland). |

Every reading is a statement about the authority's map rather than an individual property risk assessment. Flood Zone 1 makes no statement about surface water, groundwater, sewer failure, or residual risk behind flood defenses. Every reading includes the authority's stated limits in `reading.limits`.

## Build the database

Install the UK OSTN15 datum grid once so OSGB36-to-WGS84 reprojection stays accurate to the meter, then build and verify against the Environment Agency's OGC API Features service with the [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI:

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## Data attribution

Flood Map for Planning data and the Office for National Statistics England boundary are published under the Open Government Licence v3.0. Every redistribution or public display of results from `flood.db` must include both credits:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
