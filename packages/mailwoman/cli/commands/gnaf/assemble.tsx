// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gnaf assemble --standard-dir <G-NAF/.../Standard> --out <assembled-au.jsonl>`
 *
 *   Assemble a sampled, component-labeled Australian address set from the G-NAF
 *   (Geocoded National Address File) relational PSV distribution, joining ADDRESS_DETAIL
 *   to STREET_LOCALITY to locality and reservoir-sampling across states.
 *   Streams via the house `PSVSpliterator`.
 *
 *   Memory stays bounded (the two lookup tables as Maps, the 16.9M address rows sampled in one pass).
 *
 *   The output jsonl is the input to the `gnaf` corpus adapter (`mailwoman corpus build`),
 *   which renders each tuple in multiple word orders to teach the model AU's postcode-first layout.
 *   `--holdout` excludes the benchmark addresses by (street, locality, postcode)
 *   so the training database never overlaps the eval.
 *   Open G-NAF license — attribute "Geoscape Australia".
 */

import { Box, Text } from "ink"

import {
	type CommandSpec,
	CommandTaskResult,
	type CommandComponent,
	StageLine,
	useCommandTask,
	useStageProgress,
} from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "assemble",
	description: "Assemble a sampled component-labeled G-NAF address set.",
	options: {
		"standard-dir": { type: "string", required: true, description: "G-NAF Standard directory" },
		n: {
			type: "number",
			default: 150_000,
			validate: (value) => Number.isInteger(value) && value > 0,
			validationMessage: "--n must be a positive integer.",
			description: "Sample size",
		},
		out: { type: "string", required: true, description: "Output JSONL path" },
		holdout: { type: "string", description: "Eval JSONL excluded from the training database" },
	},
} as const satisfies CommandSpec

const GNAFAssemble: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()

	const state = useCommandTask(async () => {
		const { assembleGNAF } = await import("@mailwoman/corpus/sdk/au/adapters/gnaf/assemble")

		return assembleGNAF({
			standardDir: options.standardDir,
			sampleSize: options.n,
			out: options.out,
			holdoutPath: options.holdout,
			onProgress: progress.stage("assemble"),
		})
	})

	if (state.status === "error") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		const done = state.result

		return (
			<Box flexDirection="column">
				<Text>
					<Text color="green">✓</Text> {done.written.toLocaleString()} tuples sampled (of {done.seen.toLocaleString()}{" "}
					valid
					{done.heldOut ? `, ${done.heldOut.toLocaleString()} held out` : ""})
				</Text>
				<Text dimColor>
					by state:{" "}
					{Object.entries(done.byState)
						.map(([s, n]) => `${s}=${n}`)
						.join(" ")}
				</Text>
			</Box>
		)
	}

	return (
		<Box flexDirection="column">
			<Text>assembling G-NAF Australian addresses…</Text>
			<StageLine progress={progress} />
		</Box>
	)
}

export default GNAFAssemble
