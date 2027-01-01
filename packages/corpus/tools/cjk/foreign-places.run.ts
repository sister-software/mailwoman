// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Writes the CJK-script rows of non-CJK countries as a versioned CJK corpus.
 *
 *   Usage:
 *     node packages/corpus/tools/cjk/foreign-places.run.ts \
 *       --parquet <corpus dir>/wof-admin.parquet --split-attribute <corpus dir>/wof-admin.split.<hash>.json \
 *       --out-dir $MAILWOMAN_DATA_ROOT/corpus/versioned/v8-cjk-foreign-places-<date> [--force]
 */

import { parseArguments, requiredArgument } from "@mailwoman/platform-node/scripting/arguments"
import { orderedJSON } from "@mailwoman/sdk/values/json"

import { buildForeignPlaces } from "#sdk/cjk/foreign-places"

const { values } = parseArguments({
	options: {
		parquet: { type: "string" },
		"split-attribute": { type: "string" },
		"out-dir": { type: "string" },
		force: { type: "boolean", default: false },
	},
})

const command = "cjk-foreign-places"

const report = await buildForeignPlaces({
	parquet: requiredArgument(command, "--parquet", values.parquet),
	splitAttribute: requiredArgument(command, "--split-attribute", values["split-attribute"]),
	outDir: requiredArgument(command, "--out-dir", values["out-dir"]),
	force: values.force,
})

console.log(orderedJSON(report, { indent: "\t" }))
