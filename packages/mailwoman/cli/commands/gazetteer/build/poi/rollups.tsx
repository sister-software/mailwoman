// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer build poi rollups` builds the sealed `poi-rollups.db` sidecar
 *   beside `poi.db` for fast multi-city and multi-country epistemic POI aggregations.
 */

import {
	type CommandComponent,
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	useCommandTask,
} from "#cli-kit"

/**
 * Hex prefix length printed for input md5 digests in the CLI summary.
 */
const DIGEST_PREVIEW_LENGTH = 12

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "rollups",
	description: "Build the sealed poi-rollups.db spatial aggregation sidecar from poi.db.",
	options: {
		db: { type: "string", description: "Built poi.db to read. Default <data-root>/db/poi/poi.db" },
		"admin-db": {
			type: "string",
			description: "Admin gazetteer DB to read. Default <data-root>/db/wof/admin-global-priority.db",
		},
		"polygons-db": {
			type: "string",
			description: "WOF polygon sidecar DB. Default auto-detected wof-polygons*.db under <data-root>/db/wof/",
		},
		out: { type: "string", description: "Output path. Default <data-root>/db/poi/poi-rollups.db" },
	},
} as const satisfies CommandSpec

const GazetteerBuildPOIRollups: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const { buildPOIRollupsDatabase } = await import("@mailwoman/gazetteer/tools/pipeline/poi/build/rollups")

		const result = await buildPOIRollupsDatabase({
			...(options.db ? { poiDBPath: options.db } : {}),
			...(options.adminDB ? { adminDBPath: options.adminDB } : {}),
			...(options.polygonsDB ? { polygonsDBPath: options.polygonsDB } : {}),
			...(options.out ? { out: options.out } : {}),
			onProgress: (stage, detail) => {
				console.error(`▸ [${stage}] ${detail}`)
			},
		})

		return [
			`poi-rollups.db: ${result.out}`,
			`scanned: ${result.poiRowsScanned.toLocaleString("en-US")} POIs across ${result.distinctH3R9Cells.toLocaleString("en-US")} res-9 cells (${result.distinctH3R6Cells.toLocaleString("en-US")} res-6 cells)`,
			`rollups: ${result.countryRollupRows.toLocaleString("en-US")} country rows (${result.countryCount} countries), ${result.placeRollupRows.toLocaleString("en-US")} place rows (${result.placeCount.toLocaleString("en-US")} places)`,
			`containment: ${result.polygonAssignedPOIs.toLocaleString("en-US")} polygon assignments, ${result.bboxFallbackPOIs.toLocaleString("en-US")} bbox fallbacks`,
			`digests: poi=${result.poiMD5.slice(0, DIGEST_PREVIEW_LENGTH)} admin=${result.adminMD5.slice(0, DIGEST_PREVIEW_LENGTH)} polygons=${result.polygonsMD5?.slice(0, DIGEST_PREVIEW_LENGTH) ?? "none"}`,
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	return <CommandSummaryLines lines={state.result} />
}

export default GazetteerBuildPOIRollups
