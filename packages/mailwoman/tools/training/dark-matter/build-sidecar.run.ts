// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact `DMSB1` binary dark-matter sidecar builder and
 * `(source, COALESCE(base_source_id, source_id))` coverage auditor.
 *
 * Joins corpus rows by direct identifier against local georeferenced registers, falls back
 * universally to labeled gold-span geographic resolution across WOF, GeoNames postal,
 * and national address DB centroids, and enriches matched coordinates with GHSL physical morphology.
 * Physical-morphology quantiles are normalized strictly within each country
 * so Western register density never biases targets.
 */

import { CoordinateProvenance } from "@mailwoman/corpus/registers"
import { type DuckDBConnection, openDuckDB } from "@mailwoman/duckdb"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { openWriteStream } from "@mailwoman/platform-node/fs/streams"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { once } from "@mailwoman/platform-node/utils/events"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import { dirname, type PathBuilderLike } from "path-ts"

import {
	type CoverageAccumulator,
	createCoverageAccumulator,
	type DarkMatterCoverageCheck,
	type DarkMatterGroupingCoverage,
	evaluateCoverageCheck,
	formatCoverageCheckError,
	type SupportTargetCoverageSummary,
} from "#tools/training/dark-matter/coverage-check"
import { CompactSignalBuffer } from "#tools/training/dark-matter/dmsb1"
import {
	type GoldSpanResolver,
	openGoldSpanResolver,
	warmGoldSpanGeonamesPostal,
} from "#tools/training/dark-matter/gold-span-resolver"
import { classifyDarkMatterProvenance } from "#tools/training/dark-matter/provenance"
import {
	directRegisterKind,
	extractDirectRegisterKey,
	type GHSLGridLookup,
	loadAllRegisterHits,
	loadGHSLGrid,
	quoteDuckDBValue,
	type RegisterKind,
	type RegisterPathOptions,
	resolveVolumePath,
} from "#tools/training/dark-matter/registers"
import { extractGoldSpansFromRow, type GoldSpanFields } from "#tools/training/dark-matter/span-extract"

/**
 * Coverage breakdown for one corpus source in the audit report.
 */
export interface SourceCoverageSummary {
	readonly source: string
	readonly provenance: CoordinateProvenance
	readonly totalRows: number
	readonly derivedRows: number
	readonly uniqueCanonicalIDs: number
	readonly joinedCanonicalIDs: number
	readonly directJoinedRows: number
	readonly goldSpanJoinedRows: number
	readonly joinedRows: number
	readonly joinableRowShare: number
	readonly joinChannel: string | null
}

/**
 * Full audit and build summary emitted by {@linkcode buildOrAuditDarkMatterSidecar}.
 */
export interface DarkMatterSidecarReport {
	readonly manifestPath: string
	readonly corpusVersion: string | null
	readonly auditOnly: boolean
	readonly outPath: string | null
	readonly totals: {
		readonly sources: number
		readonly totalRows: number
		readonly derivedRows: number
		readonly uniqueCanonicalPairs: number
		readonly joinedCanonicalPairs: number
		readonly joinedRows: number
		readonly rowCoverageShare: number
		readonly uniqueCoverageShare: number
		readonly recordsWritten: number
		readonly sidecarBytes: number
	}
	readonly registersUsed: readonly string[]
	readonly bySource: readonly SourceCoverageSummary[]
	readonly bySupportTarget: readonly SupportTargetCoverageSummary[]
	readonly byGrouping: DarkMatterGroupingCoverage
	readonly coverageCheck: DarkMatterCoverageCheck
}

/**
 * Input options for {@linkcode buildOrAuditDarkMatterSidecar}.
 */
export interface BuildSidecarOptions extends RegisterPathOptions {
	readonly manifestPath: PathBuilderLike
	readonly outPath?: PathBuilderLike | null
	readonly reportPath?: PathBuilderLike | null
	readonly auditOnly: boolean
	readonly sourceFilter?: ReadonlySet<string> | null
	readonly maxFiles?: number | null
	readonly allowCoverageGaps?: boolean
	readonly failOnCheck?: boolean
}

