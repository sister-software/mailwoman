// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Streams a customer-supplied CSV file into Mailwoman's SQLite address-point schema with
 *   H3 spine, street-scope index, external record IDs, and a private `layer_manifest`.
 *
 *   Zero remote files are fetched and zero external binaries are required.
 */

import { headerColumnIndex } from "@mailwoman/core/fs/delimited"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, removePath } from "@mailwoman/core/fs/writers"
import { LayerFreshnessPolicy, LayerTier, writeLayerManifest } from "@mailwoman/core/layers"
import { canonicalJSON } from "@mailwoman/core/values/json"
import { assertAdmissibleLicenseExpression } from "@mailwoman/license/obligations"
import { createAddressPointIndexes, createStreetScopeIndex } from "@mailwoman/resolver-wof-sqlite/address"
import {
	ADDRESS_POINT_H3_RESOLUTION,
	createExternalIDSpineAddressPointTables,
	createSpineAddressPointIndexes,
	EXTERNAL_ID_SPINE_ADDRESS_POINT_COLUMNS,
	type ExternalIDSpineAddressPointDatabase,
} from "@mailwoman/resolver-wof-sqlite/address/point/spine-schema"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { latLngToCell } from "@sister.software/h3"
import { dirname } from "path-ts"
import { CSVSpliterator } from "spliterator"
import { z } from "zod"

/**
 * One CSV column name, or an ordered fallback list of column names where the first non-empty cell wins.
 *
 * @public
 */
export type ColumnSelector = string | readonly string[]

/**
 * Explicit mapping from Mailwoman's address-point schema fields to customer CSV header column names.
 *
 * @public
 */
export interface CustomAddressPointsColumnMap {
	/**
	 * Column (or fallback columns) supplying the house number or building identifier.
	 */
	house_number: ColumnSelector
	/**
	 * Column (or fallback columns) supplying the thoroughfare or street name.
	 */
	street: ColumnSelector
	/**
	 * Column (or fallback columns) supplying WGS 84 latitude in decimal degrees.
	 */
	lat: ColumnSelector
	/**
	 * Column (or fallback columns) supplying WGS 84 longitude in decimal degrees.
	 */
	lon: ColumnSelector
	/**
	 * Optional column (or fallback columns) supplying sub-building, flat, or unit text.
	 */
	unit?: ColumnSelector
	/**
	 * Optional column (or fallback columns) supplying locality, town, or post town.
	 */
	locality?: ColumnSelector
	/**
	 * Optional column (or fallback columns) supplying region, county, or state.
	 */
	region?: ColumnSelector
	/**
	 * Optional column (or fallback columns) supplying postcode or ZIP Code.
	 */
	postcode?: ColumnSelector
	/**
	 * Optional column (or fallback columns) supplying the publisher canonical record ID (for example `UPRN`).
	 */
	source_record_id?: ColumnSelector
	/**
	 * Optional column (or fallback columns) supplying an administrative area code (for example `GSS_CODE`).
	 */
	admin_code?: ColumnSelector
	/**
	 * Optional map from structured external ID keys (such as `uprn`, `usrn`, `toid`) to CSV column names.
	 */
	external_ids?: Readonly<Record<string, string>>
}

const nonEmptyColumnName = z.string().trim().min(1)

const columnSelectorSchema = z.union([nonEmptyColumnName, z.array(nonEmptyColumnName).min(1)])

const rawColumnMapSchema = z
	.object({
		house_number: columnSelectorSchema,
		street: columnSelectorSchema,
		lat: columnSelectorSchema,
		lon: columnSelectorSchema,
		unit: columnSelectorSchema.optional(),
		locality: columnSelectorSchema.optional(),
		region: columnSelectorSchema.optional(),
		postcode: columnSelectorSchema.optional(),
		source_record_id: columnSelectorSchema.optional(),
		admin_code: columnSelectorSchema.optional(),
		external_ids: z.record(nonEmptyColumnName, nonEmptyColumnName).optional(),
		uprn: nonEmptyColumnName.optional(),
		usrn: nonEmptyColumnName.optional(),
		toid: nonEmptyColumnName.optional(),
	})
	.strict()

