// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Read-only and offline: it opens the copy in the data root and no other file.
 */

import { Text } from "ink"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask, writeRawStdout } from "#cli-kit"
import { BUNDLES, resolveBundle } from "#data/published/bundles"
import { censusBundleSources, renderSourceCensus } from "#data/terms/sources"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "sources",
	description: "Read the publisher stamp on a downloaded bundle's rows",
	positionals: [
		{ name: "bundle", multiple: true, description: `Bundle names. Default: ${Object.keys(BUNDLES).join(", ")}` },
	],
	options: {
		"data-root": { type: "string", description: "Override the data root" },
	},
} as const satisfies CommandSpec

const DataSources: CommandComponent<typeof spec> = ({ options, args }) => {
	const state = useCommandTask(async () => {
		const { dataRootPath } = await import("@mailwoman/platform-node/data-root")
		const dataRoot = options.dataRoot ?? dataRootPath()
		const names = args.length ? args : Object.keys(BUNDLES)

		const lines: string[] = [
			"What the rows say about who published them, from your copy in the data root.",
			"",
			`Data root: ${dataRoot}`,
			"",
		]

		for (const name of names) {
			const { bundle } = resolveBundle(name)

			if (!bundle) {
				lines.push(`${name}: no such bundle. Known: ${Object.keys(BUNDLES).join(", ")}`, "")

				continue
			}

			lines.push(...renderSourceCensus(await censusBundleSources(bundle, dataRoot), bundle.rights.publishers), "")
		}

		lines.push(
			"A stamp the record does not name is a publisher whose terms nobody read against this bundle.",
			"This reports your copy. It is not a statement about what the published artifact contains."
		)

		writeRawStdout(`${lines.join("\n")}\n`)

		return { ok: true }
	})

	if (state.status !== "done") {
		return <CommandTaskResult state={state} running={<Text color="gray">reading…</Text>} />
	}

	return null
}

export default DataSources
