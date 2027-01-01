// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OpenStreetMap place landmark consumer (`places-osm.db`) over enriched `kind=place`
 * and `kind=poi` Parquet staging partitions, replacing the 89 GB Photon OpenSearch scroll.
 *
 * Writes `landmark_name`, `landmark_country`, `osm_place_concordance`
 * (`concorded_wof_id`, `concordance_basis`, `wikidata`, `wof_ids`), outcome tables
 * when definitions are present, `layer_manifest` (`ODbL-1.0`, `tier = build-local`),
 * and measured res-6 `layer_coverage`.
 */

import {
	createLayerCoverageTable,
	createLayerManifestTable,
	sourcePresentCoverageCells,
	writeLayerCoverage,
	writeLayerManifest,
	type layerschemadatabase,
} from "@mailwoman/core/layers"
import type { DuckDBLimits } from "@mailwoman/duckdb"
import { osmDerivedLayerManifest } from "@mailwoman/osm/tools/layer-manifest"
import {
	combineStagingTransformations,
	extractProvenanceFromStagingManifest,
	readStagingManifest,
	stagingReleaseTag,
} from "@mailwoman/osm/tools/staging/manifest"
import {
	extractSecondaryOSMTags,
	matchesOSMPlaceClass,
	osmElementQID,
	stagingPlacePrimaryTag,
	stagingRowToLandmarkNameRows,
	type OSMPlaceConcordanceTable,
} from "@mailwoman/osm/tools/staging/places"
import {
	STAGING_COVERAGE_H3_RESOLUTION,
	STAGING_SPINE_H3_RESOLUTION,
	StagingKind,
} from "@mailwoman/osm/tools/staging/types"
import { wofReposPath } from "@mailwoman/platform-node/data-root"
import { readFileSize } from "@mailwoman/platform-node/fs/readers/stat"
import {
	createLandmarkTables,
	LANDMARK_NAME_COLUMNS,
	type LandmarkDatabase,
} from "@mailwoman/resolver-wof-sqlite/landmark"
import { writeOutcomeDefaults } from "@mailwoman/resolver-wof-sqlite/outcome/schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { shortCellToInt } from "@mailwoman/spatial"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import type { Kysely } from "kysely"
import type { PathBuilderLike } from "path-ts"

import { discoverStagingPartitions, streamStagingPlaces, streamStagingPOIs } from "#tools/pipeline/staging/parquet"
import {
	createOutcomeEvidenceTable,
	type OutcomeAssertion,
	type OutcomeEvidenceTable,
} from "#whosonfirst/outcomes/evidence"
import { readPinnedOutcomeSpec, requireOutcomesRepo } from "#whosonfirst/outcomes/read"
import type { CompiledOutcomeSpec, OutcomeSpecPin } from "#whosonfirst/outcomes/spec"

/**
 * Complete typed database schema for a staging-built `places-osm.db`.
 */
export interface StagingOSMPlacesDatabase extends LandmarkDatabase, layerschemadatabase {
	osm_place_concordance: OSMPlaceConcordanceTable
}

/**
 * Options for {@link buildOSMPlacesFromStaging}.
 */
export interface BuildOSMPlacesFromStagingOptions {
	stagingDir: PathBuilderLike
	out: PathBuilderLike
	countries?: readonly string[]
	sourceURL?: string
	release?: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	duckdb?: DuckDBLimits
	outcomes?: { spec: CompiledOutcomeSpec; pin: OutcomeSpecPin } | null
	signal?: AbortSignal
}

/**
 * Measured counts written by {@link buildOSMPlacesFromStaging}.
 */
export interface BuildOSMPlacesFromStagingResult {
	out: string
	landmarkEntities: number
	landmarkNameRows: number
	concordanceRows: number
	concordedWOFCount: number
	outcomeDefaultRows: number
	outcomeRows: number
	outcomeRevision: string | null
	coverageCells: number
	countries: Record<string, number>
	bytes: number
	wallClockMS: number
}

async function createOSMPlaceConcordanceTable(db: Kysely<StagingOSMPlacesDatabase>): Promise<void> {
	await db.schema
		.createTable("osm_place_concordance")
		.addColumn("qid", "text", (column) => column.primaryKey())
		.addColumn("element_type", "text", (column) => column.notNull())
		.addColumn("element_id", "integer", (column) => column.notNull())
		.addColumn("primary_tag", "text", (column) => column.notNull())
		.addColumn("name", "text")
		.addColumn("country", "text")
		.addColumn("wikidata", "text")
		.addColumn("concorded_wof_id", "integer")
		.addColumn("concordance_basis", "text")
		.addColumn("wof_ids_json", "text", (column) => column.notNull())
		.addColumn("wof_basis", "text")
		.execute()
}

