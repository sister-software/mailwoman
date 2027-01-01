// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer build poi-coverage` — build a POI layer whose `layer_coverage`
 *   rows include an exclusion-grade basis: one class in one specified administrative
 *   region, completeness measured rather than asserted.
 *
 *   This is the one path to `basis: surveyed`.
 *   It requires a second, independent inventory of the same class in the same region —
 *   the class is extracted from a Geofabrik `.osm.pbf`, read out of an already-sealed
 *   reference layer and matched under a pre-registered protocol grid.
 *
 *   The command is parameterized so the claim can be re-run and audited.
 *   Additional runs cannot change coverage: an estimate from two sources bounds
 *   sampling error only and cannot see the dependence between them.
 *
 *   Dependence can turn a data gap into confident negative evidence.
 *
 *   Tier is `build-local`, always: the subject inventory is OSM, so the built artifact
 *   is a Derived Database under ODbL and we ship the builder rather than the bytes.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { buildSHA as resolveBuildSHA } from "@mailwoman/gazetteer/tools/pipeline/manifest/stamp-manifest"
import { stripCombiningMarks } from "@mailwoman/normalize"
import type { POISourceRow } from "@mailwoman/osm/sdk/extract/poi"
import { formatFileSize } from "@mailwoman/platform-node/fs/readers/stat"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { H3_MAX_RESOLUTION } from "@mailwoman/spatial"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	useCommandTask,
	useStageProgress,
} from "#cli-kit"

/**
 * Res 6 matches what the rest of the POI pipeline writes, so a reader already keyed to
 * poi.db's coverage cells finds these ones without knowing which build produced them.
 */
const DEFAULT_COVERAGE_RESOLUTION = "6"

/**
 * Listed in the taxonomy with an `osmTag` of `amenity=pharmacy`, so both inventories
 * select from the same declaration rather than two hand-written predicates.
 */
const DEFAULT_CATEGORY = "pharmacy"

/**
 * `admin_level` of a French région or a German Land.
 */
const DEFAULT_ADMIN_LEVEL = "4"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "poi-coverage",
	description: "Build a POI layer with measured, exclusion-grade coverage cells",
	options: {
		pbf: { type: "string", description: "OSM PBF extract covering the region" },
		region: { type: "string", description: "Administrative boundary name, matched exactly" },
		"admin-level": { type: "string", default: DEFAULT_ADMIN_LEVEL, description: "Boundary admin_level" },
		category: { type: "string", default: DEFAULT_CATEGORY, description: "POI taxonomy category id" },
		country: { type: "string", description: "ISO country code stamped onto OSM rows" },
		release: { type: "string", description: "OSM extract vintage, e.g. 260627" },
		reference: { type: "string", description: "Sealed reference layer. Default $MAILWOMAN_DATA_ROOT/db/poi/poi.db" },
		resolution: { type: "string", default: DEFAULT_COVERAGE_RESOLUTION, description: "Coverage H3 resolution" },
		out: { type: "string", description: "Output layer database" },
	},
} as const satisfies CommandSpec

function slugify(value: string): string {
	return stripCombiningMarks(value)
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-|-$/g, "")
}

