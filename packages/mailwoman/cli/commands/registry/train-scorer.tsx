// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman registry train-scorer <variant>`: train and emit a committed learned-scorer model.
 *
 *   `gbt` is the production dedup GBT.
 *   `cross-gbt` is the NPI-anchored cross-source link scorer.
 *
 *   `org-cross-gbt` is the CCN-anchored org-level cross-source scorer.
 *   The command needs local record-matcher source files, weights and WOF/database
 *   data, so an operator runs it.
 */

import { Text } from "ink"

import {
	type CommandSpec,
	CommandTaskResult,
	type CommandComponent,
	type OptionsOf,
	reportToStderr,
	useCommandTask,
} from "#cli-kit"

const variants = ["gbt", "cross-gbt", "org-cross-gbt"] as const

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "train-scorer",
	description: "Train a learned registry scorer.",
	positionals: [{ name: "variant", required: true, choices: variants, description: "Model variant" }],
	options: {
		sources: { type: "string", description: "Record-matcher sources" },
		state: { type: "string", description: "State filter" },
		npis: { type: "number", description: "NPIs sampled" },
		cap: { type: "number", description: "Facility cap" },
		cost: { type: "number", description: "Negative-class weight" },
		"precision-bar": { type: "number", description: "Held-out precision bar" },
		out: { type: "string", description: "Output module" },
		locale: { type: "string", default: "en-US", description: "Weights locale" },
		date: { type: "string", description: "Date of model fitting" },
		"candidate-db": { type: "string", description: "Candidate gazetteer database" },
		"data-root": { type: "string", description: "Per-state database root" },
	},
} as const satisfies CommandSpec

type Options = OptionsOf<typeof spec>

type Variant = (typeof variants)[number]

async function runVariant(variant: Variant, options: Options): Promise<{ out: string; pairs: number }> {
	const [{ trainCrossSourceGBT }, { trainDedupGBT }, { trainOrgCrossSourceGBT }] = await Promise.all([
		import("@mailwoman/entity-resolution/tools/train/cross-gbt"),
		import("@mailwoman/entity-resolution/tools/train/gbt"),
		import("@mailwoman/entity-resolution/tools/train/org-cross-gbt"),
	])

	const { evalGeocoderFactory } = await import("#commands/registry/run")

	const createGeocoder = evalGeocoderFactory({
		candidateDB: options.candidateDB,
		dataRoot: options.dataRoot,
		locale: options.locale,
	})

	const base = { createGeocoder, sources: options.sources, out: options.out, locale: options.locale }

	switch (variant) {
		case "gbt":
			return trainDedupGBT(
				{ ...base, state: options.state, npis: options.npis, cost: options.cost, date: options.date },
				reportToStderr
			)
		case "cross-gbt":
			return trainCrossSourceGBT(
				{
					...base,
					state: options.state,
					npis: options.npis,
					precisionBar: options.precisionBar,
					date: options.date,
				},
				reportToStderr
			)
		case "org-cross-gbt":
			return trainOrgCrossSourceGBT(
				{ ...base, cap: options.cap, precisionBar: options.precisionBar, date: options.date },
				reportToStderr
			)
	}
}

const RegistryTrainScorer: CommandComponent<typeof spec, [Variant]> = ({ options, args }) => {
	const state = useCommandTask(() => runVariant(args[0], options))

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		return (
			<Text color="green">
				train-scorer {args[0]}: {state.result.pairs} pairs → {state.result.out}
			</Text>
		)
	}

	return null
}

export default RegistryTrainScorer