interface CorpusManifestJSON {
	readonly corpus_version?: string
	readonly files: ReadonlyArray<{ readonly path: string; readonly source: string; readonly rows?: number }>
}

interface MutableSourceStats {
	provenance: CoordinateProvenance
	totalRows: number
	derivedRows: number
	uniqueCanonicalIDs: number
	joinedCanonicalIDs: number
	directJoinedRows: number
	goldSpanJoinedRows: number
	joinedRows: number
	joinChannel: string | null
}

type HitRecorder = (
	source: string,
	canonicalID: string,
	country: string,
	lat: number,
	lon: number,
	population: number | null,
	rowCount: number,
	via: "direct" | "gold-span"
) => void

async function describeParquetColumns(conn: DuckDBConnection, filesSQL: string): Promise<ReadonlySet<string>> {
	const result = await conn.runAndReadAll(`DESCRIBE SELECT * FROM read_parquet(${filesSQL}, union_by_name = true)`)
	const cols = new Set<string>()

	for (const row of result.getRowObjectsJson()) {
		if (row.column_name != null) {
			cols.add(String(row.column_name))
		}
	}

	return cols
}

function asNumberArray(value: unknown): readonly number[] | null {
	if (Array.isArray(value)) return value as readonly number[]

	if (
		value != null &&
		typeof value === "object" &&
		"items" in value &&
		Array.isArray((value as { items: unknown }).items)
	) {
		return (value as { items: readonly number[] }).items
	}

	return null
}

function asStringArray(value: unknown): readonly string[] | null {
	if (Array.isArray(value)) return value as readonly string[]

	if (
		value != null &&
		typeof value === "object" &&
		"items" in value &&
		Array.isArray((value as { items: unknown }).items)
	) {
		return (value as { items: readonly string[] }).items
	}

	return null
}

function buildSourceScanSQL(
	targetFilesSQL: string,
	sourceWhereSQL: string,
	columns: ReadonlySet<string>,
	needsGroupBy: boolean
): string {
	const col = (name: string) => (columns.has(name) ? name : `NULL AS ${name}`)
	const agg = (name: string) => (columns.has(name) ? `ANY_VALUE(${name}) AS ${name}` : `NULL AS ${name}`)
	const countryExpr = columns.has("country") ? "country" : "'ZZ'"

	if (needsGroupBy) {
		return `
			SELECT
				source,
				COALESCE(NULLIF(base_source_id, ''), source_id) AS canonical_id,
				ANY_VALUE(${countryExpr}) AS country,
				${agg("register")},
				${agg("raw")},
				${agg("span_starts")},
				${agg("span_ends")},
				${agg("span_tags")},
				${agg("tokens")},
				${agg("labels")},
				COUNT(*)::BIGINT AS row_count
			FROM read_parquet(${targetFilesSQL}, union_by_name = true)
			WHERE ${sourceWhereSQL} AND COALESCE(NULLIF(base_source_id, ''), source_id) IS NOT NULL
			GROUP BY source, canonical_id
		`
	}

	return `
		SELECT
			source,
			COALESCE(NULLIF(base_source_id, ''), source_id) AS canonical_id,
			${countryExpr} AS country,
			${col("register")},
			${col("raw")},
			${col("span_starts")},
			${col("span_ends")},
			${col("span_tags")},
			${col("tokens")},
			${col("labels")},
			1::BIGINT AS row_count
		FROM read_parquet(${targetFilesSQL}, union_by_name = true)
		WHERE ${sourceWhereSQL} AND COALESCE(NULLIF(base_source_id, ''), source_id) IS NOT NULL
	`
}

/**
 * Maximum unique rows buffered per direct-register chunk so V8's Set ceiling stays safe.
 */
const MAX_DIRECT_REGISTER_CHUNK_ROWS = 12_000_000