/**
 * Computes the outcome assertions for one staging OpenStreetMap place or venue row.
 *
 * Maps `primaryTag` through the compiled OSM evidence table.
 * Adds role-facet assertions (such as `landmark` from `tourism=attraction` or `historic=monument`)
 * found in secondary tags of `tagsJSON`.
 *
 * Falls back to `venue` or `place` when the tags imply zero identity kinds
 * so no record receives an empty outcome set.
 */
export function assertionsForOSMPlace(
	input: { primaryTag: string; tagsJSON?: string; kind?: "venue" | "settlement" },
	table: OutcomeEvidenceTable,
	identityKinds: ReadonlySet<string>,
	roleKinds?: ReadonlySet<string>
): OutcomeAssertion[] {
	const kind = input.kind ?? "venue"
	const assertions = table.assertionsFor("osm", input.primaryTag)

	if (input.tagsJSON && roleKinds?.size) {
		for (const tag of extractSecondaryOSMTags(input.primaryTag, input.tagsJSON)) {
			for (const assertion of table.assertionsFor("osm", tag)) {
				if (assertion.stance === "asserts" && roleKinds.has(assertion.outcome)) {
					assertions.push(assertion)
				}
			}
		}
	}

	if (!assertions.some((assertion) => assertion.stance === "asserts" && identityKinds.has(assertion.outcome))) {
		assertions.push({
			outcome: kind === "settlement" ? "place" : "venue",
			stance: "asserts",
			src: `osm-places:class=${input.primaryTag}`,
		})
	}

	return assertions
}

async function resolveDefaultOutcomes(): Promise<{ spec: CompiledOutcomeSpec; pin: OutcomeSpecPin }> {
	const repo = await requireOutcomesRepo(wofReposPath())

	return readPinnedOutcomeSpec(repo)
}

/**
 * Builds and seals `places-osm.db` directly from enriched `kind=place` and `kind=poi` staging partitions.
 */
