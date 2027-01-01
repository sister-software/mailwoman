// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer build postcode-codepoint` — the GB unit-postcode database
 *   from Ordnance Survey Code-Point Open (OGL v3).
 *
 *   Acquires the archive from the open OS Downloads API, verifies it against OS's published md5.
 *   It converts OSGB36 eastings/northings to WGS84 and writes a sealed database to a new dated path.
 *
 *   Promotion into `DEFAULT_POSTCODE_DATABASES` is a separate, deliberate step.
 *
 *   Coverage is England, Scotland and Wales.
 *   Northern Ireland is outside this product.
 *
 *   The database records that scope in its own `meta`; see the pipeline module for the licensing reason.
 *
 *   The pipeline module is lazy-imported so `--help` never faults without the
 *   optional `@mailwoman/resolver-wof-sqlite` peer.
 */

import { formatFileSize } from "@mailwoman/platform-node/fs/readers/stat"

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
	name: "postcode-codepoint",
	description: "Build the GB Code-Point Open unit-postcode database.",
	options: {
		"source-dir": { type: "string", description: "Acquisition dir for codepo_gb.zip and extracted CSVs" },
		out: {
			type: "string",
			description: "Output path. Default <data-root>/db/wof/postalcode-gb-codepoint-<YYYY-MM-DD>.db",
		},
		offline: { type: "boolean", description: "Skip the download and use --source-dir contents" },
	},
} as const satisfies CommandSpec

const GazetteerBuildPostcodeCodePoint: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()

	const state = useCommandTask(async () => {
		const { buildPostcodeCodePoint } = await import("@mailwoman/gazetteer/tools/pipeline/gb/codepoint/database")

		const result = await buildPostcodeCodePoint({
			sourceDir: options.sourceDir,
			out: options.out,
			offline: options.offline,
			onPhase: progress.report,
		})

		const { stats, metadata } = result

		return [
			`postcode codepoint: ${result.out} (${await formatFileSize(result.out)})`,
			`${result.inserted.toLocaleString()} unit postcodes — OS release ${result.osVersion} (dataset ${metadata.datasetVersion}, © ${metadata.copyrightDate})`,
			`read ${stats.read.toLocaleString()} · dropped ${stats.skippedNoCoordinate.toLocaleString()} no-coordinate (PQI 90) · ${stats.skippedMalformed.toLocaleString()} malformed`,
			`manifest claims ${metadata.totalRows.toLocaleString()} rows across ${Object.keys(metadata.rowsByArea).length} areas — ${
				!result.manifestMismatches.length
					? "every area reconciles"
					: `MISMATCHES: ${result.manifestMismatches.join(" · ")}`
			}`,
			`fts ${result.ftsRows.toLocaleString()} · bbox ${result.bboxRows.toLocaleString()} · ancestors ${result.ancestorRows.toLocaleString()}`,
			`archive md5 ${result.archiveMD5 || "(offline — not re-verified)"}`,
			"coverage: England/Scotland/Wales only — ZERO Northern Ireland (BT) postcodes, by product definition",
			"license + full OGL v3 attribution block in the `meta` table",
			"sealed 0444",
			"next: check vs the incumbent GeoNames GB rows, THEN swap DEFAULT_POSTCODE_DATABASES deliberately",
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} progress={progress} />

	return <CommandSummaryLines lines={state.result} />
}

export default GazetteerBuildPostcodeCodePoint