async function processDirectRegisterSources(params: {
	readonly conn: DuckDBConnection
	readonly options: BuildSidecarOptions
	readonly filesSQL: string
	readonly allColumns: ReadonlySet<string>
	readonly filesByManifestSource: ReadonlyMap<string, readonly string[]>
	readonly perSource: ReadonlyMap<string, MutableSourceStats>
	readonly goldResolver: GoldSpanResolver
	readonly coverageAccumulator: CoverageAccumulator
	readonly registersUsedSet: Set<string>
	readonly recordResolvedHit: HitRecorder
}): Promise<void> {
	const directSources: Array<{ readonly source: string; readonly register: RegisterKind }> = []

	for (const [source, stats] of params.perSource.entries()) {
		if (stats.provenance === CoordinateProvenance.SyntheticNoCoords) continue

		const register = directRegisterKind(source)

		if (!register) continue

		directSources.push({ source, register })
	}

	const warmedPostalCountries = new Set<string>()

	for (const { source, register } of directSources) {
		const matchedFiles = params.filesByManifestSource.get(source) ?? []

		const targetFilesSQL = matchedFiles.length
			? `[${[...new Set(matchedFiles)].map(quoteDuckDBValue).join(",")}]`
			: params.filesSQL

		const targetColumns = matchedFiles.length
			? await describeParquetColumns(params.conn, targetFilesSQL)
			: params.allColumns

		const stats = params.perSource.get(source)!
		const needsGroupBy = stats.uniqueCanonicalIDs < stats.totalRows
		const sourceWhereSQL = `source = ${quoteDuckDBValue(source)}`

		interface DirectRowBucket {
			readonly canonicalID: string
			readonly lookupID: string | null
			readonly country: string
			readonly raw: string | null
			readonly goldSpans: GoldSpanFields
			readonly rowCount: number
		}

		let needed = new Set<string>()
		let neededCountries = new Set<string>()
		let regBuckets: DirectRowBucket[] = []

		const flushChunk = async (): Promise<void> => {
			if (!regBuckets.length) return

			const singleNeeded: Record<RegisterKind, Set<string>> = {
				wof: register === "wof" ? needed : new Set(),
				geonames: register === "geonames" ? needed : new Set(),
				landmarks: register === "landmarks" ? needed : new Set(),
				poi: register === "poi" ? needed : new Set(),
				structures: register === "structures" ? needed : new Set(),
				"address-register": register === "address-register" ? needed : new Set(),
			}

			const loaded = await loadAllRegisterHits(
				params.conn,
				{ ...params.options, ghslTablePath: null },
				singleNeeded,
				register === "address-register" ? neededCountries : undefined
			)

			for (const used of loaded.registersUsed) {
				params.registersUsedSet.add(used)
			}

			const regHits = loaded.hits[register]
			const missedCountries: string[] = []

			for (const bucket of regBuckets) {
				if (bucket.lookupID != null && regHits.has(bucket.lookupID)) continue

				if (bucket.goldSpans.postcode && !warmedPostalCountries.has(bucket.country)) {
					warmedPostalCountries.add(bucket.country)
					missedCountries.push(bucket.country)
				}
			}

			if (missedCountries.length) {
				await warmGoldSpanGeonamesPostal(params.goldResolver, missedCountries)
			}

			for (const bucket of regBuckets) {
				const directHit = bucket.lookupID != null ? regHits.get(bucket.lookupID) : undefined

				if (directHit) {
					params.recordResolvedHit(
						source,
						bucket.canonicalID,
						bucket.country,
						directHit.lat,
						directHit.lon,
						directHit.population,
						bucket.rowCount,
						"direct"
					)

					params.coverageAccumulator.observeRow(bucket.country, bucket.raw, bucket.rowCount, true)

					continue
				}

				const fallbackHit = params.goldResolver.resolve(bucket.goldSpans, stats.provenance)

				if (fallbackHit) {
					params.recordResolvedHit(
						source,
						bucket.canonicalID,
						bucket.country,
						fallbackHit.lat,
						fallbackHit.lon,
						fallbackHit.population,
						bucket.rowCount,
						"gold-span"
					)

					params.coverageAccumulator.observeRow(bucket.country, bucket.raw, bucket.rowCount, true)
				} else {
					params.coverageAccumulator.observeRow(bucket.country, bucket.raw, bucket.rowCount, false)
				}
			}

			needed = new Set<string>()
			neededCountries = new Set<string>()
			regBuckets = []
		}

		const stream = await params.conn.stream(
			buildSourceScanSQL(targetFilesSQL, sourceWhereSQL, targetColumns, needsGroupBy)
		)

		for await (const chunk of stream.yieldRowObjects()) {
			for (const row of chunk) {
				const canonicalID = String(row.canonical_id)
				const country = row.country == null ? "ZZ" : String(row.country).toUpperCase()
				const raw = row.raw == null ? null : String(row.raw)
				const key = extractDirectRegisterKey(source, canonicalID)
				const lookupID = key != null && key.register === register ? key.lookupID : null

				if (lookupID != null) {
					needed.add(lookupID)
					neededCountries.add(country)
				}

				const goldSpans = extractGoldSpansFromRow({
					country,
					raw,
					span_starts: asNumberArray(row.span_starts),
					span_ends: asNumberArray(row.span_ends),
					span_tags: asStringArray(row.span_tags),
					tokens: asStringArray(row.tokens),
					labels: asStringArray(row.labels),
				})

				regBuckets.push({
					canonicalID,
					lookupID,
					country,
					raw,
					goldSpans,
					rowCount: Number(row.row_count),
				})

				if (regBuckets.length >= MAX_DIRECT_REGISTER_CHUNK_ROWS) {
					await flushChunk()
				}
			}
		}

		await flushChunk()
	}
}

