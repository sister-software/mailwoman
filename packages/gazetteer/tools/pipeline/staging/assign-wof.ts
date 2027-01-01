// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unified Who's On First place-assignment job over `hrt extract` Parquet staging partitions.
 *
 * Streams each `kind=<k>/country=<cc>/part-*.parquet` file through a memory-capped DuckDB connection,
 * assigns `wof_ids` and `wof_basis` with the shared `readPlaceGrid` containment rule, adds `wikidata`
 * and French `ref:INSEE` concordances on `place` rows, writes enriched ZSTD Parquet files,
 * and records per-country and per-kind boundary-hit shares in `wof-assignment-manifest.json`.
 */

import {
	defaultDuckDBMemoryLimitBytes,
	type DuckDBConnection,
	type DuckDBLimits,
	escapeSQLString,
	openDuckDB,
} from "@mailwoman/duckdb"
import type { StagingKind } from "@mailwoman/osm/tools/staging/types"
import { sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import {
	copyFileTo,
	makeDirectories,
	removePathIfPresent,
	replaceFileAtomically,
	stagingSiblingPath,
} from "@mailwoman/platform-node/fs/writers"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { type PlaceGrid, readPlaceGrid } from "#tools/pipeline/place-grid"
import { concordPlaceTags, loadWOFConcordances, type WOFConcordanceMaps } from "#tools/pipeline/staging/concordance"
import {
	type BasisCounter,
	BoundaryRegressionError,
	checkBoundaryRegressions,
	type ConcordanceCounter,
	type CountryWOFAssignmentSummary,
	createBasisCounter,
	createConcordanceCounter,
	DEFAULT_MIN_REGRESSION_ROWS,
	readWOFAssignmentManifest,
	summarizeBasisCounts,
	summarizeConcordanceCounts,
	UNKNOWN_COUNTRY_PARTITION,
	type WOFBasisCounts,
	type WOFAssignmentManifest,
	writeWOFAssignmentManifest,
} from "#tools/pipeline/staging/manifest"

/**
 * The five Hive-partitioned staging kinds emitted by `hrt extract`.
 */
export const STAGING_KINDS: readonly StagingKind[] = ["address", "road", "poi", "place", "feature"]

/**
 * Inputs for {@link assignWOFToStaging}.
 */
export interface AssignWOFOptions {
	stagingDir: PathBuilderLike
	outDir: PathBuilderLike
	/**
	 * Path to `candidate.db`.
	 *
	 * @defaultValue `<data-root>/db/wof/candidate.db`
	 */
	candidatePath?: PathBuilderLike
	/**
	 * Path to `wof-polygons.db` (or `wof-polygons-world-*.db`).
	 */
	boundariesPath?: PathBuilderLike
	/**
	 * Optional `admin-global-priority.db` supplying French `fra-insee:code` concordances.
	 */
	adminPath?: PathBuilderLike
	/**
	 * Optional lower-case or upper-case ISO2 country filter (e.g. `["lu", "fr"]`).
	 */
	countries?: readonly string[]
	/**
	 * Optional kind filter.
	 * Defaults to all five staging kinds.
	 */
	kinds?: readonly StagingKind[]
	/**
	 * Explicit DuckDB memory cap, thread count, and temporary spill directory.
	 */
	duckdb?: DuckDBLimits
	/**
	 * Previous snapshot manifest to compare per-country boundary-hit shares against.
	 */
	previousManifestPath?: PathBuilderLike
	/**
	 * Maximum permitted drop in per-country boundary-hit share, in percentage points.
	 *
	 * @defaultValue 1.0
	 */
	maxBoundaryDropPP?: number
	/**
	 * Minimum row count for a country to participate in the regression check.
	 *
	 * @defaultValue 100
	 */
	minRegressionRows?: number
	/**
	 * Caller-supplied ISO-8601 timestamp for `generatedAt`, keeping tests reproducible.
	 */
	generatedAt?: string
	/**
	 * Optional progress callback invoked after each country partition completes.
	 */
	onCountryProgress?: (event: {
		country: string
		index: number
		total: number
		summary: CountryWOFAssignmentSummary
	}) => void
}

interface PartitionFile {
	kind: StagingKind
	country: string
	filename: string
	sourcePath: string
}

const PARTITION_PATTERN = /kind=(address|road|poi|place|feature)\/country=([a-z0-9_-]+)\/(part-[^/]+\.parquet)$/

function recordBasis(counter: BasisCounter, basis: "boundary" | "bbox" | "none"): void {
	counter.rows++

	if (basis === "boundary") {
		counter.boundary++
	} else if (basis === "bbox") {
		counter.bbox++
	} else {
		counter.none++
	}
}

function addConcordance(target: ConcordanceCounter, source: ConcordanceCounter): void {
	target.placeRows += source.placeRows
	target.withWikidataTag += source.withWikidataTag
	target.withINSEETag += source.withINSEETag
	target.matchedTotal += source.matchedTotal
	target.matchedWikidata += source.matchedWikidata
	target.matchedINSEE += source.matchedINSEE
}

async function discoverPartitions(
	stagingDir: string,
	kinds: readonly StagingKind[],
	countryFilter: ReadonlySet<string> | null
): Promise<Map<string, PartitionFile[]>> {
	const byCountry = new Map<string, PartitionFile[]>()
	const allowedKinds = new Set<string>(kinds)
	const files = await sortedGlob(stagingDir, "kind=*/country=*/part-*.parquet", { onlyFiles: true })

	for (const absolutePath of files) {
		const match = PARTITION_PATTERN.exec(absolutePath)

		if (!match) continue

		const kind = match[1] as StagingKind
		const country = match[2]!.toLowerCase()
		const filename = match[3]!

		if (!allowedKinds.has(kind)) continue

		if (countryFilter && !countryFilter.has(country)) continue

		const entry: PartitionFile = {
			kind,
			country,
			filename,
			sourcePath: absolutePath,
		}

		const list = byCountry.get(country)

		if (list) {
			list.push(entry)
		} else {
			byCountry.set(country, [entry])
		}
	}

	return byCountry
}

function evaluatePlaceConcordance(
	row: readonly unknown[],
	concordances: WOFConcordanceMaps,
	concordanceCounter: ConcordanceCounter
): { concordedID: number | null; concordanceBasis: string | null } {
	const wikidata = typeof row[3] === "string" ? row[3] : null
	const tagsJSON = typeof row[4] === "string" ? row[4] : null
	const match = concordPlaceTags(wikidata, tagsJSON, concordances)

	concordanceCounter.placeRows++

	if (match.hasWikidataTag) {
		concordanceCounter.withWikidataTag++
	}

	if (match.hasINSEETag) {
		concordanceCounter.withINSEETag++
	}

	if (match.wofID === null || match.basis === null) {
		return { concordedID: null, concordanceBasis: null }
	}

	concordanceCounter.matchedTotal++

	if (match.basis === "wikidata") {
		concordanceCounter.matchedWikidata++
	} else {
		concordanceCounter.matchedINSEE++
	}

	return { concordedID: match.wofID, concordanceBasis: match.basis }
}

async function enrichPartFile(
	db: DuckDBConnection,
	part: PartitionFile,
	outDir: string,
	placeGrid: PlaceGrid | null,
	concordances: WOFConcordanceMaps,
	basisCounters: readonly BasisCounter[],
	concordanceCounter: ConcordanceCounter
): Promise<void> {
	const escapedSource = escapeSQLString(part.sourcePath)
	const latCol = part.kind === "road" ? "mid_lat" : "lat"
	const lonCol = part.kind === "road" ? "mid_lon" : "lon"
	const isPlace = part.kind === "place"

	const selectSQL = isPlace
		? `SELECT row_number() OVER () - 1 AS __row_idx, ${latCol} AS __lat, ${lonCol} AS __lon, wikidata, tags_json FROM read_parquet('${escapedSource}')`
		: `SELECT row_number() OVER () - 1 AS __row_idx, ${latCol} AS __lat, ${lonCol} AS __lon FROM read_parquet('${escapedSource}')`

	await db.run("DROP TABLE IF EXISTS __wof_assign")

	await db.run(
		"CREATE TEMP TABLE __wof_assign (__row_idx BIGINT, wof_ids_json VARCHAR, wof_basis VARCHAR, concorded_wof_id BIGINT, concordance_basis VARCHAR)"
	)

	const appender = await db.createAppender("__wof_assign")

	try {
		const stream = await db.stream(selectSQL)

		while (true) {
			const chunk = await stream.fetchChunk()

			if (!chunk || chunk.rowCount === 0) break

			const rows = chunk.getRows()

			for (const row of rows) {
				const rowIdx = BigInt(row[0] as number | bigint)
				const lat = Number(row[1])
				const lon = Number(row[2])

				const assigned =
					placeGrid && Number.isFinite(lat) && Number.isFinite(lon)
						? placeGrid.assign(lat, lon)
						: { places: [], ids: [], basis: "none" as const }

				for (const counter of basisCounters) {
					recordBasis(counter, assigned.basis)
				}

				const { concordedID, concordanceBasis } = isPlace
					? evaluatePlaceConcordance(row, concordances, concordanceCounter)
					: { concordedID: null, concordanceBasis: null }

				appender.appendBigInt(rowIdx)
				appender.appendVarchar(`[${assigned.ids.join(",")}]`)
				appender.appendVarchar(assigned.basis)

				if (concordedID !== null) {
					appender.appendBigInt(BigInt(concordedID))
				} else {
					appender.appendNull()
				}

				if (concordanceBasis !== null) {
					appender.appendVarchar(concordanceBasis)
				} else {
					appender.appendNull()
				}

				appender.endRow()
			}
		}

		appender.flushSync()
	} finally {
		appender.closeSync()
	}

	const partDir = PathBuilder.from(outDir)(`kind=${part.kind}`)(`country=${part.country}`)

	await makeDirectories(partDir)

	const destination = partDir(part.filename).toString()
	const staged = stagingSiblingPath(destination)
	const escapedStaged = escapeSQLString(staged)

	try {
		await db.run(
			`COPY (
				SELECT s.* EXCLUDE (__row_idx),
					CAST(a.wof_ids_json AS BIGINT[]) AS wof_ids,
					a.wof_basis,
					a.concorded_wof_id,
					a.concordance_basis
				FROM (SELECT *, row_number() OVER () - 1 AS __row_idx FROM read_parquet('${escapedSource}')) s
				JOIN __wof_assign a ON s.__row_idx = a.__row_idx
				ORDER BY s.__row_idx
			) TO '${escapedStaged}' (FORMAT PARQUET, COMPRESSION ZSTD, COMPRESSION_LEVEL 3, ROW_GROUP_SIZE 65536)`
		)

		await replaceFileAtomically(staged, destination)
	} catch (error) {
		await removePathIfPresent(staged)

		throw error
	} finally {
		await db.run("DROP TABLE IF EXISTS __wof_assign")
	}
}

/**
 * Runs the unified Who's On First place-assignment and concordance pass over every
 * staged Parquet partition and writes `wof-assignment-manifest.json`.
 */
export async function assignWOFToStaging(options: AssignWOFOptions): Promise<WOFAssignmentManifest> {
	const stagingDir = PathBuilder.from(options.stagingDir).toString()
	const outDir = PathBuilder.from(options.outDir).toString()
	const candidatePath = PathBuilder.from(options.candidatePath ?? wofDatabasePath("candidate.db")).toString()
	const boundariesPath = options.boundariesPath != null ? PathBuilder.from(options.boundariesPath).toString() : null
	const adminPath = options.adminPath != null ? PathBuilder.from(options.adminPath).toString() : null
	const kinds = options.kinds ?? STAGING_KINDS

	const countryFilter = options.countries
		? new Set(options.countries.map((code) => code.trim().toLowerCase()).filter((code) => code.length))
		: null

	const partitionsByCountry = await discoverPartitions(stagingDir, kinds, countryFilter)

	await makeDirectories(outDir)

	const memoryLimitBytes = options.duckdb?.memoryLimitBytes ?? (await defaultDuckDBMemoryLimitBytes())

	const concordances = loadWOFConcordances({
		candidatePath,
		adminPath: adminPath ?? undefined,
	})

	const totalBasis = createBasisCounter()
	const byKindCounters = new Map<StagingKind, BasisCounter>(STAGING_KINDS.map((kind) => [kind, createBasisCounter()]))
	const concordanceTotals = createConcordanceCounter()
	const byCountrySummary: Record<string, CountryWOFAssignmentSummary> = {}

	{
		using db = await openDuckDB({
			...options.duckdb,
			memoryLimitBytes,
		})

		const sortedCountries = [...partitionsByCountry.keys()].toSorted()

		for (let countryIndex = 0; countryIndex < sortedCountries.length; countryIndex++) {
			const country = sortedCountries[countryIndex]!
			const parts = partitionsByCountry.get(country)!
			const isKnownCountry = country !== UNKNOWN_COUNTRY_PARTITION && /^[a-z]{2}$/.test(country)

			const placeGrid = isKnownCountry
				? readPlaceGrid({
						candidatePath,
						boundariesPath: boundariesPath ?? undefined,
						countries: [country.toUpperCase()],
					})
				: null

			const countryBasis = createBasisCounter()
			const countryKindCounters = new Map<StagingKind, BasisCounter>()
			const countryConcordance = createConcordanceCounter()

			for (const part of parts) {
				let countryKind = countryKindCounters.get(part.kind)

				if (!countryKind) {
					countryKind = createBasisCounter()
					countryKindCounters.set(part.kind, countryKind)
				}

				const kindCounter = byKindCounters.get(part.kind)!

				await enrichPartFile(
					db,
					part,
					outDir,
					placeGrid,
					concordances,
					[totalBasis, kindCounter, countryBasis, countryKind],
					countryConcordance
				)
			}

			addConcordance(concordanceTotals, countryConcordance)

			const countryByKind: Record<string, WOFBasisCounts> = {}

			for (const kind of STAGING_KINDS) {
				const counter = countryKindCounters.get(kind)

				if (counter && counter.rows > 0) {
					countryByKind[kind] = summarizeBasisCounts(counter)
				}
			}

			const summary: CountryWOFAssignmentSummary = {
				...summarizeBasisCounts(countryBasis),
				placesLoaded: placeGrid?.places ?? 0,
				placesWithBoundary: placeGrid?.placesWithBoundary ?? 0,
				byKind: countryByKind,
				concordance: summarizeConcordanceCounts(countryConcordance),
			}

			byCountrySummary[country] = summary

			options.onCountryProgress?.({
				country,
				index: countryIndex + 1,
				total: sortedCountries.length,
				summary,
			})
		}
	}

	const byKindSummary: Record<string, WOFBasisCounts> = {}

	for (const kind of STAGING_KINDS) {
		byKindSummary[kind] = summarizeBasisCounts(byKindCounters.get(kind)!)
	}

	const maxBoundaryDropPP = options.maxBoundaryDropPP ?? 1
	const minRegressionRows = options.minRegressionRows ?? DEFAULT_MIN_REGRESSION_ROWS
	let regressions: ReturnType<typeof checkBoundaryRegressions> = []

	if (options.previousManifestPath != null) {
		const previous = await readWOFAssignmentManifest(options.previousManifestPath)

		regressions = checkBoundaryRegressions(
			previous,
			{ byCountry: byCountrySummary },
			maxBoundaryDropPP,
			minRegressionRows
		)

		if (regressions.length) {
			throw new BoundaryRegressionError(regressions, maxBoundaryDropPP)
		}
	}

	if (stagingDir !== outDir) {
		const sourceStagingManifest = PathBuilder.from(stagingDir)("staging-manifest.json")

		if (await pathExists(sourceStagingManifest)) {
			await copyFileTo(sourceStagingManifest, PathBuilder.from(outDir)("staging-manifest.json"))
		}
	}

	const manifest: WOFAssignmentManifest = {
		schemaVersion: 1,
		generatedAt: options.generatedAt ?? new Date().toISOString(),
		stagingDir,
		outDir,
		candidatePath,
		boundariesPath,
		adminPath,
		duckdbMemoryLimitBytes: memoryLimitBytes,
		totals: summarizeBasisCounts(totalBasis),
		byKind: byKindSummary,
		byCountry: byCountrySummary,
		concordanceTotals: summarizeConcordanceCounts(concordanceTotals),
		regressionCheck: {
			previousManifestPath:
				options.previousManifestPath != null ? PathBuilder.from(options.previousManifestPath).toString() : null,
			maxBoundaryDropPP: options.previousManifestPath != null ? maxBoundaryDropPP : null,
			minCountryRows: minRegressionRows,
			passed: regressions.length === 0,
			regressions,
		},
	}

	await writeWOFAssignmentManifest(outDir, manifest)

	return manifest
}

const WORLD_POLYGON_DATE_RE = /(\d{4}-\d{2}-\d{2})/u

function compareWorldPolygonCandidates(a: string, b: string): number {
	const dateA = WORLD_POLYGON_DATE_RE.exec(a)?.[1] ?? ""
	const dateB = WORLD_POLYGON_DATE_RE.exec(b)?.[1] ?? ""

	if (dateA !== dateB) return dateB.localeCompare(dateA)

	return b.localeCompare(a)
}

/**
 * Resolves the Who's On First polygon boundaries database for staging assignment.
 *
 * Checks `--boundaries`, `<wofDir>/wof-polygons.db`, then `<wofDir>/wof-polygons-world*.db`.
 * Throws instead of falling back to bbox-only containment unless `allowBboxOnly` is true.
 */
export async function resolveDefaultBoundariesPath(
	wofDir: PathBuilderLike,
	options: { explicitPath?: string; allowBboxOnly?: boolean } = {}
): Promise<string | undefined> {
	if (options.explicitPath) {
		if (!(await pathExists(options.explicitPath))) {
			throw new Error(`WOF boundaries database not found at explicit --boundaries path: ${options.explicitPath}`)
		}

		return options.explicitPath
	}

	const dir = PathBuilder.from(wofDir)
	const canonical = dir("wof-polygons.db")

	if (await pathExists(canonical)) {
		return canonical.toString()
	}

	if (await pathExists(dir)) {
		const worldMatches = (await sortedGlob(dir, "wof-polygons-world*.db", { onlyFiles: true })).toSorted(
			compareWorldPolygonCandidates
		)

		const latest = worldMatches[0]

		if (latest) {
			return dir(latest).toString()
		}
	}

	if (options.allowBboxOnly) {
		return undefined
	}

	throw new Error(
		`No Who's On First polygon database found under ${dir.toString()} ` +
			`(checked ${canonical.toString()} and ${dir("wof-polygons-world*.db").toString()}). ` +
			"Pass --boundaries <path> for polygon containment or --allow-bbox-only to run bbox fallback."
	)
}