export async function buildOSMPlacesFromStaging(
	options: BuildOSMPlacesFromStagingOptions
): Promise<BuildOSMPlacesFromStagingResult> {
	const startedAt = Date.now()
	const stagingManifest = await readStagingManifest(options.stagingDir)
	const placePartitions = await discoverStagingPartitions(options.stagingDir, StagingKind.Place, options.countries)
	const poiPartitions = await discoverStagingPartitions(options.stagingDir, StagingKind.POI, options.countries)

	if (!placePartitions.length && !poiPartitions.length) {
		throw new Error(
			`buildOSMPlacesFromStaging: no kind=place or kind=poi partitions found under ${String(options.stagingDir)}`
		)
	}

	const discoveredCountries = new Set<string>([
		...placePartitions.map((partition) => partition.country),
		...poiPartitions.map((partition) => partition.country),
	])

	const sourceScope = discoveredCountries.size === 1 ? [...discoveredCountries][0]! : "planet"

	const provenance = extractProvenanceFromStagingManifest(stagingManifest, {
		sourceURL: options.sourceURL,
		context: "osm-places manifest",
	})

	const release = stagingReleaseTag(stagingManifest, options.release)

	const outcomes = options.outcomes === null ? undefined : (options.outcomes ?? (await resolveDefaultOutcomes()))

	const transformations = combineStagingTransformations(stagingManifest, [
		"select venue landmarks matching OSM_STAGING_PLACE_CLASSES from kind=poi and island/islet rows from kind=place",
		"index named kind=place settlement rows into landmark_name with kind=settlement for osm-first and corroboration reads",
		"expand multilingual name tags into landmark_name keyed by landmarkNameKey",
		"preserve kind=place concorded_wof_id, concordance_basis, wikidata, and wof_ids in osm_place_concordance",
		...(outcomes ? [`compile outcome_default, record_outcome, and outcome_manifest at ${outcomes.pin.revision}`] : []),
		"compute res-6 layer_coverage from kept landmark and place rows",
	])

	const manifest = osmDerivedLayerManifest({
		name: "osm-places",
		sourceScope,
		release,
		schemaVersion: 1,
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		buildCmd: options.buildCmd,
		spineKeys: {
			h3: { column: "h3_cell", resolution: STAGING_SPINE_H3_RESOLUTION },
			wofID: "concorded_wof_id",
		},
		provenance,
		transformations,
		sourceRecords: {
			"openstreetmap:place": stagingManifest.by_kind["place"]?.rows ?? 0,
			"openstreetmap:poi": stagingManifest.by_kind["poi"]?.rows ?? 0,
		},
	})

	const placeFiles = placePartitions.flatMap((partition) => partition.files)
	const poiFiles = poiPartitions.flatMap((partition) => partition.files)

	const countries = new Map<string, number>()
	const coverage = new Map<number, number>()
	let landmarkEntities = 0
	let landmarkNameRows = 0
	let concordanceRows = 0
	let concordedWOFCount = 0
	let outcomeDefaultRows = 0
	let outcomeRows = 0
	let coverageCells = 0

	await buildSealedArtifact<StagingOSMPlacesDatabase, number, void>({
		out: String(options.out),
		createTables: async (db) => {
			db.exec("PRAGMA page_size = 8192")
			await createLandmarkTables(db)
			await createOSMPlaceConcordanceTable(db)
			await createLayerManifestTable(db)
			await createLayerCoverageTable(db)
		},
		ingest: async (db) => {
			db.exec("PRAGMA cache_size = -2000000")

			const insertLandmark = db.prepare(
				`INSERT OR REPLACE INTO landmark_name VALUES (${LANDMARK_NAME_COLUMNS.map(() => "?").join(", ")})`
			)

			const insertCountry = db.prepare("INSERT OR IGNORE INTO landmark_country (qid, country) VALUES (?, ?)")

			const insertConcordance = db.prepare(
				"INSERT OR REPLACE INTO osm_place_concordance " +
					"(qid, element_type, element_id, primary_tag, name, country, wikidata, concorded_wof_id, concordance_basis, wof_ids_json, wof_basis) " +
					"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
			)

			let outcomeTable: OutcomeEvidenceTable | null = null
			let identityKinds: Set<string> | null = null
			let roleKinds: Set<string> | null = null
			let insertOutcome: ReturnType<typeof db.prepare> | null = null

			if (outcomes) {
				outcomeTable = createOutcomeEvidenceTable(outcomes.spec)
				outcomeDefaultRows = await writeOutcomeDefaults(db, outcomes.spec, outcomes.pin, "qid")

				identityKinds = new Set(
					outcomes.spec.definitions
						.filter((definition) => definition["mw:facet"] === "identity")
						.map((definition) => definition["mw:name"])
				)

				roleKinds = new Set(
					outcomes.spec.definitions
						.filter((definition) => definition["mw:facet"] === "role")
						.map((definition) => definition["mw:name"])
				)

				insertOutcome = db.prepare(
					"INSERT OR REPLACE INTO record_outcome (qid, outcome_id, contested) VALUES (?, ?, ?)"
				)
			}

			const BATCH = 25_000
			let inBatch = 0

			const commitIfNeeded = () => {
				inBatch++

				if (inBatch >= BATCH) {
					db.exec("COMMIT")
					db.exec("BEGIN")
					inBatch = 0
				}
			}

			const recordCoverage = (lat: number, lon: number) => {
				if (!Number.isFinite(lat) || !Number.isFinite(lon)) return

				const cell = shortCellToInt(
					cellToParent(latLngToCell(lat, lon, STAGING_SPINE_H3_RESOLUTION), STAGING_COVERAGE_H3_RESOLUTION)
				)

				coverage.set(cell, (coverage.get(cell) ?? 0) + 1)
			}

			const writeLandmarkEntity = (input: {
				elementType: string
				elementID: number
				primaryTag: string
				name: string | null
				country: string | null
				lat: number
				lon: number
				wikidata: string | null
				tagsJSON: string
				kind?: "venue" | "settlement"
			}): boolean => {
				const entityKind = input.kind ?? "venue"
				const rows = stagingRowToLandmarkNameRows({ ...input, kind: entityKind })

				if (!rows.length) return false

				landmarkEntities++

				for (const row of rows) {
					landmarkNameRows++
					insertLandmark.run(...LANDMARK_NAME_COLUMNS.map((column) => row[column]))
				}

				const qid = rows[0]!.qid
				const country = rows[0]!.country

				if (country) {
					insertCountry.run(qid, country)
					countries.set(country, (countries.get(country) ?? 0) + 1)
				}

				if (outcomeTable && identityKinds && roleKinds && insertOutcome) {
					for (const outcomeRow of outcomeTable.recordRows(
						null,
						assertionsForOSMPlace(
							{ primaryTag: input.primaryTag, tagsJSON: input.tagsJSON, kind: entityKind },
							outcomeTable,
							identityKinds,
							roleKinds
						)
					)) {
						insertOutcome.run(qid, outcomeRow.outcomeID, outcomeRow.contested ? 1 : 0)

						outcomeRows++
					}
				}

				recordCoverage(input.lat, input.lon)
				commitIfNeeded()

				return true
			}

			db.exec("BEGIN")

			// 1. Stream kind=poi rows matching OSM_STAGING_PLACE_CLASSES into
			//    landmark_name + osm_place_concordance.
			for await (const row of streamStagingPOIs(poiFiles, options.duckdb)) {
				options.signal?.throwIfAborted()

				if (!row.name || !matchesOSMPlaceClass(row.primaryTag)) continue

				const wrote = writeLandmarkEntity({
					elementType: row.elementType,
					elementID: row.elementID,
					primaryTag: row.primaryTag,
					name: row.name,
					country: row.country,
					lat: row.lat,
					lon: row.lon,
					wikidata: row.wikidata,
					tagsJSON: row.tagsJSON,
				})

				if (!wrote) continue

				const qid = osmElementQID(row.elementType, row.elementID)!

				insertConcordance.run(
					qid,
					row.elementType,
					row.elementID,
					row.primaryTag,
					row.name,
					row.country?.trim().toUpperCase() || null,
					row.wikidata,
					row.concordedWOFID,
					row.concordanceBasis,
					stringifyJSON(row.wofIDs),
					row.wofBasis
				)

				concordanceRows++

				if (row.concordedWOFID != null) {
					concordedWOFCount++
				}
			}

			// 2. Stream kind=place rows: preserve concordances for every place,
			//    and index place=island|islet into landmark_name.
			for await (const row of streamStagingPlaces(placeFiles, options.duckdb)) {
				options.signal?.throwIfAborted()

				const qid = osmElementQID(row.elementType, row.elementID)

				if (!qid) continue

				const primaryTag = stagingPlacePrimaryTag(row.place, row.boundary)

				const upperCountry = row.country?.trim().toUpperCase() || null

				insertConcordance.run(
					qid,
					row.elementType,
					row.elementID,
					primaryTag,
					row.name,
					upperCountry,
					row.wikidata,
					row.concordedWOFID,
					row.concordanceBasis,
					stringifyJSON(row.wofIDs),
					row.wofBasis
				)

				concordanceRows++

				if (row.concordedWOFID != null) {
					concordedWOFCount++
				}

				if (row.name) {
					writeLandmarkEntity({
						elementType: row.elementType,
						elementID: row.elementID,
						primaryTag,
						name: row.name,
						country: upperCountry,
						lat: row.lat,
						lon: row.lon,
						wikidata: row.wikidata,
						tagsJSON: row.tagsJSON,
						kind: matchesOSMPlaceClass(primaryTag) ? "venue" : "settlement",
					})
				} else {
					recordCoverage(row.lat, row.lon)
					commitIfNeeded()
				}
			}

			db.exec("COMMIT")

			return concordanceRows
		},
		finish: async (db) => {
			db.exec("PRAGMA cache_size = -2000000")

			await db.schema
				.createIndex("idx_osm_place_concorded_wof")
				.on("osm_place_concordance")
				.column("concorded_wof_id")
				.where("concorded_wof_id", "is not", null)
				.execute()

			await db.schema
				.createIndex("idx_osm_place_wikidata")
				.on("osm_place_concordance")
				.column("wikidata")
				.where("wikidata", "is not", null)
				.execute()

			await writeLayerManifest(db, manifest)

			const cells = sourcePresentCoverageCells(coverage)

			await writeLayerCoverage(db, cells)

			coverageCells = cells.length
		},
	})

	const bytes = await readFileSize(options.out)

	return {
		out: String(options.out),
		landmarkEntities,
		landmarkNameRows,
		concordanceRows,
		concordedWOFCount,
		outcomeDefaultRows,
		outcomeRows,
		outcomeRevision: outcomes?.pin.revision ?? null,
		coverageCells,
		countries: Object.fromEntries([...countries.entries()].toSorted(([a], [b]) => a.localeCompare(b))),
		bytes,
		wallClockMS: Date.now() - startedAt,
	}
}