async function processGoldSpanSources(params: {
	readonly conn: DuckDBConnection
	readonly filesSQL: string
	readonly allColumns: ReadonlySet<string>
	readonly filesByManifestSource: ReadonlyMap<string, readonly string[]>
	readonly perSource: ReadonlyMap<string, MutableSourceStats>
	readonly goldResolver: GoldSpanResolver
	readonly coverageAccumulator: CoverageAccumulator
	readonly recordResolvedHit: HitRecorder
}): Promise<void> {
	const warmedPostalCountries = new Set<string>()

	for (const [source, stats] of params.perSource.entries()) {
		if (stats.provenance !== CoordinateProvenance.SyntheticNoCoords && directRegisterKind(source) != null) {
			continue
		}

		const matchedFiles = params.filesByManifestSource.get(source) ?? []
		const targetFilesSQL = matchedFiles.length ? `[${matchedFiles.map(quoteDuckDBValue).join(",")}]` : params.filesSQL

		const targetColumns = matchedFiles.length
			? await describeParquetColumns(params.conn, targetFilesSQL)
			: params.allColumns

		const needsGroupBy = stats.uniqueCanonicalIDs < stats.totalRows
		const sourceWhereSQL = `source = ${quoteDuckDBValue(source)}`

		if (stats.provenance === CoordinateProvenance.GoldSpanAdminPostcode) {
			const ccResult = await params.conn.runAndReadAll(
				`SELECT DISTINCT UPPER(country) AS cc FROM read_parquet(${targetFilesSQL}, union_by_name = true) WHERE ${sourceWhereSQL} AND country IS NOT NULL`
			)

			const newCountries: string[] = []

			for (const row of ccResult.getRowObjectsJson()) {
				const code = String(row.cc)

				if (code && !warmedPostalCountries.has(code)) {
					warmedPostalCountries.add(code)
					newCountries.push(code)
				}
			}

			if (newCountries.length) {
				await warmGoldSpanGeonamesPostal(params.goldResolver, newCountries)
			}
		}

		const stream = await params.conn.stream(
			buildSourceScanSQL(targetFilesSQL, sourceWhereSQL, targetColumns, needsGroupBy)
		)

		for await (const chunk of stream.yieldRowObjects()) {
			for (const row of chunk) {
				const canonicalID = String(row.canonical_id)
				const country = row.country == null ? "ZZ" : String(row.country).toUpperCase()
				const raw = row.raw == null ? null : String(row.raw)
				const rowCount = Number(row.row_count)

				if (stats.provenance === CoordinateProvenance.SyntheticNoCoords) {
					params.coverageAccumulator.observeRow(country, raw, rowCount, false)

					continue
				}

				const goldSpans = extractGoldSpansFromRow({
					country,
					raw,
					span_starts: asNumberArray(row.span_starts),
					span_ends: asNumberArray(row.span_ends),
					span_tags: asStringArray(row.span_tags),
					tokens: asStringArray(row.tokens),
					labels: asStringArray(row.labels),
				})

				const hit = params.goldResolver.resolve(goldSpans, stats.provenance)

				if (hit) {
					params.recordResolvedHit(
						source,
						canonicalID,
						country,
						hit.lat,
						hit.lon,
						hit.population,
						rowCount,
						"gold-span"
					)

					params.coverageAccumulator.observeRow(country, raw, rowCount, true)
				} else {
					params.coverageAccumulator.observeRow(country, raw, rowCount, false)
				}
			}
		}
	}
}

