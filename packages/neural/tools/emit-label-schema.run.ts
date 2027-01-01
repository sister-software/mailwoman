// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Writes `data/label-schema.v1.json` from the TypeScript label constants, the semantic
 *   tag registry and the committed address-system registry, and formats it with oxfmt.
 *
 *   With `--check`, the tool only reads the committed file.
 *   It exits non-zero when that file's content differs from the constants.
 *
 *   Usage: `node packages/neural/tools/emit-label-schema.run.ts [--check]`
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath, workspacePath } from "@mailwoman/platform-node/paths"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { prettyJSON } from "@mailwoman/sdk/values/json"

import { buildLabelSchema, type LabelSchema } from "#labels/schema"
import { readAddressSystemsReference } from "#tools/address-system-registry"

const { values } = parseArguments({ options: { check: { type: "boolean", default: false } } })

const target = workspacePath("neural", "data", "label-schema.v1.json")
const schema = buildLabelSchema(await readAddressSystemsReference())

if (values.check) {
	const committed = await readLocalJSONFile<LabelSchema>(target)

	// Both sides go through one serializer, so oxfmt's layout of the committed file doesn't affect the comparison.
	if (prettyJSON(committed) === prettyJSON(schema)) {
		console.log(`${target} matches the label constants`)
	} else {
		console.error(`${target} differs from the label constants; rerun without --check`)

		process.exitCode = 1
	}
} else {
	await writeLocalJSONFile(schema, target)
	await runFile("yarn", ["oxfmt", target], { cwd: repoRootPath() })

	console.log(`wrote ${target}`)
}
