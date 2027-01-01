// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds `flood.db`, the sealed two-tier polygon layer, from the authority's published geodatabase.
 *
 *   Zone 1 is recorded in coverage.
 *   A `designated`-complete cell with no polygon still records a designation.
 *
 *   Cells outside England have no coverage row.
 *   Each coverage cell uses `cellToParent` on its finer cell, rather than a fresh `latLngToCell` result.
 */

import {
	assertAreaAgreement,
	areaAgreementFrom,
	createLayerCoverageTable,
	createLayerManifestTable,
	designatedCoverageCells,
	polygonLayerManifest,
	writeLayerCoverage,
	writeLayerManifest,
	type AreaAgreementReading,
	type CoverageCell,
} from "@mailwoman/core/layers"
import { mergeCountsInto } from "@mailwoman/core/utils"
import { readFileSize } from "@mailwoman/platform-node/fs/readers/stat"
import { resolveModulePath } from "@mailwoman/platform-node/module/resolvers"
import { ingestChunkArguments, runChunkProcess } from "@mailwoman/platform-node/scripting/chunk-process"
import { expandShortCellInt, shortCellToInt } from "@mailwoman/spatial"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { compactCells, getResolution } from "@sister.software/h3"
import type { PathBuilderLike } from "path-ts"

import { createFloodTables, FloodCellContainment, type FloodDatabase } from "#schema"
import type { FloodMapExtent } from "#sdk/extent"
import type { FloodFeatureSource } from "#sdk/ingest"
import { ingestFloodChunk, type FloodChunkResult } from "#sdk/ingest/chunk"
import {
	EA_FLOOD_ATTRIBUTION,
	EA_FLOOD_DATASET_ID,
	EA_FLOOD_LAYER_NAME,
	EA_FLOOD_LICENSE,
	EA_FLOOD_ZONE_DEFINITIONS,
} from "#vocabulary"
/**
 * Schema version of the domain tables, bumped when a column changes meaning
 * and never for an added column a reader can ignore.
 */
export const FLOOD_SCHEMA_VERSION = 1

/**
 * Defines where a build gets its features.
 *
 * For a real build, it also defines the bounds assigned to each process.
 */
export type BuildFloodInput =
	| {
			/**
			 * A feature source consumed in this process, used for a fixture
			 * and as the batched form's per-chunk fallback.
			 */
			source: FloodFeatureSource
	  }
	| {
			/**
			 * The published geodatabase, ingested in bounded chunks, one child process per
			 * range of the authority's own feature ids, because h3's wasm heap cannot be reset
			 * from JavaScript and doesn't survive an unbounded number of polyfill calls.
			 */
			batched: {
				geodatabasePath: string
				layer?: string
				/**
				 * Inclusive bounds of the authority's `objectid` values.
				 * The range also defines the expected feature count.
				 */
				objectIDFrom: number
				objectIDTo: number
				declaredFeatureCount: number
				chunkSize?: number
			}
	  }

export type BuildFloodOptions = BuildFloodInput & {
	/**
	 * Where the sealed artifact lands.
	 * The build writes beside it and swaps.
	 */
	out: PathBuilderLike
	/**
	 * The product's ISO revision date — `layer_manifest.version` and `source_vintage`.
	 */
	sourceVintage: string
	buildCmd: string
	buildSHA: string
	/**
	 * ISO-8601, supplied by the caller and never generated here, because a library-generated
	 * timestamp makes two builds of the same inputs differ.
	 */
	createdAt: string
	/**
	 * The resolution the cell index is built at — chosen from the `partial`-share measurement.
	 */
	indexResolution: number
	/**
	 * The resolution used to key `layer_coverage` rows.
	 * It must be coarser than the index resolution.
	 */
	coverageResolution: number
	/**
	 * The authority's footprint, already realized against a boundary artifact.
	 */
	extent: FloodMapExtent
	/**
	 * The feature count a second distribution channel reports, the live WFS, asserted against the
	 * geodatabase's own count to catch a stale or truncated archive before anything is written.
	 */
	expectedFeatureCount?: number
	onProgress?: (message: string) => void
}

export interface BuildFloodResult {
	out: string
	features: number
	zoneCounts: Record<string, number>
	indexResolution: number
	coverageResolution: number
	wholeCellRows: number
	partialCellRows: number
	candidateRows: number
	/**
	 * `partialCellRows / (wholeCellRows + partialCellRows)` over stored rows.
	 *
	 * This differs from the measurement used to choose the resolution
	 * because compaction reduces the whole-cell rows.
	 */
	storedPartialShare: number
	/**
	 * Counts features coarsened below `indexResolution` and records the resolutions used by stored rows.
	 *
	 * A reader that assumes one resolution would read every coarsened feature as an absence.
	 */
	coarsenedFeatures: number
	storedResolutions: number[]
	coverageCells: number
	coverageCellsWithRows: number
	/**
	 * Reports area totals in square kilometers for the source and encoded rings.
	 * It reports the ring area with holes and without holes.
	 */
	area: AreaAgreementReading
	sizeBytes: number
}

