#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman-nuts` — build the NUTS polygon DB, or look up a coordinate's NUTS codes.
 *
 *   ```sh
 *   mailwoman-nuts build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
 *   mailwoman-nuts --db nuts.db -- 52.52 13.405
 *   ```
 *
 *   The `--` separates flags from coordinates so negative coordinates parse as positionals.
 */

import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { prettyJSON } from "@mailwoman/sdk/values/json"

import { buildNUTSDB } from "#build"
import { NUTSLookup } from "#index"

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
		console.error("Usage: mailwoman-nuts build --geojson <path> --out <db>")

		process.exit(1)
	}

	const { regions } = await buildNUTSDB(values.geojson, values.out)

	console.error(`built ${values.out} (${regions} regions)`)
} else {
	const lat = Number(positionals[0])
	const lon = Number(positionals[1])

	if (!values.db || !Number.isFinite(lat) || !Number.isFinite(lon)) {
		console.error("Usage: mailwoman-nuts --db <db> -- <lat> <lon>")

		process.exit(1)
	}

	using lookup = new NUTSLookup({ databasePath: values.db })

	console.log(prettyJSON({ nuts: lookup.explore(lat, lon) }))
}
