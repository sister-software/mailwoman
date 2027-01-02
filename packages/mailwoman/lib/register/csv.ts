// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lossless CSV-to-`detail.db` staging builder and header inference for register QA audits.
 *
 * Unlike `custom-address-points`, which drops invalid rows during serving-layer builds,
 * this module preserves every non-blank CSV row verbatim so {@linkcode validateAddressRegister}
 * counts missing text fields, non-numeric or missing coordinates, null-island `(0, 0)` rows,
 * out-of-range coordinates, stacked points, duplicates, and header leaks.
 */

import { createLayerManifestTable, LayerFreshnessPolicy, writeLayerManifest } from "@mailwoman/core/layers"
import type { AddressPointRecordName } from "@mailwoman/core/resolver"
import { LayerTier } from "@mailwoman/license/publication"
import { headerColumnIndex } from "@mailwoman/platform-node/fs/delimited"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories, removePath } from "@mailwoman/platform-node/fs/writers"
import { getCountryByAlpha2 } from "@mailwoman/registry/iso3166/records"
import {
	type AddressLookupDatabase,
	createAddressSourceTable,
} from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { isoDate } from "@mailwoman/sdk/values/time"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { applyBulkWritePragmas } from "@mailwoman/sqlite/pragmas"
import type { Kysely } from "kysely"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"
import { z } from "zod"

import type { ColumnSelector, CustomAddressPointsColumnMap } from "#data/build/csv-database"

/**
 * Recognized standard CSV header layouts inferred when `--column-map` is omitted.
 *
 * @public
 */
export const RegisterCSVPreset = {
	NAD: "nad",
	OpenAddresses: "openaddresses",
	OSAddressBaseCore: "os-addressbase-core",
	Generic: "generic",
} as const

/**
 * Union of recognized register CSV header presets.
 *
 * @public
 */
export type RegisterCSVPreset = (typeof RegisterCSVPreset)[keyof typeof RegisterCSVPreset]

/**
 * Column mapping for lossless CSV register audits.
 *
 * Extends {@linkcode CustomAddressPointsColumnMap} with optional register metadata fields.
 *
 * @public
 */
export interface RegisterCSVColumnMap extends CustomAddressPointsColumnMap {
	district?: ColumnSelector
	country?: ColumnSelector
	placement?: ColumnSelector
	authority?: ColumnSelector
	status?: ColumnSelector
	superseded_by?: ColumnSelector
}

/**
 * Result of inferring column mappings from a CSV header row.
 *
 * @public
 */
export interface InferredRegisterCSVColumnMap {
	preset: RegisterCSVPreset
	columnMap: RegisterCSVColumnMap
	defaultCountry: string | null
}

/**
 * Inputs for {@linkcode buildLosslessRegisterDetailDB}.
 *
 * @public
 */
export interface BuildLosslessRegisterDetailDBOptions {
	csvPath: PathBuilderLike
	detailDBPath: PathBuilderLike
	lookupDBPath?: PathBuilderLike | null
	columnMap?: RegisterCSVColumnMap | null
	country?: string | null
	license?: string | null
	createdAt?: string
}

/**
 * Result summary emitted by {@linkcode buildLosslessRegisterDetailDB}.
 *
 * @public
 */
export interface BuildLosslessRegisterDetailDBResult {
	csvPath: string
	detailDBPath: string
	lookupDBPath: string | null
	preset: RegisterCSVPreset | "custom"
	rowCount: number
	country: string | null
}

interface LosslessAddressDetailTable {
	address_id: number
	source_id: number
	source_record_id: string
	country: string
	number: string
	unit: string | null
	street_raw: string
	postcode: string | null
	names: string
	admin_code: string | null
	lat: number | null
	lon: number | null
	placement: string | null
	authority: string | null
	status: string | null
	superseded_by: string | null
}

interface LosslessAddressDetailDatabase {
	address: LosslessAddressDetailTable
}

const nonEmptyColumnName = z.string().trim().min(1)
const columnSelectorSchema = z.union([nonEmptyColumnName, z.array(nonEmptyColumnName).min(1)])

