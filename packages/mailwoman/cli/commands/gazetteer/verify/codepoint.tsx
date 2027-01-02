// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer verify-codepoint` — `promotion-eval.ts` for the Code-Point Open GB database.
 *
 *   Compares it against the incumbent GeoNames `GB_full` rows on row membership,
 *   coordinate agreement, Northern Ireland coverage and ten hand-checked landmark probes.
 *
 *   Reports results without deciding them.
 *   Both databases are opened read-only.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { prettyJSON } from "@mailwoman/sdk/values/json"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	useStageProgress,
	useCommandTask,
} from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "verify-codepoint",
	description: "Compare a Code-Point Open database against its incumbent.",
	options: {
		codepoint: {
			type: "string",
			description: "Candidate database. Default <data-root>/db/wof/postalcode-gb-codepoint-<YYYY-MM-DD>.db",
		},
		incumbent: {
			type: "string",
			description:
				"Incumbent database. Default <data-root>/db/wof/frozen-backup-2026-08-04/postalcode-geonames-tail.db",
		},
		json: { type: "boolean", description: "Emit the raw report as JSON instead of the rendered table" },
	},
} as const satisfies CommandSpec

const GazetteerVerifyPostcodeCodePoint: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()

	const state = useCommandTask(async () => {
		const {
			time: { isoDate },
			paths: { wofDatabasePath },
			comparison: { runCodePointCheck, formatCodePointCheckReport },
		} = await allKeyed({
			time: import("@mailwoman/sdk/values/time"),
			paths: import("@mailwoman/resolver-wof-sqlite/paths"),
			comparison: import("@mailwoman/gazetteer/tools/pipeline/gb/codepoint/comparison"),
		})

		const stamp = isoDate()

		const report = runCodePointCheck({
			codepointPath: options.codepoint ?? wofDatabasePath(`postalcode-gb-codepoint-${stamp}.db`),
			incumbentPath: options.incumbent ?? wofDatabasePath("frozen-backup-2026-08-04", "postalcode-geonames-tail.db"),
			onPhase: progress.report,
		})

		return options.json ? [prettyJSON(report)] : formatCodePointCheckReport(report)
	})

	if (state.status !== "done") return <CommandTaskResult state={state} progress={progress} />

	if (state.status === "done") {
		return <CommandSummaryLines lines={state.result} />
	}

	return null
}

export default GazetteerVerifyPostcodeCodePoint
