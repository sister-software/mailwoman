// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI runner for assigning Who's On First places (`wof_ids`, `wof_basis`)
 * and external concordances (`concorded_wof_id`, `concordance_basis`) to every
 * `hrt extract` Parquet staging partition in one memory-capped DuckDB pass.
 *
 * Usage:
 *   node packages/mailwoman/tools/dev-tools/osm/assign-wof-staging.run.ts \
 *     --staging <staging-dir> --out <enriched-dir> \
 *     [--candidate <candidate.db>] [--boundaries <wof-polygons.db>] [--allow-bbox-only] \
 *     [--admin <admin-global-priority.db>] [--countries lu,fr] \
 *     [--memory-gb 4] [--threads 4] \
 *     [--previous-manifest <prev/wof-assignment-manifest.json>] \
 *     [--max-boundary-drop 1.0] [--min-regression-rows 100]
 */

import {
	assignWOFToStaging,
	resolveDefaultBoundariesPath,
	STAGING_KINDS,
} from "@mailwoman/gazetteer/tools/pipeline/staging/assign-wof"
import { BoundaryRegressionError } from "@mailwoman/gazetteer/tools/pipeline/staging/manifest"
import type { StagingKind } from "@mailwoman/osm/tools/staging/types"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { extractDelimited, parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"

const GIB = 1024 ** 3

const { values } = parseArguments({
	options: {
		staging: { type: "string" },
		out: { type: "string" },
		candidate: { type: "string" },
		boundaries: { type: "string" },
		"allow-bbox-only": { type: "boolean" },
		admin: { type: "string" },
		countries: { type: "string" },
		kinds: { type: "string" },
		"memory-gb": { type: "string" },
		"temp-dir": { type: "string" },
		threads: { type: "string" },
		"previous-manifest": { type: "string" },
		"max-boundary-drop": { type: "string" },
		"min-regression-rows": { type: "string" },
		help: { type: "boolean", short: "h" },
	},
})

if (values.help || !values.staging || !values.out) {
	console.error(
		"usage: node assign-wof-staging.run.ts --staging <dir> --out <dir> " +
			"[--candidate <path>] [--boundaries <path>] [--allow-bbox-only] [--admin <path>] " +
			"[--countries <cc,cc>] [--kinds <k,k>] [--memory-gb <n>] [--temp-dir <dir>] [--threads <n>] " +
			"[--previous-manifest <path>] [--max-boundary-drop <pp>] [--min-regression-rows <n>]"
	)

	process.exit(values.help ? 0 : 2)
}

const candidatePath = values.candidate ?? wofDatabasePath("candidate.db").toString()

const boundariesPath = await resolveDefaultBoundariesPath(wofDatabasePath(), {
	explicitPath: values.boundaries,
	allowBboxOnly: values["allow-bbox-only"] === true,
})

const defaultAdmin = wofDatabasePath("admin-global-priority.db").toString()
const adminPath = values.admin ?? ((await pathExists(defaultAdmin)) ? defaultAdmin : undefined)

const memoryLimitBytes = values["memory-gb"] ? Math.floor(Number(values["memory-gb"]) * GIB) : undefined
const temporaryDirectory = values["temp-dir"]
const threads = values.threads ? Number.parseInt(values.threads, 10) : undefined
const maxBoundaryDropPP = values["max-boundary-drop"] ? Number(values["max-boundary-drop"]) : undefined
const minRegressionRows = values["min-regression-rows"] ? Number.parseInt(values["min-regression-rows"], 10) : undefined

const countries = values.countries ? extractDelimited(values.countries) : undefined
const validKinds = new Set<string>(STAGING_KINDS)

const kinds = values.kinds
	? extractDelimited(values.kinds).map((kind) => {
			const normalized = kind.toLowerCase()

			if (!validKinds.has(normalized)) {
				throw new Error(`unknown staging kind "${kind}"; expected one of ${STAGING_KINDS.join(", ")}`)
			}

			return normalized as StagingKind
		})
	: undefined

const started = performance.now()

try {
	const manifest = await assignWOFToStaging({
		stagingDir: values.staging,
		outDir: values.out,
		candidatePath,
		boundariesPath,
		adminPath,
		countries,
		kinds,
		duckdb: { memoryLimitBytes, threads, temporaryDirectory },
		previousManifestPath: values["previous-manifest"],
		maxBoundaryDropPP,
		minRegressionRows,
		onCountryProgress: ({ country, index, total, summary }) => {
			const elapsed = ((performance.now() - started) / 1000).toFixed(1)

			console.error(
				`[assign-wof ${index}/${total} ${elapsed}s] country=${country} rows=${summary.rows} ` +
					`boundary=${(summary.boundaryShare * 100).toFixed(1)}% places=${summary.placesLoaded}`
			)
		},
	})

	const elapsedSec = ((performance.now() - started) / 1000).toFixed(2)
	const pct = (share: number) => `${(share * 100).toFixed(2)}%`

	console.log(
		`Assigned ${manifest.totals.rows} rows across ${Object.keys(manifest.byCountry).length} countries in ${elapsedSec}s ` +
			`(boundary ${pct(manifest.totals.boundaryShare)}, bbox ${pct(manifest.totals.bboxShare)}, none ${pct(manifest.totals.noneShare)})`
	)

	for (const [kind, stats] of Object.entries(manifest.byKind)) {
		if (stats.rows === 0) continue

		console.log(
			`  kind=${kind}: ${stats.rows} rows (boundary ${stats.boundary} [${pct(stats.boundaryShare)}], ` +
				`bbox ${stats.bbox} [${pct(stats.bboxShare)}], none ${stats.none} [${pct(stats.noneShare)}])`
		)
	}

	for (const [country, stats] of Object.entries(manifest.byCountry)) {
		console.log(
			`  country=${country}: ${stats.rows} rows, ${stats.placesLoaded} WOF places (${stats.placesWithBoundary} with polygons) ` +
				`— boundary ${pct(stats.boundaryShare)}, bbox ${pct(stats.bboxShare)}, none ${pct(stats.noneShare)}; ` +
				`place concordance ${stats.concordance.matchedTotal}/${stats.concordance.placeRows} (${pct(stats.concordance.matchedShare)})`
		)
	}
} catch (error) {
	if (error instanceof BoundaryRegressionError) {
		console.error(error.message)

		process.exit(1)
	}

	throw error
}