/**
 * Audits `(source, COALESCE(base_source_id, source_id))` coverage over a corpus `MANIFEST.json`
 * and optionally writes the sorted binary `DMSB1` dark-matter sidecar to `options.outPath`.
 */
export async function buildOrAuditDarkMatterSidecar(options: BuildSidecarOptions): Promise<DarkMatterSidecarReport> {
	const manifestPathStr = resolveVolumePath(options.manifestPath.toString())
	const manifest = await readLocalJSONFile<CorpusManifestJSON>(manifestPathStr)

	if (!options.auditOnly && !options.outPath) {
		throw new Error("--out <dark-matter.dmsb1> is required unless --audit-only is set")
	}

	let selectedFiles = manifest.files.filter((entry) => !options.sourceFilter || options.sourceFilter.has(entry.source))

	if (options.maxFiles != null && options.maxFiles > 0) {
		selectedFiles = selectedFiles.slice(0, options.maxFiles)
	}

	const parquetPaths: string[] = []
	const filesByManifestSource = new Map<string, string[]>()

	for (const entry of selectedFiles) {
		const resolved = resolveVolumePath(entry.path)

		if (!(await pathExists(resolved))) continue

		parquetPaths.push(resolved)
		const list = filesByManifestSource.get(entry.source) ?? []

		list.push(resolved)
		filesByManifestSource.set(entry.source, list)
	}

	if (!parquetPaths.length) {
		throw new Error(`no readable parquet files resolved from manifest ${manifestPathStr}`)
	}

	using conn = await openDuckDB()
	const filesSQL = `[${parquetPaths.map(quoteDuckDBValue).join(",")}]`
	const allColumns = await describeParquetColumns(conn, filesSQL)
	const registerSelect = allColumns.has("register") ? "ANY_VALUE(register) AS register" : "NULL AS register"

	const summaryResult = await conn.runAndReadAll(`
		SELECT
			source,
			${registerSelect},
			COUNT(*)::BIGINT AS total_rows,
			SUM(CASE WHEN base_source_id IS NOT NULL AND base_source_id <> '' THEN 1 ELSE 0 END)::BIGINT AS derived_rows,
			COUNT(DISTINCT COALESCE(NULLIF(base_source_id, ''), source_id))::BIGINT AS unique_canonical_ids
		FROM read_parquet(${filesSQL}, union_by_name = true)
		WHERE source IS NOT NULL AND COALESCE(NULLIF(base_source_id, ''), source_id) IS NOT NULL
		GROUP BY source
	`)

	const perSource = new Map<string, MutableSourceStats>()

	for (const row of summaryResult.getRowObjectsJson()) {
		const source = String(row.source)
		const sampleRegister = row.register == null ? null : String(row.register)
		const provenance = classifyDarkMatterProvenance(source, sampleRegister)
		const directKind = directRegisterKind(source)

		perSource.set(source, {
			provenance,
			totalRows: Number(row.total_rows),
			derivedRows: Number(row.derived_rows),
			uniqueCanonicalIDs: Number(row.unique_canonical_ids),
			joinedCanonicalIDs: 0,
			directJoinedRows: 0,
			goldSpanJoinedRows: 0,
			joinedRows: 0,
			joinChannel: directKind ?? (provenance === CoordinateProvenance.SyntheticNoCoords ? null : provenance),
		})
	}

	let ghslGrid: GHSLGridLookup = { get: () => undefined }
	const registersUsedSet = new Set<string>()

	if (options.ghslTablePath != null) {
		const p = resolveVolumePath(options.ghslTablePath.toString())

		if (await pathExists(p)) {
			ghslGrid = await loadGHSLGrid(conn, p)
			registersUsedSet.add(`ghsl:${p}`)
		}
	}

	using goldResolver = await openGoldSpanResolver({
		candidateDBPath: options.candidateDBPath,
		addressesDir: options.addressesDir,
		geonamesPostalDir: options.geonamesPostalDir,
	})

	const coverageAccumulator = createCoverageAccumulator()
	const signalBuffer = new CompactSignalBuffer()

	const recordResolvedHit: HitRecorder = (source, canonicalID, country, lat, lon, population, rowCount, via) => {
		const stats = perSource.get(source)

		if (stats) {
			stats.joinedCanonicalIDs += 1
			stats.joinedRows += rowCount

			if (via === "direct") {
				stats.directJoinedRows += rowCount
			} else {
				stats.goldSpanJoinedRows += rowCount
			}
		}

		if (!options.auditOnly) {
			const ghsl = ghslGrid.get(lat, lon)

			signalBuffer.push(
				source,
				canonicalID,
				country,
				lat,
				lon,
				ghsl?.smodClass ?? null,
				ghsl?.builtRatio ?? null,
				population
			)
		}
	}

	await processDirectRegisterSources({
		conn,
		options,
		filesSQL,
		allColumns,
		filesByManifestSource,
		perSource,
		goldResolver,
		coverageAccumulator,
		registersUsedSet,
		recordResolvedHit,
	})

	await processGoldSpanSources({
		conn,
		filesSQL,
		allColumns,
		filesByManifestSource,
		perSource,
		goldResolver,
		coverageAccumulator,
		recordResolvedHit,
	})

	for (const used of goldResolver.sourcesUsed()) {
		registersUsedSet.add(used)
	}

	const bySource: SourceCoverageSummary[] = [...perSource.entries()]
		.map(([source, s]) => ({ source, ...s, joinableRowShare: s.totalRows > 0 ? s.joinedRows / s.totalRows : 0 }))
		.toSorted((a, b) => b.totalRows - a.totalRows || a.source.localeCompare(b.source))

	const bySupportTarget = coverageAccumulator.summarizeSupportTargets()
	const byGrouping = coverageAccumulator.summarizeGroupings()
	const isFiltered = Boolean(options.sourceFilter?.size) || options.maxFiles != null

	const checkEnforced =
		(!options.auditOnly && !isFiltered && options.allowCoverageGaps !== true) || options.failOnCheck === true

	const coverageCheck = evaluateCoverageCheck({ bySource, bySupportTarget, enforced: checkEnforced })

	let recordsWritten = 0
	let sidecarBytes = 0
	let outPathStr: string | null = null

	if (!options.auditOnly && options.outPath != null && (!checkEnforced || coverageCheck.passed)) {
		outPathStr = resolveVolumePath(options.outPath.toString())
		await makeDirectories(dirname(outPathStr))
		const stream = openWriteStream(outPathStr)

		try {
			const written = await signalBuffer.writeDMSB1Chunks(async (chunk) => {
				if (!stream.write(chunk)) {
					await once(stream, "drain")
				}
			})

			stream.end()
			await once(stream, "finish")
			recordsWritten = written.recordCount
			sidecarBytes = written.byteLength
		} catch (error) {
			stream.destroy()
			throw error
		}
	}

	const totalRows = bySource.reduce((acc, s) => acc + s.totalRows, 0)
	const derivedRows = bySource.reduce((acc, s) => acc + s.derivedRows, 0)
	const uniqueCanonicalPairs = bySource.reduce((acc, s) => acc + s.uniqueCanonicalIDs, 0)
	const joinedCanonicalPairs = bySource.reduce((acc, s) => acc + s.joinedCanonicalIDs, 0)
	const joinedRows = bySource.reduce((acc, s) => acc + s.joinedRows, 0)

	const report: DarkMatterSidecarReport = {
		manifestPath: manifestPathStr,
		corpusVersion: manifest.corpus_version ?? null,
		auditOnly: options.auditOnly,
		outPath: outPathStr,
		totals: {
			sources: bySource.length,
			totalRows,
			derivedRows,
			uniqueCanonicalPairs,
			joinedCanonicalPairs,
			joinedRows,
			rowCoverageShare: totalRows > 0 ? joinedRows / totalRows : 0,
			uniqueCoverageShare: uniqueCanonicalPairs > 0 ? joinedCanonicalPairs / uniqueCanonicalPairs : 0,
			recordsWritten,
			sidecarBytes,
		},
		registersUsed: [...registersUsedSet],
		bySource,
		bySupportTarget,
		byGrouping,
		coverageCheck,
	}

	if (options.reportPath != null) {
		await writeLocalJSONFile(report, resolveVolumePath(options.reportPath.toString()))
	}

	if (checkEnforced && !coverageCheck.passed) {
		throw new Error(formatCoverageCheckError(coverageCheck))
	}

	return report
}