/**
 * Build the layer.
 *
 * @throws {Error} On an unknown zone code, a feature that reaches no cell, a feature count that
 * disagrees with the source's own declaration, or an area total that disagrees with the source's.
 */
export async function buildFloodDatabase(options: BuildFloodOptions): Promise<BuildFloodResult> {
	if (options.coverageResolution >= options.indexResolution) {
		throw new Error(
			`flood build: the coverage resolution (${options.coverageResolution}) must be coarser than the index resolution (${options.indexResolution}) — a row's coverage cell is the PARENT of its index cell`
		)
	}

	const batched = "batched" in options ? options.batched : null
	const source = "batched" in options ? undefined : options.source
	const declaredFeatureCount = batched ? batched.declaredFeatureCount : source!.declaredFeatureCount

	options.onProgress?.(
		batched
			? `source: ${batched.geodatabasePath} · OBJECTID ${batched.objectIDFrom}–${batched.objectIDTo} · ${declaredFeatureCount.toLocaleString()} features`
			: `source: ${source!.layer} · EPSG:${source!.epsg} · ${declaredFeatureCount.toLocaleString()} features · ${source!.origin}`
	)

	if (options.expectedFeatureCount && options.expectedFeatureCount !== declaredFeatureCount) {
		throw new Error(
			`flood build: the source declares ${declaredFeatureCount} features and the live service reports ${options.expectedFeatureCount} — the archive is a different vintage from the one the service is publishing`
		)
	}

	const built = await buildSealedArtifact<FloodDatabase, StreamResult, Omit<BuildFloodResult, "sizeBytes">>({
		out: options.out,
		createTables: async (kdb) => {
			await createFloodTables(kdb)
			await createLayerManifestTable(kdb)
			await createLayerCoverageTable(kdb)

			// The touch table exists only for this build and is dropped before the artifact is sealed.
			// The loader uses no primary key.
			// The resolution queries use indexes created after loading.
			// A clustered key would sort every insert against an ingest order that this code doesn't control.
			kdb.exec(
				"CREATE TABLE build_cell_touch (h3_cell INTEGER NOT NULL, resolution INTEGER NOT NULL, zone_code TEXT NOT NULL, area_id TEXT NOT NULL, is_full INTEGER NOT NULL)"
			)
		},
		ingest: async (kdb) => {
			if (!source) return null

			return aggregateChunks([
				await ingestFloodChunk(kdb, {
					source,
					indexResolution: options.indexResolution,
					coverageResolution: options.coverageResolution,
					...(options.onProgress ? { onProgress: options.onProgress } : {}),
				}),
			])
		},
		...(batched ? { batched: (tmpPath: string) => runBatchedIngest(tmpPath, options, batched) } : {}),
		finish: async (kdb, ingested) => {
			if (ingested.features !== declaredFeatureCount) {
				throw new Error(
					`flood build: streamed ${ingested.features} features, the source declares ${declaredFeatureCount} — a short read builds a smaller England and reports success`
				)
			}

			assertAreaAgreement("flood build", ingested.area, AREA_TOLERANCE)

			options.onProgress?.(`${ingested.features.toLocaleString()} features written · resolving cells`)

			const cells = resolveFloodCells(kdb)

			options.onProgress?.(
				`${cells.wholeRows.toLocaleString()} whole (compacted) · ${cells.partialRows.toLocaleString()} partial · ${cells.candidateRows.toLocaleString()} candidate pairs`
			)

			const coverage = buildCoverageCells(options.extent, ingested.observedByCoverageCell)

			await writeLayerCoverage(kdb, coverage)

			writeExtentRow(kdb, options, coverage.length)
			writeVocabularyRows(kdb)

			await writeLayerManifest(
				kdb,
				polygonLayerManifest(options, {
					name: EA_FLOOD_LAYER_NAME,
					schemaVersion: FLOOD_SCHEMA_VERSION,
					license: EA_FLOOD_LICENSE,
					attribution: EA_FLOOD_ATTRIBUTION,
					source: `environment.data.gov.uk/dataset/${EA_FLOOD_DATASET_ID}`,
					cellColumn: "flood_zone_cell.h3_cell",
				})
			)

			kdb.exec("DROP TABLE build_cell_touch")

			const totalCellRows = cells.wholeRows + cells.partialRows

			return {
				out: options.out.toString(),
				features: ingested.features,
				zoneCounts: ingested.zoneCounts,
				indexResolution: options.indexResolution,
				coverageResolution: options.coverageResolution,
				wholeCellRows: cells.wholeRows,
				partialCellRows: cells.partialRows,
				candidateRows: cells.candidateRows,
				storedPartialShare: totalCellRows ? cells.partialRows / totalCellRows : 0,
				coarsenedFeatures: ingested.coarsened,
				storedResolutions: cells.resolutions,
				coverageCells: coverage.length,
				coverageCellsWithRows: coverage.filter((cell) => cell.observedRows > 0).length,
				area: ingested.area,
			}
		},
	})

	return { ...built, sizeBytes: await readFileSize(options.out) }
}