const GazetteerBuildPOICoverage: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()

	const state = useCommandTask(async () => {
		const { pbf, region, country: rawCountry, release } = options

		if (!pbf || !region || !rawCountry || !release) {
			throw new Error(
				"gazetteer build poi-coverage requires --pbf <extract.osm.pbf> --region <name> --country <cc> " +
					"--release <vintage>"
			)
		}

		const {
			publication: { LayerTier },
			paths: { poiDatabasePath },
			lookup: { getPOICategory },
			poi: { buildPOIDatabase },
			exclusionCoverage: { buildExclusionCoverage },
			spatial: { geometryBBox },
			referenceInventory: { readReferenceInventory },
		} = await allKeyed({
			publication: import("@mailwoman/license/publication"),
			paths: import("@mailwoman/resolver-wof-sqlite/paths"),
			lookup: import("@mailwoman/poi-taxonomy/lookup"),
			poi: import("@mailwoman/gazetteer/tools/pipeline/poi/build/poi"),
			exclusionCoverage: import("@mailwoman/gazetteer/tools/pipeline/poi/exclusion-coverage"),
			spatial: import("@mailwoman/spatial"),
			referenceInventory: import("@mailwoman/gazetteer/tools/pipeline/poi/reference-inventory"),
		})

		const category = getPOICategory(options.category)

		if (!category?.osmTag) {
			throw new Error(
				`gazetteer build poi-coverage: taxonomy category ${stringifyJSON(options.category)} ` +
					`${category ? "carries no osmTag, so it cannot be extracted from OSM" : "does not exist"}`
			)
		}

		const country = rawCountry.trim().toUpperCase()
		const resolution = Number.parseInt(options.resolution, 10)

		if (!Number.isInteger(resolution) || resolution < 0 || resolution > H3_MAX_RESOLUTION) {
			throw new Error(`--resolution must be an H3 resolution in [0, 15], got ${stringifyJSON(options.resolution)}`)
		}

		const referencePath = options.reference ?? poiDatabasePath("poi.db")
		const out = options.out ?? poiDatabasePath(`poi-coverage-${options.category}-${slugify(region)}.db`)
		const buildSHA = resolveBuildSHA(repoRootPath())

		// Dynamic import is required: @mailwoman/osm is an optional peer, so a top-level
		// import breaks the published CLI on an install without it.
		const [{ extractOSMBoundary }, { extractOSMPOIs, tagRuleFromOSMTag }] = await Promise.all([
			import("@mailwoman/osm/sdk/extract/boundary"),
			import("@mailwoman/osm/sdk/extract/poi"),
		])

		console.error(`▸ boundary: ${region} (admin_level=${options.adminLevel}) from ${pbf}`)

		const boundary = await extractOSMBoundary(pbf, { name: region, adminLevel: options.adminLevel })

		console.error(`  relation ${boundary.osmID}`)
		console.error(`▸ subject: OSM ${category.osmTag} from ${pbf}`)

		const rows: POISourceRow[] = []

		for await (const row of extractOSMPOIs(pbf, [tagRuleFromOSMTag(options.category, category.osmTag)])) {
			// A bare OSM feature has no country property.
			rows.push({ ...row, country })
		}

		console.error(`  ${rows.length.toLocaleString()} features`)
		console.error(`▸ reference: ${options.category} from ${referencePath}`)

		const reference = await readReferenceInventory({
			databasePath: referencePath,
			category: options.category,
			bbox: geometryBBox(boundary.geometry),
		})

		console.error(`  ${reference.rows.length.toLocaleString()} rows`)
		console.error("▸ measure: capture-recapture across the protocol grid")

		const coverage = buildExclusionCoverage({
			geometry: boundary.geometry,
			resolution,
			subject: rows,
			reference: reference.rows,
		})

		for (const p of coverage.completeness.perProtocol) {
			console.error(
				`  [${p.protocol}] m=${p.matched} population=${p.estimate.population.toFixed(1)} ` +
					`completeness=${p.completeness.toFixed(4)} lower=${p.completenessLowerBound.toFixed(4)}`
			)
		}

		console.error(`▸ build: ${out}`)

		const result = await buildPOIDatabase({
			rows,
			out,
			release,
			buildSHA,
			source: "osm",
			tier: LayerTier.BuildLocal,
			coverageCellsOverride: coverage.cells,
			createdAt: new Date().toISOString(),
			onProgress: progress.report,
		})

		const { completeness } = coverage

		return [
			`poi coverage layer (${options.category}/${region}): ${out} (${await formatFileSize(out)})`,
			`${result.rows.toLocaleString()} rows · ${result.coverageCells.toLocaleString()} surveyed cells ` +
				`· ${coverage.emptyCells.toLocaleString()} of them observed-empty`,
			`inventories: reference ${completeness.firstCount.toLocaleString()} · subject ${completeness.secondCount.toLocaleString()}` +
				` (outside region: ${coverage.referenceOutsideRegion.toLocaleString()} / ${coverage.subjectOutsideRegion.toLocaleString()})`,
			...completeness.perProtocol.map(
				(p) =>
					`  ${p.protocol}: m=${p.matched} N=${p.estimate.population.toFixed(1)} ` +
					`[${p.estimate.lower.toFixed(1)}, ${p.estimate.upper.toFixed(1)}] ` +
					`completeness=${p.completeness.toFixed(4)} lower=${p.completenessLowerBound.toFixed(4)}`
			),
			`recorded completeness ${completeness.recorded.toFixed(4)} (weakest bound, from "${completeness.recordedFrom}")` +
				` · basis=surveyed`,
			`manifest: name=poi tier=build-local source=osm sourceVintage=${release} buildSHA=${buildSHA}`,
			`boundary: OSM relation ${boundary.osmID} (${region}, admin_level=${options.adminLevel})`,
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} progress={progress} />

	return <CommandSummaryLines lines={state.result} />
}

export default GazetteerBuildPOICoverage