/**
 * Validates and normalizes a customer JSON column mapping.
 *
 * Accepts shorthand `uprn`, `usrn`, and `toid` keys beside `external_ids`
 * and merges them into `external_ids`.
 *
 * @throws When the input fails schema validation.
 * @public
 */
export function parseCustomAddressPointsColumnMap(
	raw: unknown,
	sourceLabel = "column map"
): CustomAddressPointsColumnMap {
	const parsed = rawColumnMapSchema.safeParse(raw)

	if (!parsed.success) {
		const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)

		throw new Error(`invalid ${sourceLabel}: ${issues.join("; ")}`)
	}

	const { uprn, usrn, toid, external_ids, ...core } = parsed.data

	const mergedExternalIDs: Record<string, string> = {
		...(uprn ? { uprn } : {}),
		...(usrn ? { usrn } : {}),
		...(toid ? { toid } : {}),
		...external_ids,
	}

	return {
		...core,
		...(Object.keys(mergedExternalIDs).length ? { external_ids: mergedExternalIDs } : {}),
	}
}

/**
 * Inputs and provenance metadata for building one local CSV address-point SQLite database.
 */
export interface CSVAddressPointsBuildOptions {
	/**
	 * Uppercase or lowercase ISO 3166-1 alpha-2 country code.
	 */
	country: string
	csvPath: string
	columnMap: CustomAddressPointsColumnMap
	/**
	 * When `true`, every column listed in `columnMap` (including optional fields)
	 * must appear in the CSV header.
	 *
	 * When `false`, required fields and `requiredColumns` must appear
	 * while absent optional columns read as `null`.
	 */
	strictOptionalColumns: boolean
	/**
	 * Additional CSV header column names that must be present (for example `["UPRN"]` for AddressBase Core).
	 */
	requiredColumns?: readonly string[]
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

/**
 * Row counts observed during a CSV address-point build.
 */
export interface CSVAddressPointsBuildCounts {
	total: number
	written: number
	badCoord: number
	missingAddress: number
}

function selectorColumns(selector: ColumnSelector | undefined): readonly string[] {
	if (!selector) return []

	return typeof selector === "string" ? [selector] : selector
}

function resolveSelectorIndices(
	label: string,
	selector: ColumnSelector | undefined,
	headerIndex: ReadonlyMap<string, number>,
	options: { required: boolean; strictOptional: boolean; missing: string[] }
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

	if (options.strictOptional && absent.length) {
		options.missing.push(`${label} (${absent.join(", ")})`)
	} else if (options.required && !present.length) {
		options.missing.push(`${label} (${columns.join(" or ")})`)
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

interface ResolvedCSVColumns {
	houseNumberCols: number[]
	streetCols: number[]
	latCols: number[]
	lonCols: number[]
	unitCols: number[]
	localityCols: number[]
	postcodeCols: number[]
	sourceRecordIDCols: number[]
	adminCodeCols: number[]
	externalIDCols: Array<{ key: string; index: number }>
}

function resolveCSVColumns(
	rawHeader: readonly string[],
	options: Pick<CSVAddressPointsBuildOptions, "csvPath" | "columnMap" | "strictOptionalColumns" | "requiredColumns">
): ResolvedCSVColumns {
	const cleanedHeader = rawHeader.map((cell, index) => (index === 0 ? cell.replace(/^\uFEFF/, "").trim() : cell.trim()))
	const headerIndex = headerColumnIndex(options.csvPath, cleanedHeader)
	const missing: string[] = []
	const strictOptional = options.strictOptionalColumns

	const houseNumberCols = resolveSelectorIndices("house_number", options.columnMap.house_number, headerIndex, {
		required: true,
		strictOptional,
		missing,
	})

	const streetCols = resolveSelectorIndices("street", options.columnMap.street, headerIndex, {
		required: true,
		strictOptional,
		missing,
	})

	const latCols = resolveSelectorIndices("lat", options.columnMap.lat, headerIndex, {
		required: true,
		strictOptional,
		missing,
	})

	const lonCols = resolveSelectorIndices("lon", options.columnMap.lon, headerIndex, {
		required: true,
		strictOptional,
		missing,
	})

	const unitCols = resolveSelectorIndices("unit", options.columnMap.unit, headerIndex, {
		required: false,
		strictOptional,
		missing,
	})

	const localityCols = resolveSelectorIndices("locality", options.columnMap.locality, headerIndex, {
		required: false,
		strictOptional,
		missing,
	})

	resolveSelectorIndices("region", options.columnMap.region, headerIndex, {
		required: false,
		strictOptional,
		missing,
	})

	const postcodeCols = resolveSelectorIndices("postcode", options.columnMap.postcode, headerIndex, {
		required: false,
		strictOptional,
		missing,
	})

	const sourceRecordIDCols = resolveSelectorIndices(
		"source_record_id",
		options.columnMap.source_record_id,
		headerIndex,
		{
			required: false,
			strictOptional,
			missing,
		}
	)

	const adminCodeCols = resolveSelectorIndices("admin_code", options.columnMap.admin_code, headerIndex, {
		required: false,
		strictOptional,
		missing,
	})

	for (const column of options.requiredColumns ?? []) {
		if (!headerIndex.has(column)) {
			missing.push(column)
		}
	}

	const externalIDCols: Array<{ key: string; index: number }> = []

	for (const [key, columnName] of Object.entries(options.columnMap.external_ids ?? {})) {
		const idx = headerIndex.get(columnName)

		if (idx != null) {
			externalIDCols.push({ key, index: idx })
		} else if (strictOptional) {
			missing.push(`external_ids.${key} (${columnName})`)
		}
	}

	if (missing.length) {
		throw new Error(
			`${options.csvPath}: missing mapped CSV column(s): ${missing.join(", ")}. ` +
				`Observed header columns: ${cleanedHeader.join(", ")}`
		)
	}

	return {
		houseNumberCols,
		streetCols,
		latCols,
		lonCols,
		unitCols,
		localityCols,
		postcodeCols,
		sourceRecordIDCols,
		adminCodeCols,
		externalIDCols,
	}
}

/**
 * Stream a customer CSV file into a sealed SQLite `address_point` database
 * with external IDs and `layer_manifest`.
 *
 * @throws When the license is inadmissible, the CSV is empty, mapped columns are
 * missing from the header, or `options.signal` aborts.
 * The output path keeps whatever it held before.
 */
export async function buildCSVAddressPointsDatabase(
	options: CSVAddressPointsBuildOptions
): Promise<CSVAddressPointsBuildCounts> {
	const log = options.log ?? (() => {})
	const country = options.country.trim().toLowerCase()
	const locale = streetLocaleForCountry(country)

	assertAdmissibleLicenseExpression(options.license, `${options.layerName} license`)

	const tmp = `${options.output}.tmp-${process.pid}`

	await makeDirectories(dirname(options.output))

	if (await pathExists(tmp)) {
		await removePath(tmp)
	}

	const counts: CSVAddressPointsBuildCounts = {
		total: 0,
		written: 0,
		badCoord: 0,
		missingAddress: 0,
	}

	try {
		using kdb = new DatabaseClient<ExternalIDSpineAddressPointDatabase>(tmp)
		kdb.exec("PRAGMA page_size=8192; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-2000000;")
		await createExternalIDSpineAddressPointTables(kdb)

		const insert = kdb.prepare(
			`INSERT INTO address_point VALUES (${EXTERNAL_ID_SPINE_ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`
		)

		const BATCH = 50_000
		let resolvedCols: ResolvedCSVColumns | null = null

		log(`building ${options.layerName} (${country.toUpperCase()}) from ${options.csvPath}`)

		kdb.exec("BEGIN")

		for await (const rawRow of CSVSpliterator.fromAsync<string[]>(options.csvPath, { header: false })) {
			options.signal?.throwIfAborted()

			if (!resolvedCols) {
				resolvedCols = resolveCSVColumns(rawRow, options)

				continue
			}

			if (rawRow.every((cell) => !cell.trim())) continue

			counts.total++

			const lat = parseFiniteCoordinate(pickCell(rawRow, resolvedCols.latCols), -90, 90)
			const lon = parseFiniteCoordinate(pickCell(rawRow, resolvedCols.lonCols), -180, 180)

			if (lat == null || lon == null) {
				counts.badCoord++

				continue
			}

			const streetRaw = pickCell(rawRow, resolvedCols.streetCols)
			const numberRaw = pickCell(rawRow, resolvedCols.houseNumberCols)

			if (!streetRaw || !numberRaw) {
				counts.missingAddress++

				continue
			}

			const streetNorm = normalizeStreetForKeyLocale(streetRaw, streetLocaleForSurface(streetRaw, locale))
			const number = normalizeHouseNumberForKey(numberRaw, locale)

			if (!streetNorm || !number) {
				counts.missingAddress++

				continue
			}

			const unit = pickCell(rawRow, resolvedCols.unitCols)
			const postcodeRaw = pickCell(rawRow, resolvedCols.postcodeCols)
			const postcode = postcodeRaw ? postcodeRaw.toUpperCase() : null
			const localityRaw = pickCell(rawRow, resolvedCols.localityCols)
			const localityNorm = localityRaw ? normalizeLocalityForKey(localityRaw) || null : null
			const adminCode = pickCell(rawRow, resolvedCols.adminCodeCols)
			const sourceRecordID = pickCell(rawRow, resolvedCols.sourceRecordIDCols)

			const externalIDEntries: Array<[string, string]> = []

			for (const { key, index } of resolvedCols.externalIDCols) {
				const value = rawRow[index]?.trim()

				if (value) {
					externalIDEntries.push([key, value])
				}
			}

			const externalIDsJSON = externalIDEntries.length ? canonicalJSON(Object.fromEntries(externalIDEntries)) : null
			const h3Cell = shortCellToInt(latLngToCell(lat, lon, ADDRESS_POINT_H3_RESOLUTION))

			insert.run(
				streetNorm,
				canonicalizeRouteKey(streetNorm),
				number,
				unit,
				postcode,
				localityNorm,
				streetRaw,
				lat,
				lon,
				options.source,
				options.release,
				adminCode,
				null,
				h3Cell,
				sourceRecordID,
				externalIDsJSON
			)

			counts.written++

			if (counts.written % BATCH === 0) {
				kdb.exec("COMMIT")
				kdb.exec("BEGIN")
			}
		}

		kdb.exec("COMMIT")

		if (!resolvedCols) {
			throw new Error(`${options.csvPath}: CSV file is empty and contains no header row`)
		}

		log("indexing…")

		await createAddressPointIndexes(kdb)
		await createSpineAddressPointIndexes(kdb)
		await createStreetScopeIndex(kdb, locale, { country })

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
			spineKeys: {
				h3: { column: "h3_cell", resolution: ADDRESS_POINT_H3_RESOLUTION },
				street: { column: "street_norm" },
			},
			createdAt: options.createdAt,
			sourceRecords: { [options.source]: counts.total },
			sourceURL: null,
			sourceSHA256: options.sourceSHA256,
			sourceFilename: options.sourceFilename,
			sourceSnapshotDate: options.sourceSnapshotDate,
			transformations: options.transformations,
		})

		kdb.exec("ANALYZE")
	} catch (error) {
		await removePath(tmp).catch(() => {})

		throw error
	}

	await swapDatabaseIntoPlace(tmp, options.output)
	await sealDatabase(options.output)

	return counts
}
