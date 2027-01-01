// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman corpus merge-source --inputs <a.parquet,b.parquet> --out <merged.parquet>` —
 *   merge one source's overlay parquet files into a single file whose rows are shuffled across them.
 *
 *   An epoch draws a bounded number of rows per source and reads one row-group to get them, so a source
 *   whose countries sit in separate files reaches only the countries of the file the draw lands in.
 *   The command merges and shuffles records so every output row-group contains every country in the source.
 */

import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { Box, Text } from "ink"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "merge-source",
	description: "Merge one source's parquet files into a single shuffled file.",
	options: {
		inputs: { type: "string", required: true, description: "Parquet files to merge, comma-separated" },
		out: { type: "string", required: true, description: "The merged parquet file to write" },
		window: { type: "number", description: "Rows held in memory while shuffling" },
		"rows-per-country": {
			type: "number",
			description: "Keep at most this many rows per country, written in one hash order across every input",
		},
		"cell-floor": {
			type: "number",
			description:
				"Keep this many rows of every cell before the per-country fill, so a rare structure reaches the sample",
		},
		"cell-keys": {
			type: "string",
			description: "Cell key sets for --cell-floor, comma-separated: structure, wof-name-slot. Defaults to structure",
		},
		seed: { type: "number", description: "Shuffle seed. Defaults to the corpus writer's own" },
	},
} as const satisfies CommandSpec

const Cmd: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const { CELL_KEYS, mergeSourceFiles } = await import("@mailwoman/corpus/tools/overlay/merge-source")
		const inputs = extractDelimited(options.inputs)
		const sampled = typeof options.rowsPerCountry === "number" || typeof options.cellFloor === "number"

		if (inputs.length < 2 && !sampled) {
			throw new CommandError(`--inputs names ${inputs.length} file; merging takes two or more`)
		}

		const keyNames = options.cellKeys ? extractDelimited(options.cellKeys) : ["structure"]
		const unknown = keyNames.filter((name) => !Object.hasOwn(CELL_KEYS, name))

		if (unknown.length) {
			throw new CommandError(
				`--cell-keys: unknown key set ${unknown.join(", ")}; known: ${Object.keys(CELL_KEYS).join(", ")}`
			)
		}

		const cellFloor =
			typeof options.cellFloor === "number"
				? { rows: options.cellFloor, keys: keyNames.flatMap((name) => CELL_KEYS[name as keyof typeof CELL_KEYS]) }
				: undefined

		return mergeSourceFiles({
			inputs,
			output: options.out,
			windowSize: options.window,
			rowsPerCountry: options.rowsPerCountry,
			cellFloor,
			seed: options.seed,
		})
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	const { rows, byCountry, bySource, outputs } = state.result
	const countries = Object.entries(byCountry).toSorted(([, a], [, b]) => b - a)

	return (
		<Box flexDirection="column">
			<Text>
				{rows.toLocaleString()} rows → {outputs.length} file{outputs.length === 1 ? "" : "s"}
			</Text>

			{outputs.map((output) => (
				<Text key={output}>{`  ${output}`}</Text>
			))}

			<Text>{`  source: ${Object.keys(bySource).join(", ")}`}</Text>

			{countries.map(([country, count]) => (
				<Text key={country}>{`  ${country}: ${count.toLocaleString()}`}</Text>
			))}
		</Box>
	)
}

export default Cmd