/**
 * What the whole ingest produced, whatever the number of processes it took.
 */
interface StreamResult {
	features: number
	coarsened: number
	zoneCounts: Record<string, number>
	observedByCoverageCell: Map<number, number>
	area: AreaAgreementReading
}

/**
 * The relative gap between the two area readings that fails the build.
 *
 * A spherical ring area and gdal's planar area in the source's own projection
 * never agree exactly, so one percent sits far outside the projection error
 * while staying below what a hole-blind read produces.
 */
const AREA_TOLERANCE = 0.01

/**
 * Feature ids per chunk process, sized against the measured ceiling: single-process runs over
 * this product died after roughly 510,000 to 798,000 features as h3's wasm heap fragmented.
 */
export const DEFAULT_CHUNK_SIZE = 100_000

/**
 * Add up what the chunks reported, exported for its own test because the coverage-cell
 * arithmetic is the one part of the batched path a fixture build cannot reach.
 */
export function aggregateChunks(chunks: ReadonlyArray<FloodChunkResult>): StreamResult {
	const zoneCounts: Record<string, number> = {}
	const observedByCoverageCell = new Map<number, number>()

	let features = 0
	let coarsened = 0
	let sourceArea = 0
	let nestedArea = 0
	let allExteriorArea = 0

	for (const chunk of chunks) {
		features += chunk.features
		coarsened += chunk.coarsened
		sourceArea += chunk.area.sourceM2
		nestedArea += chunk.area.nestedM2
		allExteriorArea += chunk.area.allExteriorM2

		for (const [zone, count] of Object.entries(chunk.zoneCounts)) {
			zoneCounts[zone] = (zoneCounts[zone] ?? 0) + count
		}

		// A range of feature ids isn't a region, so a coverage cell straddles chunks
		// and the counts add rather than replace.
		mergeCountsInto(observedByCoverageCell, chunk.observedByCoverageCell)
	}

	return {
		features,
		coarsened,
		zoneCounts,
		observedByCoverageCell,
		area: areaAgreementFrom({ nestedM2: nestedArea, allExteriorM2: allExteriorArea }, sourceArea),
	}
}

/**
 * Run the ingest as bounded child processes, one per range of the authority's feature ids,
 * sharing the fail-loud chunk interface in `ingestChunkArguments` and `runChunkProcess`.
 */
async function runBatchedIngest(
	tmpPath: string,
	options: BuildFloodOptions,
	batched: Extract<BuildFloodInput, { batched: unknown }>["batched"]
): Promise<StreamResult> {
	const chunkSize = batched.chunkSize ?? DEFAULT_CHUNK_SIZE
	const script = resolveModulePath("@mailwoman/flood/sdk/ingest/worker")
	const chunks: FloodChunkResult[] = []

	for (let from = batched.objectIDFrom; from <= batched.objectIDTo; from += chunkSize) {
		const to = Math.min(from + chunkSize - 1, batched.objectIDTo)

		options.onProgress?.(`chunk OBJECTID ${from}–${to}`)

		chunks.push(
			await runChunkProcess<FloodChunkResult>({
				script,
				context: "flood build",
				subject: `chunk OBJECTID ${from}–${to}`,
				args: ingestChunkArguments({
					database: tmpPath,
					args: [
						"--gdb",
						batched.geodatabasePath,
						...(batched.layer ? ["--layer", batched.layer] : []),
						"--object-id-from",
						String(from),
						"--object-id-to",
						String(to),
						// A range's own count isn't knowable up front, so the chunk declares zero
						// and the parent checks the sum against the whole file.
						"--declared-feature-count",
						String(0),
					],
					indexResolution: options.indexResolution,
					coverageResolution: options.coverageResolution,
				}),
			})
		)
	}

	return aggregateChunks(chunks)
}

/**
 * Resolve the touch table into the two stored cell tiers, compacting only the whole side:
 * a zone's uniform interior collapses parent-ward while the fringe stays fine, because a partial cell's
 * parent isn't partial in any useful sense and compacting it would claim ground it doesn't cover.
 */
