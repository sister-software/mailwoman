<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/flood/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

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
