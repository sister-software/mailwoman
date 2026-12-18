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