function resolveFloodCells(database: DatabaseClient<FloodDatabase>): {
	wholeRows: number
	partialRows: number
	candidateRows: number
	resolutions: number[]
} {
	database.exec("CREATE INDEX build_cell_touch_zone_cell ON build_cell_touch (zone_code, h3_cell, is_full)")

	const zones = database
		.prepare("SELECT DISTINCT zone_code, resolution FROM build_cell_touch ORDER BY zone_code, resolution")
		.all() as Array<{ zone_code: string; resolution: number }>

	const insertCell = database.prepare(
		"INSERT INTO flood_zone_cell (h3_cell, resolution, zone_code, containment) VALUES (?, ?, ?, ?)"
	)

	const resolutions = new Set<number>()

	let wholeRows = 0
	let partialRows = 0

	// Create one group per (zone, resolution).
	// `compactCells` takes a single resolution and throws when rows from different resolutions share a group.
	for (const { zone_code: zoneCode, resolution } of zones) {
		const wholeShort = database
			.prepare("SELECT DISTINCT h3_cell FROM build_cell_touch WHERE zone_code = ? AND resolution = ? AND is_full = 1")
			.all(zoneCode, resolution) as Array<{ h3_cell: number }>

		const compacted = compactCells(wholeShort.map((row) => expandShortCellInt(row.h3_cell, resolution)))

		database.exec("BEGIN")

		for (const cell of compacted) {
			const cellResolution = getResolution(cell)

			resolutions.add(cellResolution)
			insertCell.run(shortCellToInt(cell), cellResolution, zoneCode, FloodCellContainment.Whole)

			wholeRows++
		}

		database.exec("COMMIT")

		const partial = database
			.prepare(
				"SELECT DISTINCT t.h3_cell FROM build_cell_touch t WHERE t.zone_code = ? AND t.resolution = ? AND NOT EXISTS (" +
					"SELECT 1 FROM build_cell_touch f WHERE f.zone_code = t.zone_code AND f.h3_cell = t.h3_cell AND f.is_full = 1)"
			)
			.all(zoneCode, resolution) as Array<{ h3_cell: number }>

		database.exec("BEGIN")

		for (const row of partial) {
			resolutions.add(resolution)
			insertCell.run(row.h3_cell, resolution, zoneCode, FloodCellContainment.Partial)

			partialRows++
		}

		database.exec("COMMIT")
	}

	// The candidate list exists for the fringe only, since a whole cell is answered
	// by `flood_zone_cell` by itself.
	database.exec(
		"INSERT INTO flood_zone_cell_area (h3_cell, resolution, area_id) " +
			"SELECT DISTINCT t.h3_cell, t.resolution, t.area_id FROM build_cell_touch t " +
			"WHERE EXISTS (SELECT 1 FROM flood_zone_cell c WHERE c.h3_cell = t.h3_cell AND c.zone_code = t.zone_code AND c.containment = 'partial')"
	)

	const candidateRows = (database.prepare("SELECT count(*) AS n FROM flood_zone_cell_area").get() as { n: number }).n

	return {
		wholeRows,
		partialRows,
		candidateRows,
		resolutions: [...resolutions].toSorted((left, right) => left - right),
	}
}

/**
 * Creates one coverage row per interior cell of the authority's footprint.
 *
 * `observed_rows` counts polygons that reach into the cell.
 * A designated cell with no covering polygon has a zero count.
 * A cell outside England has no row.
 */
function buildCoverageCells(extent: FloodMapExtent, observed: Map<number, number>): CoverageCell[] {
	return designatedCoverageCells(extent.coverageCells, observed)
}

function writeExtentRow(
	database: DatabaseClient<FloodDatabase>,
	options: BuildFloodOptions,
	coverageCells: number
): void {
	const { extent } = options

	database
		.prepare(
			"INSERT INTO flood_map_extent (extent_id, status, authority, statement, statement_url, boundary_source, boundary_source_url, boundary_vintage, boundary_license, effective_date, min_lat, min_lon, max_lat, max_lon, coverage_cells, coverage_resolution) " +
				"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
		)
		.run(
			extent.extentID,
			extent.status,
			extent.authority,
			extent.statement,
			extent.statementURL,
			extent.boundary.source,
			extent.boundary.sourceURL,
			extent.boundary.vintage,
			extent.boundary.license,
			options.sourceVintage,
			extent.bbox.minLat,
			extent.bbox.minLon,
			extent.bbox.maxLat,
			extent.bbox.maxLon,
			coverageCells,
			extent.coverageResolution
		)
}

function writeVocabularyRows(database: DatabaseClient<FloodDatabase>): void {
	const insert = database.prepare(
		"INSERT INTO flood_zone_vocabulary (zone_code, label, definition, definition_url) VALUES (?, ?, ?, ?)"
	)

	for (const zone of EA_FLOOD_ZONE_DEFINITIONS) {
		insert.run(zone.code, zone.label, zone.definition, zone.definitionURL)
	}
}