const rawRegisterColumnMapSchema = z
	.object({
		house_number: columnSelectorSchema,
		street: columnSelectorSchema,
		lat: columnSelectorSchema,
		lon: columnSelectorSchema,
		unit: columnSelectorSchema.optional(),
		locality: columnSelectorSchema.optional(),
		district: columnSelectorSchema.optional(),
		region: columnSelectorSchema.optional(),
		postcode: columnSelectorSchema.optional(),
		source_record_id: columnSelectorSchema.optional(),
		admin_code: columnSelectorSchema.optional(),
		country: columnSelectorSchema.optional(),
		placement: columnSelectorSchema.optional(),
		authority: columnSelectorSchema.optional(),
		status: columnSelectorSchema.optional(),
		superseded_by: columnSelectorSchema.optional(),
		external_ids: z.record(nonEmptyColumnName, nonEmptyColumnName).optional(),
		uprn: nonEmptyColumnName.optional(),
		usrn: nonEmptyColumnName.optional(),
		toid: nonEmptyColumnName.optional(),
	})
	.strict()

const NAD_STREET_COMPONENT_HEADERS = [
	"st_premod",
	"st_predir",
	"st_pretyp",
	"st_presep",
	"st_name",
	"st_postyp",
	"st_posdir",
	"st_posmod",
] as const

const NAD_NUMBER_COMPONENT_HEADERS = ["addnum_pre", "add_number", "addnum_suf"] as const

type OptionalColumnKey =
	| "unit"
	| "locality"
	| "district"
	| "region"
	| "postcode"
	| "source_record_id"
	| "admin_code"
	| "country"
	| "placement"
	| "authority"
	| "status"
	| "superseded_by"

const OPTIONAL_COLUMN_KEYS: readonly OptionalColumnKey[] = [
	"unit",
	"locality",
	"district",
	"region",
	"postcode",
	"source_record_id",
	"admin_code",
	"country",
	"placement",
	"authority",
	"status",
	"superseded_by",
]

type PresetCandidateMap = {
	house_number: readonly string[]
	street: readonly string[]
	lat: readonly string[]
	lon: readonly string[]
} & Partial<Record<OptionalColumnKey, readonly string[]>>

/**
 * Validates and normalizes a JSON column mapping for CSV register auditing.
 *
 * Accepts `custom-address-points` keys plus optional register metadata keys
 * (`district`, `country`, `placement`, `authority`, `status`, `superseded_by`).
 *
 * @throws When the input fails schema validation.
 * @public
 */
