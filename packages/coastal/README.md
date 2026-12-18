<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/coastal/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/coastal

Query the Environment Agency's National Coastal Erosion Risk Mapping (NCERM) for England at any coordinate under a chosen management scenario, time horizon, and climate allowance. This package provides a fast H3-indexed SQLite reader and the build pipeline for `coastal-england.db`.

## Install

```sh
npm install @mailwoman/coastal
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## Readings and scenarios

Every lookup requires a scenario key and returns either `designated` or `unknown`. Unrecognized scenario keys throw an error so a typo never masquerades as an empty result.

| Kind         | Meaning                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------- |
| `designated` | One or more authority erosion polygons for the requested scenario contain the coordinate.   |
| `unknown`    | No erosion polygon for that scenario contains the point. This reading never asserts safety. |

NCERM publishes no mapped-extent footprint, so this layer has no `designated_absence` reading. A coordinate outside any polygon may lie inland or on an unmapped stretch of coast.

Twelve scenarios span three axes, keyed without the `NCERM_` prefix (for example `NFI_2055_0CC` or `SMP_2105_95CC`, with `DEFAULT_NCERM_SCENARIO` set to `NFI_2055_0CC`):

| Axis                | Values                                                                                |
| ------------------- | ------------------------------------------------------------------------------------- |
| Management scenario | `NFI` (No Future Intervention) or `SMP` (With Shoreline Management Plans delivered)   |
| Time horizon        | `2055` (Medium Term) or `2105` (Long Term)                                            |
| Climate allowance   | `0CC` (present day), `70CC` (UKCP18 RCP8.5 70th percentile), `95CC` (95th percentile) |

Ground-instability polygons describe a separate hazard and live in their own table, exposed only through `groundInstabilityAt(latitude, longitude)`.

## Build the database

Install the UK OSTN15 datum grid once so OSGB36-to-WGS84 reprojection stays accurate to the meter, then build and verify against the Environment Agency's OGC API Features service with the [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI:

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## Data attribution

NCERM data for England is published under the Open Government Licence v3.0. Every redistribution or public display of results from `coastal-england.db` must include this credit:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

The Environment Agency states that NCERM data cannot provide details for individual properties and makes no statement about flooding. Every reading includes the authority's product limits in `reading.limits`.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