async function main(): Promise<void> {
	const { values } = parseArguments({
		options: {
			manifest: { type: "string" },
			out: { type: "string" },
			report: { type: "string" },
			"audit-only": { type: "boolean", default: false },
			"fail-on-check": { type: "boolean", default: false },
			"allow-coverage-gaps": { type: "boolean", default: false },
			"candidate-db": { type: "string" },
			"landmarks-db": { type: "string" },
			"poi-db": { type: "string" },
			"structures-db": { type: "string" },
			"ban-db": { type: "string" },
			"addresses-dir": { type: "string" },
			"geonames-dir": { type: "string" },
			"geonames-postal-dir": { type: "string" },
			"ghsl-table": { type: "string" },
			sources: { type: "string" },
			"source-filter": { type: "string" },
			"max-files": { type: "string" },
		},
	})

	if (!values.manifest) throw new Error("--manifest <MANIFEST.json> is required")

	const auditOnly = values["audit-only"] ?? false

	if (!auditOnly && !values.out) throw new Error("--out <dark-matter.dmsb1> is required unless --audit-only is passed")

	const rawSourceFilter = values["source-filter"] ?? values.sources

	const sourceFilter = rawSourceFilter
		? new Set(
				rawSourceFilter
					.split(",")
					.map((s) => s.trim())
					.filter((s) => s.length)
			)
		: null

	let maxFiles: number | null = null

	if (values["max-files"] != null) {
		const parsed = Number(values["max-files"])

		if (!Number.isSafeInteger(parsed) || parsed <= 0) {
			throw new TypeError(`--max-files must be a positive integer, got ${values["max-files"]}`)
		}

		maxFiles = parsed
	}

	const report = await buildOrAuditDarkMatterSidecar({
		manifestPath: values.manifest,
		outPath: values.out ?? null,
		reportPath: values.report ?? null,
		auditOnly,
		failOnCheck: values["fail-on-check"] ?? false,
		allowCoverageGaps: values["allow-coverage-gaps"] ?? false,
		candidateDBPath: values["candidate-db"] ?? `${dataRootPath()}/db/wof/candidate.db`,
		landmarksDBPath: values["landmarks-db"] ?? `${dataRootPath()}/db/poi/landmarks.db`,
		poiDBPath: values["poi-db"] ?? `${dataRootPath()}/db/poi/poi.db`,
		structuresDBPath: values["structures-db"] ?? `${dataRootPath()}/db/poi/structures.db`,
		banDBPath: values["ban-db"] ?? `${dataRootPath()}/db/ban/ban.db`,
		addressesDir: values["addresses-dir"] ?? `${dataRootPath()}/db/addresses`,
		geonamesDir: values["geonames-dir"] ?? `${dataRootPath()}/geonames`,
		geonamesPostalDir: values["geonames-postal-dir"] ?? `${dataRootPath()}/geonames-postal`,
		ghslTablePath: values["ghsl-table"] ?? null,
		sourceFilter,
		maxFiles,
	})

	console.log(prettyJSON(report))
}

if (import.meta.main) {
	await main()
}
