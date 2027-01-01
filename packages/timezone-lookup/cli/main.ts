#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman-timezone` — build the polygon DB, or look up a coordinate's IANA timezone.
 *
 *   ```sh
 *   mailwoman-timezone build --geojson combined-with-oceans.json --out timezone.db
 *   mailwoman-timezone --db timezone.db -- 40.7128 -74.0060
 *   ```
 *
 *   The `--` separates flags from coordinates so negative longitudes parse as positionals.
 */

import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

import { buildTimezoneDB } from "#build"
import { offsetSecForTimezone, TimezoneLookup } from "#index"

const { values, positionals } = parseArguments({
	options: {
		geojson: { type: "string" },
		out: { type: "string" },
		db: { type: "string" },
	},
	allowPositionals: true,
})

if (positionals[0] === "build") {
	if (!values.geojson || !values.out) {
		console.error("Usage: mailwoman-timezone build --geojson <path> --out <db>")

		process.exit(1)
	}

	const { features } = await buildTimezoneDB(values.geojson, values.out)

	console.error(`built ${values.out} (${features} features)`)
} else {
	const lat = Number(positionals[0])
	const lon = Number(positionals[1])

	if (!values.db || !Number.isFinite(lat) || !Number.isFinite(lon)) {
		console.error("Usage: mailwoman-timezone --db <db> -- <lat> <lon>")

		process.exit(1)
	}

	using lookup = new TimezoneLookup({ databasePath: values.db })
	// oxlint-disable-next-line unicorn/no-array-method-this-argument -- `lookup.find(lat, lon)` is a two-argument gazetteer probe rather than Array#find
	const tzid = lookup.explore(lat, lon)

	console.log(stringifyJSON({ timezone: tzid, offsetSec: tzid ? offsetSecForTimezone(tzid) : null }))
}
