// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds and seals the `poi.db` layer from Overture Places or OSM rows,
 *   and any POI-shaped layer whose caller states its own manifest terms.
 */

import {
	type CoverageCell,
	createLayerCoverageTable,
	createLayerManifestTable,
	type LayerManifest,
	writeLayerCoverage,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { CoverageBasis, EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { assertTierMatchesLicense, LayerTier } from "@mailwoman/license/publication"
import type { POISourceRow } from "@mailwoman/osm/sdk/extract/poi"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories, removePath } from "@mailwoman/platform-node/fs/writers"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { POI_ROW_PLACETYPE, writeOutcomeDefaults } from "@mailwoman/resolver-wof-sqlite/outcome/schema"
import {
	POI_H3_RESOLUTION,
	POI_NAME_TABLE,
	createPOIBrandIndex,
	createPOINameKeyIndex,
	createPOINameTable,
	createPOISearchFTS,
	createPOIStagingTables,
	createPOITable,
	POI_COLUMNS,
	POI_FTS_TABLE,
	type POIDatabase,
} from "@mailwoman/resolver-wof-sqlite/poi"
import { detectNameScript } from "@mailwoman/resolver-wof-sqlite/schema/name-variant"
import { shortCellToInt, type LatLonBounds } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { applyBulkWritePragmas } from "@mailwoman/sqlite/pragmas"
import { sealDatabase } from "@mailwoman/sqlite/sealed/db"
import { cellToParent, latLngToCell, polygonToCells } from "@sister.software/h3"
import { sql } from "kysely"
import { dirname, resolvePath, type PathBuilderLike } from "path-ts"

import { extractOverturePOIVariants } from "#tools/pipeline/poi/build/overture"
import type { CompiledOutcomeSpec, OutcomeSpecPin } from "#whosonfirst/outcomes/spec"

const COVERAGE_H3_RESOLUTION = 6

const STAGE_BATCH_SIZE = 10_000

async function* streamPOIRows(parquetPaths: readonly string[]): AsyncIterable<POISourceRow> {
	const { DuckDBInstance } = await import("@duckdb/node-api")
	const instance = await DuckDBInstance.create()
	const db = await instance.connect()

	try {
		for (const parquetPath of parquetPaths) {
			const describe = await db.runAndReadAll(`DESCRIBE SELECT * FROM read_parquet('${parquetPath}') LIMIT 1`)
			const describeRows = describe.getRowObjects()
			const colSet = new Set(describeRows.map((row) => String(row["column_name"])))
			const streetExpr = colSet.has("street") ? "street" : "CAST(NULL AS VARCHAR) AS street"

			const commonExpr = colSet.has("common_names_json")
				? "common_names_json"
				: "CAST(NULL AS VARCHAR) AS common_names_json"

			const rulesExpr = colSet.has("name_rules_json") ? "name_rules_json" : "CAST(NULL AS VARCHAR) AS name_rules_json"

			const stream = await db.stream(
				`SELECT name, category, brand_wikidata, lat, lon, country, confidence, gers_id, ${streetExpr}, ${commonExpr}, ${rulesExpr}
				 FROM read_parquet('${parquetPath}')`
			)

			const colNames = stream.columnNames()

			for (let chunk = await stream.fetchChunk(); chunk && chunk.rowCount > 0; chunk = await stream.fetchChunk()) {
				const rows = chunk.getRowObjects(colNames) as Array<{
					name: string | null
					category: string | null
					brand_wikidata: string | null
					lat: number
					lon: number
					country: string
					confidence: number
					gers_id: string | null
					street: string | null
					common_names_json: string | null
					name_rules_json: string | null
				}>

				for (const row of rows) {
					const altNames = extractOverturePOIVariants(row.name, row.common_names_json, row.name_rules_json)

					yield {
						name: row.name,
						category: row.category,
						brandWikidata: row.brand_wikidata,
						latitude: Number(row.lat),
						longitude: Number(row.lon),
						country: row.country,
						confidence: Number(row.confidence),
						gersID: row.gers_id,
						street: row.street,
						...(altNames.length ? { altNames } : {}),
					}
				}
			}
		}
	} finally {
		db.closeSync()
	}
}

/**
 * Returns every H3 cell covering a bounding box with its observed row count, including cells with no rows.
 *
 * Rows in cells outside the box are not counted, so the box should be the extract's full extent.
 */
export function bboxCoverageCells(
	bbox: LatLonBounds,
	rows: Iterable<Pick<POISourceRow, "latitude" | "longitude">>,
	resolution: number = COVERAGE_H3_RESOLUTION
): Array<{ h3Cell: number; observedRows: number }> {
	const observed = new Map<number, number>()

	for (const row of rows) {
		if (!Number.isFinite(row.latitude) || !Number.isFinite(row.longitude)) continue

		const res9Cell = latLngToCell(row.latitude, row.longitude, POI_H3_RESOLUTION)
		const cell = cellToParent(res9Cell, resolution)
		const h3Cell = shortCellToInt(cell)

		observed.set(h3Cell, (observed.get(h3Cell) ?? 0) + 1)
	}

	const ring: number[][] = [
		[bbox.minLat, bbox.minLon],
		[bbox.minLat, bbox.maxLon],
		[bbox.maxLat, bbox.maxLon],
		[bbox.maxLat, bbox.minLon],
	]

	const polyfilled = polygonToCells(ring, resolution)

	return polyfilled.map((cell) => {
		const h3Cell = shortCellToInt(cell)

		return { h3Cell, observedRows: observed.get(h3Cell) ?? 0 }
	})
}

/**
 * The manifest fields each POI source contributes, absent its obligations.
 *
 * Whether a license includes share-alike is derived from the expression through
 * `assertTierMatchesLicense` rather than recorded here.
 * A separate boolean can disagree with the license expression.
 * `assertTierMatchesLicense` catches that disagreement.
 */
const SOURCE_MANIFEST_DEFAULTS = {
	"overture-places": {
		license: "CDLA-Permissive-2.0",
		attribution: "Overture Maps Foundation",
		tier: LayerTier.Shipped,
	},
	osm: { license: "ODbL-1.0", attribution: "OpenStreetMap contributors", tier: LayerTier.BuildLocal },
} as const satisfies Record<string, { license: string; attribution: string; tier: LayerTier }>

/**
 * The manifest terms of a layer built from sources other than one of the defaults above,
 * such as a layer that writes several publishers' rows into one file.
 */
export interface POILayerTerms {
	/**
	 * The manifest `name`.
	 */
	name: string
	source: string
	/**
	 * An SPDX expression.
	 *
	 * A layer with several contributing sources states their conjunction (`A AND B`).
	 */
	license: string
	attribution: string
	tier: LayerTier
	buildCmd: string
	/**
	 * The number of input records each contributing source supplied, keyed by source.
	 */
	sourceRecords: Readonly<Record<string, number>>
}

/**
 * Options for {@link buildPOIDatabase}.
 */
export interface BuildPOIOptions {
	/**
	 * The per-country Parquet files from `ingestPlaces`.
	 * Required unless `rows` is given.
	 */
	parquetPaths?: readonly string[]

	/**
	 * A row source that replaces the Parquet read.
	 */
	rows?: AsyncIterable<POISourceRow> | Iterable<POISourceRow> | null

	/**
	 * The output `poi.db` path.
	 * An existing file is deleted and rebuilt.
	 */
	out: PathBuilderLike

	/**
	 * The source release, recorded as the manifest's `sourceVintage`.
	 */
	release: string

	/**
	 * The short git SHA of the build.
	 */
	buildSHA: string

	/**
	 * The manifest's `version`.
	 *
	 * @defaultValue `release`
	 */
	version?: string

	/**
	 * The ISO-8601 manifest timestamp.
	 *
	 * Pass it for reproducible builds.
	 *
	 * @defaultValue the current time.
	 */
	createdAt?: string

	/**
	 * The manifest source.
	 *
	 * It selects the license and attribution.
	 * @defaultValue `"overture-places"`
	 */
	source?: "overture-places" | "osm"

	/**
	 * Manifest terms that replace the ones `source` selects.
	 *
	 * `tier` in these terms replaces {@link BuildPOIOptions.tier}.
	 */
	terms?: POILayerTerms

	/**
	 * Complete pre-validated `layer_manifest` row (for example from `osmDerivedLayerManifest`)
	 * replacing the manifest assembled from `source` and `terms`.
	 */
	manifestOverride?: LayerManifest

	/**
	 * Writes the layer's own tables into the database after its POI rows and coverage, before it is sealed.
	 */
	writeTables?: (kdb: DatabaseClient<POIDatabase>) => Promise<void>

	/**
	 * The pinned outcome definitions.
	 *
	 * The build writes their placetype defaults, and every row reads as placetype
	 * {@linkcode POI_ROW_PLACETYPE}, so each row's set is `{venue}`.
	 * A category is never an outcome kind, so the build writes zero `record_outcome` rows.
	 */
	outcomes?: { spec: CompiledOutcomeSpec; pin: OutcomeSpecPin }

	/**
	 * The manifest distribution tier.
	 *
	 * An OSM build cannot be {@link LayerTier.Shipped} because ODbL is share-alike.
	 *
	 * @defaultValue {@link LayerTier.BuildLocal} for OSM and {@link LayerTier.Shipped} otherwise.
	 */
	tier?: LayerTier

	/**
	 * Coverage cells that replace the cells observed in the rows, for example from {@link bboxCoverageCells}.
	 *
	 * Each cell keeps its `observedRows`, including 0.
	 * `completeness` defaults to 1 and `basis` defaults to {@link CoverageBasis.SourcePresent}.
	 *
	 * A stronger basis such as {@link CoverageBasis.Surveyed} must be set here explicitly.
	 */
	coverageCellsOverride?: Iterable<{
		h3Cell: number
		observedRows: number
		completeness?: number
		basis?: CoverageBasis
	}>
	onProgress?: (phase: string, message: string) => void
}

/**
 * The output path and counts from a POI build.
 */
export interface BuildPOIResult {
	out: string

	/**
	 * The number of rows written to the `poi` table.
	 */
	rows: number

	/**
	 * The number of rows dropped for a non-finite latitude or longitude.
	 */
	skipped: number

	/**
	 * The number of distinct categories, excluding the reserved uncategorized code 0.
	 */
	categories: number

	/**
	 * The number of kept rows per ISO country code.
	 */
	countries: Map<string, number>

	/**
	 * The number of coverage cells written.
	 */
	coverageCells: number
}

/**
 * Builds and seals `poi.db` from POI rows, replacing any existing file at `out`.
 *
 * The build stages and dictionary-encodes the rows, then writes the table in H3 cell order.
 * It adds the indexes and FTS table.
 * It also writes the layer manifest and coverage.
 */
export async function buildPOIDatabase(opts: BuildPOIOptions): Promise<BuildPOIResult> {
	const progress = opts.onProgress ?? (() => {})

	if (!opts.rows && (!opts.parquetPaths || !opts.parquetPaths.length)) {
		throw new Error("buildPOIDatabase: pass either `rows` (test/injected source) or `parquetPaths` (from ingestPlaces)")
	}

	const source = opts.source ?? "overture-places"
	const sourceManifestDefaults = SOURCE_MANIFEST_DEFAULTS[source]

	const terms: POILayerTerms = opts.terms ?? {
		name: "poi",
		source,
		license: sourceManifestDefaults.license,
		attribution: sourceManifestDefaults.attribution,
		tier: opts.tier ?? sourceManifestDefaults.tier,
		buildCmd: "mailwoman gazetteer build poi",
		sourceRecords: {},
	}

	const tier = opts.manifestOverride?.tier ?? terms.tier
	const license = opts.manifestOverride?.license ?? terms.license
	const manifestSource = opts.manifestOverride?.source ?? terms.source

	assertTierMatchesLicense({ tier, license }, `buildPOIDatabase: ${manifestSource}`)

	if (await pathExists(opts.out)) {
		await removePath(opts.out)
	}

	await makeDirectories(dirname(opts.out))

	const rowSource: AsyncIterable<POISourceRow> | Iterable<POISourceRow> = opts.rows ?? streamPOIRows(opts.parquetPaths!)

	const categoryCodes = new Map<string, number>()
	const countries = new Map<string, number>()
	let inserted = 0
	let skipped = 0

	let coverageCells: CoverageCell[]

	{
		using kdb = new DatabaseClient<POIDatabase>(opts.out)

		applyBulkWritePragmas(kdb, { pageSize: 8192, cacheSize: -2_000_000 })

		progress("stage", "creating staging + dictionary tables")
		await createPOIStagingTables(kdb)
		await createLayerManifestTable(kdb)
		await createLayerCoverageTable(kdb)

		const categoryID = (category: string | null): number => {
			if (!category) return 0
			let id = categoryCodes.get(category)

			if (!id) {
				id = categoryCodes.size + 1
				categoryCodes.set(category, id)
			}

			return id
		}

		const coverage = new Map<number, number>()
		let wofLinkCount = 0
		let altNameCount = 0

		const insStage = kdb.prepare(`INSERT INTO poi_stage VALUES (${POI_COLUMNS.map(() => "?").join(", ")})`)

		await createPOINameTable(kdb)

		const insAltName = kdb.prepare(
			`INSERT OR IGNORE INTO ${POI_NAME_TABLE} (name_key, h3_cell, category_id, neg_rank, rowid_key, name, language, script, kind, attestation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)

		await kdb.schema
			.createTable("poi_place")
			.addColumn("rowid_key", "integer", (column) => column.notNull())
			.addColumn("place_id", "integer", (column) => column.notNull())
			.addPrimaryKeyConstraint("poi_place_pk", ["rowid_key", "place_id"])
			.modifyEnd(sql`without rowid`)
			.execute()

		const insPlace = kdb.prepare("INSERT OR IGNORE INTO poi_place (rowid_key, place_id) VALUES (?, ?)")

		let rowidKey = 0
		let batch = 0

		progress("load", "streaming rows into poi_stage")
		kdb.exec("BEGIN")

		for await (const row of rowSource) {
			if (!Number.isFinite(row.latitude) || !Number.isFinite(row.longitude)) {
				skipped++

				continue
			}

			const fullCell = latLngToCell(row.latitude, row.longitude, POI_H3_RESOLUTION)
			const h3Cell = shortCellToInt(fullCell)
			const catID = categoryID(row.category)
			const negRank = -Math.log10(row.confidence + 1e-6)
			const nameKey = row.name ? normalizeLocalityForKey(row.name) : null

			rowidKey++

			insStage.run(
				h3Cell,
				catID,
				negRank,
				rowidKey,
				row.name,
				nameKey,
				row.brandWikidata,
				row.latitude,
				row.longitude,
				row.country,
				row.confidence,
				row.gersID,
				row.street ?? null
			)

			if (row.wofIDs?.length) {
				for (const wofID of row.wofIDs) {
					insPlace.run(rowidKey, wofID)

					wofLinkCount++
				}
			}

			if (row.altNames?.length) {
				for (const alt of row.altNames) {
					const altName = alt.name.trim()
					const altKey = altName ? normalizeLocalityForKey(altName) : null

					if (!altKey || altKey === nameKey) continue

					insAltName.run(
						altKey,
						h3Cell,
						catID,
						negRank,
						rowidKey,
						altName,
						alt.language ?? "",
						alt.script ?? detectNameScript(altName, alt.language) ?? "",
						alt.kind ?? NameKind.Variant,
						alt.attestation ?? EpistemicStatus.Observed
					)

					altNameCount++
				}
			}

			inserted++
			countries.set(row.country, (countries.get(row.country) ?? 0) + 1)

			const parentCell = cellToParent(fullCell, COVERAGE_H3_RESOLUTION)
			const coverageCell = shortCellToInt(parentCell)
			coverage.set(coverageCell, (coverage.get(coverageCell) ?? 0) + 1)

			batch++

			if (batch >= STAGE_BATCH_SIZE) {
				kdb.exec("COMMIT")
				kdb.exec("BEGIN")
				batch = 0
			}
		}

		kdb.exec("COMMIT")
		progress("load", `${inserted.toLocaleString()} staged, ${skipped.toLocaleString()} skipped (non-finite coords)`)

		if (categoryCodes.size) {
			// Prepared per-row inserts inside a transaction avoid SQLite's SQLITE_MAX_VARIABLE_NUMBER
			// limit (32,766 variables) when planet OSM yields tens of thousands of raw tag categories.
			const insCategory = kdb.prepare("INSERT INTO poi_category_codes (id, category) VALUES (?, ?)")

			kdb.exec("BEGIN")

			for (const [category, id] of categoryCodes) {
				insCategory.run(id, category)
			}

			kdb.exec("COMMIT")
		}

		progress("materialize", "building clustered poi table")
		await createPOITable(kdb)
		const cols = POI_COLUMNS.join(", ")

		kdb.exec(
			`INSERT INTO poi (${cols}) SELECT ${cols} FROM poi_stage ORDER BY h3_cell, category_id, neg_rank, rowid_key;`
		)

		await kdb.schema.dropTable("poi_stage").execute()

		await (wofLinkCount
			? kdb.schema.createIndex("idx_poi_place_id").on("poi_place").column("place_id").execute()
			: kdb.schema.dropTable("poi_place").execute())

		if (!altNameCount) {
			await kdb.schema.dropTable(POI_NAME_TABLE).execute()
		}

		progress("index", "name_key + brand_wikidata indexes (index-after-load)")
		await createPOINameKeyIndex(kdb)
		await createPOIBrandIndex(kdb)

		progress("fts", "building FTS5 name index")
		createPOISearchFTS(kdb)

		kdb.exec(
			`INSERT INTO ${POI_FTS_TABLE} (name, name_key, h3_cell) SELECT name, name_key, h3_cell FROM poi WHERE name IS NOT NULL;`
		)

		if (altNameCount) {
			kdb.exec(
				`INSERT INTO ${POI_FTS_TABLE} (name, name_key, h3_cell) SELECT name, name_key, h3_cell FROM ${POI_NAME_TABLE};`
			)
		}

		progress("manifest", "writing layer manifest + coverage")

		await writeLayerManifest(
			kdb,
			opts.manifestOverride ?? {
				name: terms.name,
				version: opts.version ?? opts.release,
				schemaVersion: 1,
				tier,
				license: terms.license,
				attribution: terms.attribution,
				source: terms.source,
				sourceVintage: opts.release,
				buildCmd: terms.buildCmd,
				buildSHA: opts.buildSHA,
				freshnessPolicy: "sealed",
				spineKeys: { h3: { column: "h3_cell", resolution: POI_H3_RESOLUTION } },
				createdAt: opts.createdAt ?? new Date().toISOString(),
				// The default sources record no per-source count, as before this field was filled.
				sourceRecords: opts.terms ? terms.sourceRecords : null,
			}
		)

		coverageCells = opts.coverageCellsOverride
			? [...opts.coverageCellsOverride].map((c) => ({
					h3Cell: c.h3Cell,
					completeness: c.completeness ?? 1,
					basis: c.basis ?? CoverageBasis.SourcePresent,
					observedRows: c.observedRows,
				}))
			: [...coverage.entries()].map(([h3Cell, observedRows]) => ({
					h3Cell,
					completeness: 1,
					basis: CoverageBasis.SourcePresent,
					observedRows,
				}))

		await writeLayerCoverage(kdb, coverageCells)

		if (opts.writeTables) {
			progress("tables", "writing the layer's own tables")
			await opts.writeTables(kdb)
		}

		if (opts.outcomes) {
			const defaults = await writeOutcomeDefaults(kdb, opts.outcomes.spec, opts.outcomes.pin)

			progress(
				"outcomes",
				`${defaults} placetype defaults at ${opts.outcomes.pin.revision}; rows read as ${POI_ROW_PLACETYPE}`
			)
		}

		progress("finalize", "ANALYZE + VACUUM")
		kdb.exec("ANALYZE")

		kdb.exec("PRAGMA page_size=8192")
		kdb.exec("VACUUM")
	}

	const out = resolvePath(opts.out)
	progress("seal", out)
	await sealDatabase(out)

	return {
		out,
		rows: inserted,
		skipped,
		categories: categoryCodes.size,
		countries,
		coverageCells: coverageCells.length,
	}
}
