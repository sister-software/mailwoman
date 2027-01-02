// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer build admin`: the turnkey admin-gazetteer build: WOF ingest,
 *   then Overture divisions (real `division_area` extents + country nodes),
 *   GeoNames places and aliases, freeze, enrich (region abbrevs + place_abbr), FTS,
 *   the structural verify check (node census, reverse EU panel), and seal 0444.
 *
 *   Builds to a staging path. swapping over the live DB is a separate, deliberate step (releasing.md).
 *   The coverage recipe lives in `gazetteer-pipeline/defaults.ts`.
 */

import { formatFileSize } from "@mailwoman/platform-node/fs/readers/stat"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { formatPhaseTimings } from "@mailwoman/sdk/values/time"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	useStageProgress,
	splitCountryCodes,
	useCommandTask,
} from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "admin",
	description: "Build and verify the global admin gazetteer.",
	options: {
		data: { type: "string", description: "WOF repos root. Default <cache-root>/sources/wof-repos" },
		out: { type: "string", description: "Output path. Default <data-root>/db/wof/admin-global-priority.REBUILD.db" },
		overture: {
			type: "boolean",
			default: true,
			description: "Ingest Overture Divisions (ODbL-1.0). Pass --no-overture for a share-alike-free admin gazetteer",
		},
		"overture-countries": {
			type: "string",
			description: "CSV override of the Overture country set, or `none` to skip Overture Divisions",
		},
		"geonames-countries": { type: "string", description: "CSV override of the GeoNames country set" },
		"overture-release": { type: "string", description: "Pinned Overture release" },
		"skip-verify": { type: "boolean", default: false, description: "Skip the verify check (development only)" },
	},
} as const satisfies CommandSpec

const csv = (raw: string | null | undefined): string[] | null => (raw ? splitCountryCodes(raw) : null)

/**
 * Resolves the Overture country list from `--overture` / `--no-overture` and `--overture-countries`.
 *
 * Returns `[]` when Overture Divisions are disabled, `null` for the default recipe set,
 * or the explicit ISO country list.
 */
function resolveOvertureCountries(overture: boolean, rawCountries: string | null | undefined): string[] | null {
	const trimmed = rawCountries?.trim()

	if (!overture && trimmed) {
		throw new CommandError("Pass either --no-overture or --overture-countries, not both")
	}

	if (!overture || trimmed?.toLowerCase() === "none") return []

	return csv(trimmed)
}

const GazetteerBuildAdmin: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()

	const state = useCommandTask(async () => {
		const { buildAdmin } = await import("@mailwoman/gazetteer/tools/pipeline")
		const overtureCountries = resolveOvertureCountries(options.overture, options.overtureCountries)

		const result = await buildAdmin({
			dataDir: options.data,
			out: options.out,
			overtureCountries,
			geonamesCountries: csv(options.geonamesCountries),
			overtureRelease: options.overtureRelease,
			skipVerify: options.skipVerify,
			onPhase: progress.report,
		})

		return [
			`admin gazetteer: ${result.out} (${await formatFileSize(result.out)}, ${result.elapsedSeconds}s)`,
			`${result.placesIngested.toLocaleString()} WOF + ${result.overtureIngested.toLocaleString()} overture + ${result.geonamesIngested.toLocaleString()} geonames`,
			result.verify ? `verify: PASS (${result.verify.checks.length} checks)` : "verify: SKIPPED (--skip-verify)",
			`phases: ${formatPhaseTimings(result.phaseSeconds)}`,
			"sealed 0444",
			"next: swap per RELEASING.md, then `mailwoman gazetteer build candidate`",
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} progress={progress} />

	return <CommandSummaryLines lines={state.result} />
}

export default GazetteerBuildAdmin
