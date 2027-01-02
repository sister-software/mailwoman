// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The `custom-entity-aliases` local BYOD build recipe.
 *
 * Streams a customer CSV of private entities into a sealed private SQLite POI layer.
 * Defaults to `tier: "private"` and `LicenseRef-Customer-Private`.
 */

import { worldCountries } from "@mailwoman/codex/country/sets"
import {
	ArtifactFormat,
	type ArtifactSourceInput,
	type BuildInput,
	type BuildOutput,
	type BuildPlan,
	type BuildRecipe,
	BuildRecipeName,
	type BuildRequest,
	type BuiltArtifact,
	createLayerCoverageTable,
	createLayerManifestTable,
	LayerFreshnessPolicy,
	ServingRole,
	writeLayerCoverage,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { CoverageBasis, EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { assertAdmissibleLicenseExpression } from "@mailwoman/license/obligations"
import { LayerTier } from "@mailwoman/license/publication"
import { headerColumnIndex } from "@mailwoman/platform-node/fs/delimited"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { makeDirectories, removePathIfPresent } from "@mailwoman/platform-node/fs/writers"
import { pathToFileURL } from "@mailwoman/platform-node/module/file-url"
import { getCountryByAlpha2 } from "@mailwoman/registry/iso3166/records"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import {
	createPOIBrandIndex,
	createPOINameKeyIndex,
	createPOINameTable,
	createPOISearchFTS,
	createPOIStagingTables,
	createPOITable,
	POI_COLUMNS,
	POI_FTS_TABLE,
	POI_H3_RESOLUTION,
	POI_NAME_TABLE,
	type POIDatabase,
} from "@mailwoman/resolver-wof-sqlite/poi"
import { detectNameScript } from "@mailwoman/resolver-wof-sqlite/schema/name-variant"
import { isoDate } from "@mailwoman/sdk/values/time"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { applyBulkWritePragmas } from "@mailwoman/sqlite/pragmas"
import { sealDatabase } from "@mailwoman/sqlite/sealed/db"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import { basename, dirname, resolvePath } from "path-ts"
import { CSVSpliterator } from "spliterator"
import { z } from "zod"

import type { ColumnSelector } from "#data/build/csv-database"
import { DEFAULT_CUSTOMER_LICENSE } from "#data/build/custom-address-points"

/**
 * Policy identity recorded in the derivation block of `custom-entity-aliases` artifacts.
 *
 * @public
 */
export const CUSTOM_ENTITY_ALIASES_POLICY = { name: "custom/entity-aliases", version: 1 } as const

const CUSTOM_ENTITY_ALIASES_FILTER = "a CSV row with non-empty mapped name and finite WGS 84 lat/lon"

const COVERAGE_H3_RESOLUTION = 6
const CSV_INPUT_KEY = "local:csv"
const COLUMN_MAP_INPUT_KEY = "local:column-map"

/**
 * Explicit mapping from Mailwoman's private entity-alias fields to customer CSV header column names.
 *
 * @public
 */
export interface CustomEntityAliasesColumnMap {
	/**
	 * Column (or fallback columns) supplying the canonical entity, campus, franchise, or store name.
	 */
	name: ColumnSelector
	/**
	 * Column (or fallback columns) supplying WGS 84 latitude in decimal degrees.
	 */
	lat: ColumnSelector
	/**
	 * Column (or fallback columns) supplying WGS 84 longitude in decimal degrees.
	 */
	lon: ColumnSelector
	/**
	 * Optional column (or fallback columns) supplying pipe- or semicolon-delimited alternate names or codes.
	 */
	aliases?: ColumnSelector
	/**
	 * Optional column supplying a POI taxonomy category id.
	 */
	category?: ColumnSelector
	/**
	 * Optional column supplying a Wikidata brand QID (for example `Q38076`).
	 */
	brand_wikidata?: ColumnSelector
	/**
	 * Optional column supplying a street line for branch disambiguation.
	 */
	street?: ColumnSelector
	/**
	 * Optional column supplying the customer's stable record ID (for example store number or campus ID).
	 */
	source_record_id?: ColumnSelector
	/**
	 * Optional column supplying a numeric confidence in `(0, 1]` (defaults to `1`).
	 */
	confidence?: ColumnSelector
	/**
	 * Optional column supplying a BCP-47 language tag for aliases (defaults to `""`).
	 */
	language?: ColumnSelector
}

const nonEmptyColumnName = z.string().trim().min(1)
const columnSelectorSchema = z.union([nonEmptyColumnName, z.array(nonEmptyColumnName).min(1)])

const rawEntityAliasesColumnMapSchema = z
	.object({
		name: columnSelectorSchema,
		lat: columnSelectorSchema,
		lon: columnSelectorSchema,
		aliases: columnSelectorSchema.optional(),
		category: columnSelectorSchema.optional(),
		brand_wikidata: columnSelectorSchema.optional(),
		street: columnSelectorSchema.optional(),
		source_record_id: columnSelectorSchema.optional(),
		confidence: columnSelectorSchema.optional(),
		language: columnSelectorSchema.optional(),
	})
	.strict()

/**
 * Validates and normalizes a customer entity-aliases JSON column map.
 *
 * @throws When the input fails schema validation.
 * @public
 */
export function parseCustomEntityAliasesColumnMap(
	raw: unknown,
	sourceLabel = "entity-aliases column map"
): CustomEntityAliasesColumnMap {
	const parsed = rawEntityAliasesColumnMapSchema.safeParse(raw)

	if (!parsed.success) {
		const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)

		throw new Error(`invalid ${sourceLabel}: ${issues.join("; ")}`)
	}

	return parsed.data
}

/**
 * Row counts observed during a `custom-entity-aliases` CSV build.
 */
export interface CSVEntityAliasesBuildCounts {
	total: number
	written: number
	aliasesWritten: number
	badCoord: number
	missingName: number
}

/**
 * Inputs and provenance metadata for building one private SQLite entity-aliases database.
 */
export interface CSVEntityAliasesBuildOptions {
	country: string
	csvPath: string
	columnMap: CustomEntityAliasesColumnMap
	layerName: string
	source: string
	license: string
	attribution: string | null
	release: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	sourceSHA256: string
	sourceFilename: string
	sourceSnapshotDate: string | null
	transformations: readonly string[]
	output: string
	signal?: AbortSignal
	log?: (line: string) => void
}

function selectorColumns(selector: ColumnSelector | undefined): readonly string[] {
	if (!selector) return []

	return typeof selector === "string" ? [selector] : selector
}

function resolveIndices(
	label: string,
	selector: ColumnSelector | undefined,
	headerIndex: ReadonlyMap<string, number>,
	missing: string[]
): number[] {
	const columns = selectorColumns(selector)

	if (!columns.length) return []

	const present: number[] = []
	const absent: string[] = []

	for (const column of columns) {
		const idx = headerIndex.get(column)

		if (idx == null) {
			absent.push(column)
		} else {
			present.push(idx)
		}
	}

	if (absent.length) {
		missing.push(`${label} (${absent.join(", ")})`)
	}

	return present
}

function pickCell(row: readonly string[], indices: readonly number[]): string | null {
	for (const index of indices) {
		const raw = row[index]?.trim()

		if (raw) return raw
	}

	return null
}

function parseFiniteCoordinate(raw: string | null, min: number, max: number): number | null {
	if (!raw) return null

	const parsed = Number(raw)

	return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null
}

function splitAliases(raw: string | null): string[] {
	if (!raw) return []

	return raw
		.split(/[|;]/u)
		.map((part) => part.trim())
		.filter((part) => part.length > 0)
}

function sanitizeSourceSegment(value: string): string {
	return (
		value
			.trim()
			.toLowerCase()
			.replaceAll(/[^a-z0-9._-]+/g, "-")
			.replaceAll(/^-+|-+$/g, "") || "custom-entity-aliases"
	)
}

function sourceInputOf(input: {
	input: BuildInput
	release: string | null
	sha256: string
	md5: string | null
}): ArtifactSourceInput {
	return {
		publisher: input.input.publisher,
		release: input.release,
		url: null,
		sha256: input.sha256,
		md5: input.md5,
	}
}

/**
 * Streams a customer CSV file into a sealed private SQLite entity-aliases database.
 * The output conforms to {@link POIDatabase}.
 *
 * @public
 */
export async function buildCSVEntityAliasesDatabase(
	options: CSVEntityAliasesBuildOptions
): Promise<CSVEntityAliasesBuildCounts> {
	const log = options.log ?? (() => {})
	const countryUpper = options.country.trim().toUpperCase()

	assertAdmissibleLicenseExpression(options.license, `${options.layerName} license`)

	const counts: CSVEntityAliasesBuildCounts = {
		total: 0,
		written: 0,
		aliasesWritten: 0,
		badCoord: 0,
		missingName: 0,
	}

	log(`building ${options.layerName} (${countryUpper}) from ${options.csvPath}`)

	await makeDirectories(dirname(options.output))
	await removePathIfPresent(options.output)

	const categoryCodes = new Map<string, number>()
	const coverage = new Map<number, number>()

	const categoryIDOf = (category: string | null): number => {
		if (!category) return 0

		let id = categoryCodes.get(category)

		if (!id) {
			id = categoryCodes.size + 1
			categoryCodes.set(category, id)
		}

		return id
	}

	{
		using kdb = new DatabaseClient<POIDatabase>(options.output)

		applyBulkWritePragmas(kdb, { pageSize: 8192 })

		await createPOIStagingTables(kdb)
		await createPOINameTable(kdb)
		await createLayerManifestTable(kdb)
		await createLayerCoverageTable(kdb)

		const insStage = kdb.prepare(`INSERT INTO poi_stage VALUES (${POI_COLUMNS.map(() => "?").join(", ")})`)

		const insAltName = kdb.prepare(
			`INSERT OR IGNORE INTO ${POI_NAME_TABLE} (name_key, h3_cell, category_id, neg_rank, rowid_key, name, language, script, kind, attestation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)

		let headerResolved = false
		let nameCols: number[] = []
		let latCols: number[] = []
		let lonCols: number[] = []
		let aliasesCols: number[] = []
		let categoryCols: number[] = []
		let brandCols: number[] = []
		let streetCols: number[] = []
		let recordIDCols: number[] = []
		let confidenceCols: number[] = []
		let languageCols: number[] = []
		let rowidKey = 0

		kdb.exec("BEGIN")

		for await (const rawRow of CSVSpliterator.fromAsync<string[]>(options.csvPath, { header: false })) {
			options.signal?.throwIfAborted()

			if (!headerResolved) {
				const cleanedHeader = rawRow.map((cell, index) =>
					index === 0 ? cell.replace(/^\uFEFF/, "").trim() : cell.trim()
				)

				const headerIndex = headerColumnIndex(options.csvPath, cleanedHeader)
				const missing: string[] = []

				nameCols = resolveIndices("name", options.columnMap.name, headerIndex, missing)
				latCols = resolveIndices("lat", options.columnMap.lat, headerIndex, missing)
				lonCols = resolveIndices("lon", options.columnMap.lon, headerIndex, missing)
				aliasesCols = resolveIndices("aliases", options.columnMap.aliases, headerIndex, missing)
				categoryCols = resolveIndices("category", options.columnMap.category, headerIndex, missing)
				brandCols = resolveIndices("brand_wikidata", options.columnMap.brand_wikidata, headerIndex, missing)
				streetCols = resolveIndices("street", options.columnMap.street, headerIndex, missing)
				recordIDCols = resolveIndices("source_record_id", options.columnMap.source_record_id, headerIndex, missing)
				confidenceCols = resolveIndices("confidence", options.columnMap.confidence, headerIndex, missing)
				languageCols = resolveIndices("language", options.columnMap.language, headerIndex, missing)

				if (missing.length) {
					kdb.exec("ROLLBACK")
					throw new Error(
						`${options.csvPath}: missing mapped CSV column(s): ${missing.join(", ")}. ` +
							`Observed header columns: ${cleanedHeader.join(", ")}`
					)
				}

				headerResolved = true

				continue
			}

			if (rawRow.every((cell) => !cell.trim())) continue

			counts.total++

			const lat = parseFiniteCoordinate(pickCell(rawRow, latCols), -90, 90)
			const lon = parseFiniteCoordinate(pickCell(rawRow, lonCols), -180, 180)

			if (lat == null || lon == null) {
				counts.badCoord++

				continue
			}

			const name = pickCell(rawRow, nameCols)
			const nameKey = name ? normalizeLocalityForKey(name) : null

			if (!name || !nameKey) {
				counts.missingName++

				continue
			}

			const rawConfidence = pickCell(rawRow, confidenceCols)
			const parsedConfidence = rawConfidence != null ? Number(rawConfidence) : 1

			const confidence =
				Number.isFinite(parsedConfidence) && parsedConfidence > 0 && parsedConfidence <= 1 ? parsedConfidence : 1

			const fullCell = latLngToCell(lat, lon, POI_H3_RESOLUTION)
			const h3Cell = shortCellToInt(fullCell)
			const catID = categoryIDOf(pickCell(rawRow, categoryCols))
			const negRank = -Math.log10(confidence + 1e-6)
			const brandWikidata = pickCell(rawRow, brandCols)
			const street = pickCell(rawRow, streetCols)
			const sourceRecordID = pickCell(rawRow, recordIDCols) ?? `row-${counts.total}`
			const language = pickCell(rawRow, languageCols) ?? ""

			rowidKey++

			insStage.run(
				h3Cell,
				catID,
				negRank,
				rowidKey,
				name,
				nameKey,
				brandWikidata,
				lat,
				lon,
				countryUpper,
				confidence,
				sourceRecordID,
				street
			)

			const seenAliasKeys = new Set<string>([nameKey])

			for (const alias of splitAliases(pickCell(rawRow, aliasesCols))) {
				const aliasKey = normalizeLocalityForKey(alias)

				if (!aliasKey || seenAliasKeys.has(aliasKey)) continue
				seenAliasKeys.add(aliasKey)

				insAltName.run(
					aliasKey,
					h3Cell,
					catID,
					negRank,
					rowidKey,
					alias,
					language,
					detectNameScript(alias, language) ?? "",
					NameKind.Variant,
					EpistemicStatus.Designated
				)

				counts.aliasesWritten++
			}

			counts.written++

			const coverageCell = shortCellToInt(cellToParent(fullCell, COVERAGE_H3_RESOLUTION))

			coverage.set(coverageCell, (coverage.get(coverageCell) ?? 0) + 1)
		}

		kdb.exec("COMMIT")

		if (!headerResolved) {
			throw new Error(`${options.csvPath}: CSV file is empty and contains no header row`)
		}

		if (categoryCodes.size) {
			const insCategory = kdb.prepare("INSERT INTO poi_category_codes (id, category) VALUES (?, ?)")

			kdb.exec("BEGIN")

			for (const [category, id] of categoryCodes) {
				insCategory.run(id, category)
			}

			kdb.exec("COMMIT")
		}

		await createPOITable(kdb)
		const cols = POI_COLUMNS.join(", ")

		kdb.exec(
			`INSERT INTO poi (${cols}) SELECT ${cols} FROM poi_stage ORDER BY h3_cell, category_id, neg_rank, rowid_key;`
		)

		await kdb.schema.dropTable("poi_stage").execute()

		if (!counts.aliasesWritten) {
			await kdb.schema.dropTable(POI_NAME_TABLE).execute()
		}

		await createPOINameKeyIndex(kdb)
		await createPOIBrandIndex(kdb)

		createPOISearchFTS(kdb)

		kdb.exec(
			`INSERT INTO ${POI_FTS_TABLE} (name, name_key, h3_cell) SELECT name, name_key, h3_cell FROM poi WHERE name IS NOT NULL;`
		)

		if (counts.aliasesWritten) {
			kdb.exec(
				`INSERT INTO ${POI_FTS_TABLE} (name, name_key, h3_cell) SELECT name, name_key, h3_cell FROM ${POI_NAME_TABLE};`
			)
		}

		await writeLayerManifest(kdb, {
			name: options.layerName,
			version: options.release,
			schemaVersion: 1,
			tier: LayerTier.Private,
			license: options.license,
			attribution: options.attribution,
			source: options.source,
			sourceVintage: options.release,
			buildCmd: options.buildCmd,
			buildSHA: options.buildSHA,
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { h3: { column: "h3_cell", resolution: POI_H3_RESOLUTION } },
			createdAt: options.createdAt,
			sourceRecords: { [options.source]: counts.written },
			sourceURL: null,
			sourceSHA256: options.sourceSHA256,
			sourceFilename: options.sourceFilename,
			sourceSnapshotDate: options.sourceSnapshotDate,
			transformations: [...options.transformations],
		})

		await writeLayerCoverage(
			kdb,
			[...coverage.entries()].map(([h3Cell, observedRows]) => ({
				h3Cell,
				completeness: 1,
				basis: CoverageBasis.SourcePresent,
				observedRows,
			}))
		)

		kdb.exec("ANALYZE")
		kdb.exec("VACUUM")
	}

	await sealDatabase(options.output)

	return counts
}

/**
 * Creates the code-only `custom-entity-aliases` local BYOD build recipe.
 *
 * Reads a customer CSV and `--column-map` JSON file, validates the license expression
 * (`LicenseRef-Customer-Private` by default), and builds one sealed private SQLite
 * entity-aliases database (`tier: "private"`, `role: "poi"`) per requested country.
 *
 * @public
 */
export function createCustomEntityAliasesRecipe(): BuildRecipe {
	const supportedCountries = [...worldCountries()].toSorted()

	const plan = (request: BuildRequest): BuildPlan => {
		const problems: string[] = []
		const inputs: BuildInput[] = []
		const outputs: BuildOutput[] = []

		if (!request.countries.length) {
			problems.push("the request names no country (pass --countries <CC>)")
		}

		const license = request.license?.trim() || DEFAULT_CUSTOMER_LICENSE

		try {
			assertAdmissibleLicenseExpression(license, "custom-entity-aliases --license")
		} catch (error) {
			problems.push((error as Error).message)
		}

		const inputPath = request.inputPath?.trim()
		const columnMapPath = request.columnMapPath?.trim()

		if (!inputPath) {
			problems.push("custom-entity-aliases requires --input <path> pointing to a local CSV file")
		}

		if (!columnMapPath) {
			problems.push("custom-entity-aliases requires --column-map <json-path> pointing to a column mapping file")
		}

		const firstCountry = request.countries[0]?.trim().toUpperCase() || "xx"
		const sourceID = request.sourceID?.trim() || `custom-entity-aliases:${firstCountry.toLowerCase()}`
		const sourceSegment = sanitizeSourceSegment(sourceID)

		if (inputPath) {
			const resolved = resolvePath(inputPath)

			inputs.push({
				key: CSV_INPUT_KEY,
				source: "custom",
				name: sourceSegment,
				publisher: sourceID,
				url: pathToFileURL(resolved).href,
				locate: null,
				md5Sidecar: false,
				fileName: basename(resolved),
				license,
				localPath: resolved,
			})
		}

		if (columnMapPath) {
			const resolved = resolvePath(columnMapPath)

			inputs.push({
				key: COLUMN_MAP_INPUT_KEY,
				source: "custom",
				name: `${sourceSegment}-column-map`,
				publisher: sourceID,
				url: pathToFileURL(resolved).href,
				locate: null,
				md5Sidecar: false,
				fileName: basename(resolved),
				license,
				localPath: resolved,
			})
		}

		const inputKeys = inputs.map((input) => input.key)

		for (const requested of request.countries) {
			const country = requested.trim().toUpperCase()

			if (!getCountryByAlpha2(country)) {
				problems.push(`${country} is not a valid ISO 3166-1 alpha-2 country code`)

				continue
			}

			outputs.push({
				country,
				role: ServingRole.POI,
				fileName: `custom-entity-aliases-${country.toLowerCase()}.db`,
				inputs: inputKeys,
				policy: { ...CUSTOM_ENTITY_ALIASES_POLICY },
				scope: { countries: [country], subdivisions: null },
			})
		}

		return {
			recipe: BuildRecipeName.CustomEntityAliases,
			request,
			inputs,
			outputs,
			problems,
		}
	}

	return {
		name: BuildRecipeName.CustomEntityAliases,
		countries: () => supportedCountries,
		plan,
		prerequisites: async () => [],
		async build(buildPlan, acquired, options) {
			const csvInput = acquired.get(CSV_INPUT_KEY)
			const mapInput = acquired.get(COLUMN_MAP_INPUT_KEY)

			if (!csvInput) throw new Error("custom-entity-aliases: local CSV input was not acquired")

			if (!mapInput) throw new Error("custom-entity-aliases: column map input was not acquired")

			const rawColumnMap = await readLocalJSONFile<unknown>(mapInput.path)
			const columnMap = parseCustomEntityAliasesColumnMap(rawColumnMap, mapInput.path)
			const license = buildPlan.request.license?.trim() || DEFAULT_CUSTOMER_LICENSE
			const built: BuiltArtifact[] = []

			for (const output of buildPlan.outputs) {
				options.signal?.throwIfAborted()

				const cc = output.country.toLowerCase()
				const source = buildPlan.request.sourceID?.trim() || `custom-entity-aliases:${cc}`
				const release = csvInput.release ?? isoDate(new Date(options.createdAt))
				const path = resolvePath(options.directory, output.fileName)

				options.onProgress?.(`building ${output.country} private entity aliases from ${csvInput.input.fileName}`)

				const counts = await buildCSVEntityAliasesDatabase({
					country: cc,
					csvPath: csvInput.path,
					columnMap,
					layerName: `custom-entity-aliases-${cc}`,
					source,
					license,
					attribution: null,
					release,
					createdAt: options.createdAt,
					buildSHA: options.builderSHA,
					buildCmd: `mailwoman data build ${BuildRecipeName.CustomEntityAliases} --countries ${output.country}`,
					sourceSHA256: csvInput.sha256,
					sourceFilename: csvInput.input.fileName,
					sourceSnapshotDate: csvInput.release,
					transformations: [
						`mapped entity-alias CSV columns with ${mapInput.input.fileName} (sha256 ${mapInput.sha256.slice(0, 12)})`,
					],
					output: path,
					...(options.signal ? { signal: options.signal } : {}),
					...(options.onProgress ? { log: options.onProgress } : {}),
				})

				built.push({
					output,
					path,
					manifest: {
						role: ServingRole.POI,
						format: ArtifactFormat.SQLite,
						schemaVersion: 1,
						normalization: null,
						scope: output.scope,
						observedCountries: counts.written ? [output.country] : [],
						coverageEvidence: true,
						sources: [sourceInputOf(csvInput)],
						recipe: BuildRecipeName.CustomEntityAliases,
						builderSHA: options.builderSHA,
						license,
						derivation: {
							policy: output.policy,
							clipping: null,
							filter: CUSTOM_ENTITY_ALIASES_FILTER,
							counts: { ...counts },
						},
					},
				})
			}

			return built
		},
	}
}
