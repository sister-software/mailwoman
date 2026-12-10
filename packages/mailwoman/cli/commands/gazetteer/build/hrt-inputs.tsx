// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds `borders.json`, `places.csv`, and `wof-wikidata.csv` for `packages/hrt`.
 *
 *   Inputs come from Mailwoman's Who's On First clones, admin SQLite database,
 *   importance database, and `data/gazetteer/capitals-v1.json`.
 */

import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { PathBuilder } from "path-ts"

import {
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	type CommandSpec,
	useCommandTask,
	useStageProgress,
} from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "hrt-inputs",
	description: "Build borders.json and places.csv for hrt from Who's On First.",
	options: {
		out: {
			type: "string",
			description: "Output directory for borders.json and places.csv. Default <data-root>/db/wof/hrt",
		},
		borders: {
			type: "boolean",
			default: true,
			description: "Write borders.json from Who's On First country polygons.",
		},
		places: {
			type: "boolean",
			default: true,
			description: "Write places.csv from Who's On First importance and capitals.",
		},
		concordance: {
			type: "boolean",
			default: true,
			description: "Write wof-wikidata.csv mapping Wikidata QIDs to unambiguous Who's On First IDs.",
		},
		repos: { type: "string", description: "Directory of whosonfirst-data-admin-* clones. Default cache root clones" },
		admin: {
			type: "string",
			description: "Admin SQLite database. Default <data-root>/db/wof/admin-global-priority.db",
		},
		importance: {
			type: "string",
			description: "Importance SQLite database. Default auto-resolved for the admin database",
		},
		capitals: { type: "string", description: "Capitals JSON reference. Default data/gazetteer/capitals-v1.json" },
		countries: {
			type: "string",
			description: "Comma-separated lower-case country codes for borders.json. Default every country",
		},
		tolerance: { type: "string", description: "Simplification tolerance in degrees for borders.json. Default 0.002" },
	},
} as const satisfies CommandSpec

const GazetteerBuildHRTInputs: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()

	const state = useCommandTask(async () => {
		const outDir = PathBuilder.from(options.out ?? wofDatabasePath("hrt"))
		const lines: string[] = []

		if (options.borders !== false) {
			const { buildHRTBorders } = await import("@mailwoman/gazetteer/tools/pipeline/hrt/borders")

			const result = await buildHRTBorders({
				out: outDir("borders.json"),
				...(options.repos ? { reposDir: options.repos } : {}),
				...(options.countries ? { countries: options.countries.split(",") } : {}),
				...(options.tolerance ? { tolerance: Number(options.tolerance) } : {}),
				onProgress: progress.stage("borders"),
			})

			lines.push(
				`borders: ${result.features} ISO polygons (${result.geometryBytes.toLocaleString()} geometry bytes, ${result.missingISOCodes.length} missing ISO codes) → ${result.out}`
			)
		}

		if (options.places !== false) {
			const { buildHRTPlaces } = await import("@mailwoman/gazetteer/tools/pipeline/hrt/places")

			const result = await buildHRTPlaces({
				out: outDir("places.csv"),
				...(options.admin ? { adminDB: options.admin } : {}),
				...(options.importance ? { importanceDB: options.importance } : {}),
				...(options.capitals ? { capitalsPath: options.capitals } : {}),
				onProgress: progress.stage("places"),
			})

			lines.push(
				`places: ${result.total.toLocaleString()} rows (${result.countries} countries, ${result.regions} regions, ${result.localities.toLocaleString()} localities) → ${result.out}`
			)

			if (options.concordance !== false) {
				const { buildHRTWOFConcordance } = await import("@mailwoman/gazetteer/tools/pipeline/hrt/wof-concordance")

				const concordance = await buildHRTWOFConcordance({
					out: outDir("wof-wikidata.csv"),
					...(options.admin ? { adminDB: options.admin } : {}),
					onProgress: progress.stage("concordance"),
				})

				lines.push(
					`wof-wikidata: ${concordance.total.toLocaleString()} unambiguous rows (${concordance.droppedAmbiguous.toLocaleString()} ambiguous omitted) → ${concordance.out}`
				)
			}
		}

		return lines
	})

	if (state.status !== "done") return <CommandTaskResult state={state} progress={progress} />

	return <CommandSummaryLines lines={state.result} />
}

export default GazetteerBuildHRTInputs
