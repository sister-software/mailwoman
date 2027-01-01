// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI runner measuring Valhalla hierarchical tile sizing across one or more `.osm.pbf` files.
 */

import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { prettyJSON } from "@mailwoman/sdk/values/json"

import { analyzeCorridorPBFs, I5_PNW_FREIGHT_CORRIDOR } from "#tools/dev-tools/logistics/edge-spike/corridor"

const { values } = parseArguments({
	options: {
		pbf: { type: "string", multiple: true },
		"out-json": { type: "string" },
	},
})

const pbfs = values.pbf ?? []

if (!pbfs.length) {
	throw new Error("corridor.run.ts: pass one or more --pbf <path.osm.pbf> arguments")
}

const report = await analyzeCorridorPBFs(pbfs, I5_PNW_FREIGHT_CORRIDOR)

if (values["out-json"]) {
	await writeLocalJSONFile(report, values["out-json"])
}

console.log(prettyJSON(report))