export function parseRegisterCSVColumnMap(raw: unknown, sourceLabel = "column map"): RegisterCSVColumnMap {
	const parsed = rawRegisterColumnMapSchema.safeParse(raw)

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

function cleanHeaderRow(rawHeader: readonly string[]): string[] {
	return rawHeader.map((cell, index) => (index === 0 ? cell.replace(/^\uFEFF/u, "").trim() : cell.trim()))
}

function buildLowercaseHeaderLookup(cleanedHeader: readonly string[]): Map<string, string> {
	const lookup = new Map<string, string>()

	for (const header of cleanedHeader) {
		const key = header.toLowerCase()

		if (!lookup.has(key)) {
			lookup.set(key, header)
		}
	}

	return lookup
}

function pickHeaders(
	lowerLookup: ReadonlyMap<string, string>,
	candidates: readonly string[]
): ColumnSelector | undefined {
	const matched: string[] = []

	for (const candidate of candidates) {
		const original = lowerLookup.get(candidate.toLowerCase())

		if (original) {
			matched.push(original)
		}
	}

	if (!matched.length) return undefined

	return matched.length === 1 ? matched[0] : matched
}

function buildPresetColumnMap(
	lowerLookup: ReadonlyMap<string, string>,
	spec: PresetCandidateMap
): { columnMap: RegisterCSVColumnMap | null; missingCore: string[] } {
	const houseNumber = pickHeaders(lowerLookup, spec.house_number)
	const street = pickHeaders(lowerLookup, spec.street)
	const lat = pickHeaders(lowerLookup, spec.lat)
	const lon = pickHeaders(lowerLookup, spec.lon)
	const missingCore: string[] = []

	if (!houseNumber) {
		missingCore.push("house_number")
	}

	if (!street) {
		missingCore.push("street")
	}

	if (!lat) {
		missingCore.push("lat")
	}

	if (!lon) {
		missingCore.push("lon")
	}

	if (missingCore.length || !houseNumber || !street || !lat || !lon) {
		return { columnMap: null, missingCore }
	}

	const columnMap: RegisterCSVColumnMap = {
		house_number: houseNumber,
		street,
		lat,
		lon,
	}

	for (const key of OPTIONAL_COLUMN_KEYS) {
		const candidates = spec[key]

		if (!candidates) continue

		const matched = pickHeaders(lowerLookup, candidates)

		if (matched) {
			columnMap[key] = matched
		}
	}

	return { missingCore: [], columnMap }
}

/**
 * Infers a {@linkcode RegisterCSVColumnMap} from standard CSV headers.
 *
 * Recognizes Ordnance Survey AddressBase Core, US DOT National Address Database (NAD),
 * OpenAddresses, and common generic snake-case column layouts case-insensitively.
 *
 * @throws When the header row can't map `house_number`, `street`, `lat`, and `lon`.
 * @public
 */
export function inferRegisterCSVColumnMap(
	rawHeader: readonly string[],
	sourceLabel = "CSV"
): InferredRegisterCSVColumnMap {
	const cleanedHeader = cleanHeaderRow(rawHeader)

	headerColumnIndex(sourceLabel, cleanedHeader)
	const lowerLookup = buildLowercaseHeaderLookup(cleanedHeader)

	// OS AddressBase Core headers.
	if (
		lowerLookup.has("street_name") &&
		(lowerLookup.has("building_number") || lowerLookup.has("building_name") || lowerLookup.has("uprn"))
	) {
		const matched = buildPresetColumnMap(lowerLookup, {
			house_number: ["BUILDING_NUMBER", "BUILDING_NAME"],
			street: ["STREET_NAME"],
			lat: ["LATITUDE"],
			lon: ["LONGITUDE"],
			unit: ["SUB_BUILDING"],
			locality: ["TOWN_NAME", "POST_TOWN", "LOCALITY"],
			postcode: ["POSTCODE"],
			source_record_id: ["UPRN"],
			admin_code: ["GSS_CODE"],
		})

		if (matched.columnMap) {
			return {
				preset: RegisterCSVPreset.OSAddressBaseCore,
				columnMap: matched.columnMap,
				// country-branch: OS AddressBase Core is Great Britain's schema.
				// Explicit `--country` or a `--column-map` file overrides this fallback.
				defaultCountry: "GB",
			}
		}
	}

	// US DOT National Address Database (NAD) / NENA NG911 headers.
	if (
		(lowerLookup.has("add_number") || lowerLookup.has("addno_full")) &&
		(lowerLookup.has("st_name") || lowerLookup.has("stnam_full"))
	) {
		const matched = buildPresetColumnMap(lowerLookup, {
			house_number: ["AddNo_Full", "Add_Number"],
			street: ["StNam_Full", "St_Name"],
			lat: ["Latitude", "Lat"],
			lon: ["Longitude", "Long", "Lon"],
			unit: ["SubAddress", "Unit", "Building", "Floor", "Room", "Seat"],
			locality: ["Inc_Muni", "Post_City", "Uninc_Comm", "Census_Plc", "Post_Comm"],
			district: ["County"],
			region: ["State"],
			postcode: ["Zip_Code", "Post_Code"],
			source_record_id: ["UUID", "OID_", "Site_NGUID"],
			country: ["Country"],
			placement: ["Placement"],
			authority: ["AddAuth"],
		})

		if (matched.columnMap) {
			return {
				preset: RegisterCSVPreset.NAD,
				columnMap: matched.columnMap,
				// country-branch: US DOT NAD / NENA NG911 is the US schema.
				// Explicit `--country` or a `--column-map` file overrides this fallback.
				defaultCountry: "US",
			}
		}
	}

	// OpenAddresses headers.
	if (lowerLookup.has("number") && lowerLookup.has("street") && lowerLookup.has("lon") && lowerLookup.has("lat")) {
		const matched = buildPresetColumnMap(lowerLookup, {
			house_number: ["NUMBER"],
			street: ["STREET"],
			lat: ["LAT"],
			lon: ["LON"],
			unit: ["UNIT"],
			locality: ["CITY"],
			district: ["DISTRICT"],
			region: ["REGION"],
			postcode: ["POSTCODE"],
			source_record_id: ["ID", "HASH"],
			country: ["COUNTRY"],
		})

		if (matched.columnMap) {
			return {
				preset: RegisterCSVPreset.OpenAddresses,
				columnMap: matched.columnMap,
				defaultCountry: null,
			}
		}
	}

	// Generic snake-case and common GIS headers.
	const generic = buildPresetColumnMap(lowerLookup, {
		house_number: ["house_number", "housenumber", "number", "building_number", "add_number", "addr_housenumber"],
		street: ["street_raw", "street", "street_name", "road", "thoroughfare", "nom_voie"],
		lat: ["lat", "latitude", "y"],
		lon: ["lon", "lng", "longitude", "long", "x"],
		unit: ["unit", "sub_building", "apartment", "flat", "suite"],
		locality: ["locality", "city", "town", "town_name", "post_town", "municipality", "nom_commune"],
		district: ["district", "county"],
		region: ["region", "state", "province"],
		postcode: ["postcode", "postal_code", "zip", "zip_code", "code_postal"],
		source_record_id: ["source_record_id", "record_id", "id", "uprn", "uuid"],
		admin_code: ["admin_code", "gss_code", "fips"],
		country: ["country", "country_code"],
		placement: ["placement", "position"],
		authority: ["authority", "source"],
		status: ["status", "lifecycle_status"],
		superseded_by: ["superseded_by"],
	})

	if (generic.columnMap) {
		return {
			preset: RegisterCSVPreset.Generic,
			columnMap: generic.columnMap,
			defaultCountry: null,
		}
	}

	throw new Error(
		`${sourceLabel}: could not infer CSV columns for ${generic.missingCore.join(", ")}. ` +
			`Observed header columns: ${cleanedHeader.join(", ")}. Pass --column-map <json-path> to map custom headers.`
	)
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

interface ResolvedLosslessColumns {
	preset: RegisterCSVPreset | "custom"
	defaultCountry: string | null
	cols: Record<"house_number" | "street" | "lat" | "lon" | OptionalColumnKey, number[]>
	nadFullStreetIndex: number | null
	nadStreetComponentIndices: number[]
	nadFullNumberIndex: number | null
	nadNumberComponentIndices: number[]
}

function resolveNADCompositeIndices(
	lowerLookup: ReadonlyMap<string, string>,
	headerIndex: ReadonlyMap<string, number>,
	fullNameKey: string,
	componentKeys: readonly string[]
): { fullIndex: number | null; componentIndices: number[] } {
	const fullHeader = lowerLookup.get(fullNameKey)
	const fullIndex = fullHeader ? (headerIndex.get(fullHeader) ?? null) : null
	const componentIndices: number[] = []

	for (const part of componentKeys) {
		const headerName = lowerLookup.get(part)
		const idx = headerName ? headerIndex.get(headerName) : undefined

		if (idx != null) {
			componentIndices.push(idx)
		}
	}

	return { fullIndex, componentIndices }
}

function resolveLosslessColumns(
	rawHeader: readonly string[],
	csvPath: string,
	explicitMap: RegisterCSVColumnMap | null | undefined
): ResolvedLosslessColumns {
	const cleanedHeader = cleanHeaderRow(rawHeader)
	const headerIndex = headerColumnIndex(csvPath, cleanedHeader)
	const lowerLookup = buildLowercaseHeaderLookup(cleanedHeader)

	let columnMap: RegisterCSVColumnMap
	let preset: RegisterCSVPreset | "custom"
	let defaultCountry: string | null = null

	if (explicitMap) {
		columnMap = explicitMap
		preset = "custom"
	} else {
		const inferred = inferRegisterCSVColumnMap(cleanedHeader, csvPath)

		columnMap = inferred.columnMap
		preset = inferred.preset
		defaultCountry = inferred.defaultCountry
	}

	const missing: string[] = []
	const strictOptional = explicitMap != null

	const resolve = (label: string, selector: ColumnSelector | undefined, required: boolean) =>
		resolveSelectorIndices(label, selector, headerIndex, { required, strictOptional, missing })

	const cols = {
		house_number: resolve("house_number", columnMap.house_number, true),
		street: resolve("street", columnMap.street, true),
		lat: resolve("lat", columnMap.lat, true),
		lon: resolve("lon", columnMap.lon, true),
		unit: resolve("unit", columnMap.unit, false),
		locality: resolve("locality", columnMap.locality, false),
		district: resolve("district", columnMap.district, false),
		region: resolve("region", columnMap.region, false),
		postcode: resolve("postcode", columnMap.postcode, false),
		source_record_id: resolve("source_record_id", columnMap.source_record_id, false),
		admin_code: resolve("admin_code", columnMap.admin_code, false),
		country: resolve("country", columnMap.country, false),
		placement: resolve("placement", columnMap.placement, false),
		authority: resolve("authority", columnMap.authority, false),
		status: resolve("status", columnMap.status, false),
		superseded_by: resolve("superseded_by", columnMap.superseded_by, false),
	}

	if (missing.length) {
		throw new Error(
			`${csvPath}: missing mapped CSV column(s): ${missing.join(", ")}. ` +
				`Observed header columns: ${cleanedHeader.join(", ")}`
		)
	}

	const nadStreet =
		preset === RegisterCSVPreset.NAD
			? resolveNADCompositeIndices(lowerLookup, headerIndex, "stnam_full", NAD_STREET_COMPONENT_HEADERS)
			: { fullIndex: null, componentIndices: [] }

	const nadNumber =
		preset === RegisterCSVPreset.NAD
			? resolveNADCompositeIndices(lowerLookup, headerIndex, "addno_full", NAD_NUMBER_COMPONENT_HEADERS)
			: { fullIndex: null, componentIndices: [] }

	return {
		preset,
		defaultCountry,
		cols,
		nadFullStreetIndex: nadStreet.fullIndex,
		nadStreetComponentIndices: nadStreet.componentIndices,
		nadFullNumberIndex: nadNumber.fullIndex,
		nadNumberComponentIndices: nadNumber.componentIndices,
	}
}

function pickCell(row: readonly string[], indices: readonly number[]): string | null {
	for (const index of indices) {
		const raw = row[index]?.trim()

		if (raw) return raw
	}

	return null
}

function pickCompositeOrCell(
	row: readonly string[],
	isNAD: boolean,
	fullIndex: number | null,
	componentIndices: readonly number[],
	fallbackIndices: readonly number[],
	separator: string
): string {
	if (isNAD) {
		if (fullIndex != null) {
			const full = row[fullIndex]?.trim()

			if (full) return full
		}

		if (componentIndices.length > 1) {
			const parts = componentIndices.map((index) => row[index]?.trim() ?? "").filter((part) => part.length > 0)

			if (parts.length) return parts.join(separator)
		}
	}

	return pickCell(row, fallbackIndices) ?? ""
}

/**
 * Parses one coordinate cell without dropping out-of-range or `(0, 0)` values.
 *
 * Returns `null` (stored as SQL `NULL`) only when the cell is absent, blank, or non-numeric.
 */
function parseLosslessCoordinate(raw: string | null): number | null {
	if (raw == null) return null

	const trimmed = raw.trim()

	if (!trimmed) return null

	const parsed = Number(trimmed)

	return Number.isFinite(parsed) ? parsed : null
}

/**
 * Creates the lossless `address` staging table with nullable `lat` and `lon` columns.
 *
 * Nullable `lat` and `lon` columns allow rows with missing or non-numeric CSV coordinates
 * to be stored as SQL `NULL` and counted by {@linkcode validateAddressRegister} as
 * `coordinates.nonFinite` rather than failing insertion or being dropped before audit.
 */
async function createLosslessAddressDetailTable(db: Kysely<LosslessAddressDetailDatabase>): Promise<void> {
	await db.schema
		.createTable("address")
		.addColumn("address_id", "integer", (c) => c.primaryKey())
		.addColumn("source_id", "integer", (c) => c.notNull())
		.addColumn("source_record_id", "text", (c) => c.notNull())
		.addColumn("country", "text", (c) => c.notNull())
		.addColumn("number", "text", (c) => c.notNull())
		.addColumn("unit", "text")
		.addColumn("street_raw", "text", (c) => c.notNull())
		.addColumn("postcode", "text")
		.addColumn("names", "text", (c) => c.notNull())
		.addColumn("admin_code", "text")
		.addColumn("lat", "real")
		.addColumn("lon", "real")
		.addColumn("placement", "text")
		.addColumn("authority", "text")
		.addColumn("status", "text")
		.addColumn("superseded_by", "text")
		.execute()
}

async function writeSyntheticCompanionLookupDB(options: {
	lookupDBPath: string
	csvFilename: string
	license: string
	country: string | null
	rowCount: number
	createdAt: string
}): Promise<void> {
	await makeDirectories(dirname(options.lookupDBPath))

	if (await pathExists(options.lookupDBPath)) {
		await removePath(options.lookupDBPath)
	}

	const validCountry = options.country && getCountryByAlpha2(options.country) ? options.country : null
	const sourceName = `csv:${options.csvFilename}`

	using lookupDB = new DatabaseClient<AddressLookupDatabase>(options.lookupDBPath)

	await createLayerManifestTable(lookupDB)

	await writeLayerManifest(lookupDB, {
		name: `register-csv-${validCountry ? validCountry.toLowerCase() : "local"}`,
		version: isoDate(new Date(options.createdAt)),
		schemaVersion: 1,
		tier: LayerTier.Private,
		license: options.license,
		attribution: null,
		source: sourceName,
		sourceVintage: isoDate(new Date(options.createdAt)),
		buildCmd: "mailwoman register validate --csv",
		buildSHA: "local-csv",
		freshnessPolicy: LayerFreshnessPolicy.Sealed,
		spineKeys: { addressID: "address_id" },
		createdAt: options.createdAt,
		sourceRecords: { [sourceName]: options.rowCount },
		sourceFilename: options.csvFilename,
		countries: validCountry ? [validCountry] : null,
	})

	await createAddressSourceTable(lookupDB)

	await lookupDB
		.insertInto("source")
		.values([
			{
				source_id: 1,
				name: sourceName,
				license: options.license,
				authority: null,
				records: options.rowCount,
			},
		])
		.execute()
}

/**
 * Streams a raw address CSV into a transient SQLite `detail.db` for QA auditing.
 *
 * Writes a synthetic companion `lookup.db` when `license` and `lookupDBPath` are set.
 * Inserts every non-blank CSV row without dropping invalid coordinates, blank streets,
 * blank house numbers, or leaked header rows.
 *
 * @throws When the CSV doesn't exist, is empty, or fails header/column validation.
 * @public
 */
export async function buildLosslessRegisterDetailDB(
	options: BuildLosslessRegisterDetailDBOptions
): Promise<BuildLosslessRegisterDetailDBResult> {
	const csvPath = resolvePath(options.csvPath)
	const detailDBPath = resolvePath(options.detailDBPath)

	if (!(await pathExists(csvPath))) {
		throw new Error(`Address register CSV does not exist: ${csvPath}`)
	}

	const explicitCountry = options.country?.trim() ? options.country.trim().toUpperCase() : null

	if (explicitCountry && !getCountryByAlpha2(explicitCountry)) {
		throw new Error(`${explicitCountry} is not a valid ISO 3166-1 alpha-2 country code.`)
	}

	await makeDirectories(dirname(detailDBPath))

	if (await pathExists(detailDBPath)) {
		await removePath(detailDBPath)
	}

	const BATCH = 50_000
	let resolvedCols: ResolvedLosslessColumns | null = null
	let rowCount = 0

	{
		using db = new DatabaseClient<LosslessAddressDetailDatabase>(detailDBPath)

		applyBulkWritePragmas(db, { pageSize: 8192 })
		await createLosslessAddressDetailTable(db)

		const insert = db.prepare(
			`INSERT INTO address (
				address_id, source_id, source_record_id, country, number, unit,
				street_raw, postcode, names, admin_code, lat, lon,
				placement, authority, status, superseded_by
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)

		db.exec("BEGIN")

		try {
			for await (const rawRow of CSVSpliterator.fromAsync<string[]>(csvPath, { header: false })) {
				if (!resolvedCols) {
					resolvedCols = resolveLosslessColumns(rawRow, csvPath, options.columnMap)

					continue
				}

				if (rawRow.every((cell) => !cell.trim())) continue

				rowCount++

				const isNAD = resolvedCols.preset === RegisterCSVPreset.NAD
				const { cols } = resolvedCols
				const rowCountryRaw = pickCell(rawRow, cols.country)
				const countryFallback = rowCountryRaw ? rowCountryRaw.toUpperCase() : resolvedCols.defaultCountry
				const rowCountry = explicitCountry ?? countryFallback ?? ""

				const number = pickCompositeOrCell(
					rawRow,
					isNAD,
					resolvedCols.nadFullNumberIndex,
					resolvedCols.nadNumberComponentIndices,
					cols.house_number,
					""
				)

				const streetRaw = pickCompositeOrCell(
					rawRow,
					isNAD,
					resolvedCols.nadFullStreetIndex,
					resolvedCols.nadStreetComponentIndices,
					cols.street,
					" "
				)

				const names: AddressPointRecordName[] = []
				const locality = pickCell(rawRow, cols.locality)
				const district = pickCell(rawRow, cols.district)
				const region = pickCell(rawRow, cols.region)

				if (locality) {
					names.push({ level: "locality", form: "written", value: locality })
				}

				if (district) {
					names.push({ level: "county", form: "written", value: district })
				}

				if (region) {
					names.push({ level: "region", form: "written", value: region })
				}

				insert.run(
					rowCount,
					1,
					pickCell(rawRow, cols.source_record_id) ?? "",
					rowCountry,
					number,
					pickCell(rawRow, cols.unit),
					streetRaw,
					pickCell(rawRow, cols.postcode),
					stringifyJSON(names),
					pickCell(rawRow, cols.admin_code),
					parseLosslessCoordinate(pickCell(rawRow, cols.lat)),
					parseLosslessCoordinate(pickCell(rawRow, cols.lon)),
					pickCell(rawRow, cols.placement),
					pickCell(rawRow, cols.authority),
					pickCell(rawRow, cols.status),
					pickCell(rawRow, cols.superseded_by)
				)

				if (rowCount % BATCH === 0) {
					db.exec("COMMIT")
					db.exec("BEGIN")
				}
			}

			db.exec("COMMIT")
		} catch (error) {
			db.exec("ROLLBACK")

			throw error
		}
	}

	if (!resolvedCols) {
		await removePath(detailDBPath).catch(() => {})

		throw new Error(`${csvPath}: CSV file is empty and contains no header row`)
	}

	const effectiveCountry = explicitCountry ?? resolvedCols.defaultCountry
	let lookupDBPath: string | null = null
	const license = options.license?.trim() || null

	if (license && options.lookupDBPath) {
		lookupDBPath = resolvePath(options.lookupDBPath)

		await writeSyntheticCompanionLookupDB({
			lookupDBPath,
			csvFilename: basename(csvPath),
			license,
			country: effectiveCountry,
			rowCount,
			createdAt: options.createdAt ?? new Date().toISOString(),
		})
	}

	return {
		csvPath,
		detailDBPath,
		lookupDBPath,
		preset: resolvedCols.preset,
		rowCount,
		country: effectiveCountry,
	}
}
