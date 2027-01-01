// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `mailwoman gazetteer build postcode indiapost` — builds the India Post PIN code database
 * (`postalcode-in-indiapost-<YYYY-MM-DD>.db`) from Department of Posts data published
 * under Government Open Data License – India (`LicenseRef-GODL-India`).
 */

import { formatFileSize } from "@mailwoman/platform-node/fs/readers/stat"

import {
	type CommandComponent,
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	useCommandTask,
	useStageProgress,
} from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "postcode-indiapost",
	description: "Build the India Post PIN code database under LicenseRef-GODL-India.",
	options: {
		csv: {
			type: "string",
			description: "Local path to the India Post All India Pincode Directory CSV (data.gov.in resource 5c2f62fe-…)",
		},
		geojson: {
			type: "string",
			description: "Optional local path to the India Post All India Pincode Boundary GeoJSON",
		},
		admin: {
			type: "string",
			description: "Optional WOF admin DB for validating India Post office coordinates against state/district extents",
		},
		out: {
			type: "string",
			description: "Output path. Default <data-root>/db/wof/postalcode-in-indiapost-<YYYY-MM-DD>.db",
		},
		"layer-version": {
			type: "string",
			description: "Source release vintage string (default: today's YYYY-MM-DD)",
		},
	},
} as const satisfies CommandSpec

const GazetteerBuildPostcodeIndiaPost: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()

	const state = useCommandTask(async () => {
		if (!options.csv) {
			throw new Error("--csv <path-to-india-post-pincode-directory.csv> is required")
		}

		const { buildIndiaPostPINDatabase } = await import("@mailwoman/gazetteer/tools/pipeline/in/indiapost/database")

		const result = await buildIndiaPostPINDatabase({
			csvPath: options.csv,
			...(options.geojson ? { boundaryGeoJSONPath: options.geojson } : {}),
			...(options.admin ? { adminDBPath: options.admin } : {}),
			...(options.out ? { out: options.out } : {}),
			...(options.layerVersion ? { version: options.layerVersion } : {}),
			onPhase: progress.report,
		})

		const { stats } = result

		return [
			`postcode indiapost: ${result.out} (${await formatFileSize(result.out)})`,
			`${result.inserted.toLocaleString()} distinct Indian PINs (${stats.polygonBboxesApplied.toLocaleString()} polygon bboxes applied)`,
			`read ${stats.read.toLocaleString()} offices · ${stats.validCoordinates.toLocaleString()} located · dropped ${stats.skippedNoCoordinate.toLocaleString()} no-coord · ${stats.skippedOutOfBounds.toLocaleString()} out-of-bounds · ${stats.skippedOutsideState.toLocaleString()} outside-state · ${stats.skippedOutsideDistrict.toLocaleString()} outside-district · ${stats.skippedInvalidPIN.toLocaleString()} invalid PIN`,
			`fts ${result.ftsRows.toLocaleString()} · bbox ${result.bboxRows.toLocaleString()} · ancestors ${result.ancestorRows.toLocaleString()}`,
			"license: LicenseRef-GODL-India (attribution + non-endorsement, no share-alike)",
			"sealed 0444",
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} progress={progress} />

	return <CommandSummaryLines lines={state.result} />
}

export default GazetteerBuildPostcodeIndiaPost
