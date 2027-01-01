// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * FHWA National Bridge Inventory and March 2026 SNBI parser and sealed public-domain builder.
 *
 * Raw FHWA bridge artifacts contain zero OSM ODbL data and seal as US public domain.
 * Conflated FHWA+OSM tables belong in a separate `build-local` layer.
 */

import {
	createLayerCoverageTable,
	createLayerManifestTable,
	LayerFreshnessPolicy,
	type layerschemadatabase,
	sourcePresentCoverageCells,
	writeLayerCoverage,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { shortCellToInt } from "@mailwoman/spatial/h3/cell"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { latLngToCell } from "@sister.software/h3"
import type { Kysely } from "kysely"
import type { PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"

const FEET_TO_METERS = 0.3048
// Measured on Oregon NTAD NBI (8,329 rows, 2025-08-11): 150 rows encode unrestricted
// spans as 99.99 m, 99 m, or 99-100 ft sentinels (30.17-32.69 m).
// Real tall clearances in Oregon peak at 24.38 m.
const NBI_NO_RESTRICTION_SENTINEL = 30
const SNBI_NO_RESTRICTION_FEET = 99
const NBI_H3_RESOLUTION = 8
const NBI_COVERAGE_RESOLUTION = 5
const DMS_LAT_DIGITS = 8
const DMS_LON_DIGITS = 9
const MAX_ARC_MINUTES = 60
const MAX_ARC_CENTISECONDS = 6000
const MAX_LATITUDE_DEG = 90
const MAX_LONGITUDE_DEG = 180

/**
 * Committed non-address source metadata for FHWA / USDOT BTS National Bridge Inventory.
 */
export const FHWA_NBI_SOURCE = {
	sourceID: "us-fhwa-nbi",
	publisher: "Federal Highway Administration (FHWA) / USDOT Bureau of Transportation Statistics (NTAD)",
	license: "LicenseRef-USGov-Public-Domain",
	attribution: "National Bridge Inventory (NBI), Federal Highway Administration, US Department of Transportation.",
	ntadFeatureServerURL:
		"https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_National_Bridge_Inventory/FeatureServer/0",
	asciiPortalURL: "https://www.fhwa.dot.gov/bridge/nbi/ascii.cfm",
} as const

/**
 * US state and territory 2-digit FIPS codes used in NBI `STATE_CODE_001` / SNBI `B.L.01`.
 */
export const US_STATE_FIPS: Readonly<Record<string, string>> = {
	AL: "01",
	AK: "02",
	AZ: "04",
	AR: "05",
	CA: "06",
	CO: "08",
	CT: "09",
	DE: "10",
	DC: "11",
	FL: "12",
	GA: "13",
	HI: "15",
	ID: "16",
	IL: "17",
	IN: "18",
	IA: "19",
	KS: "20",
	KY: "21",
	LA: "22",
	ME: "23",
	MD: "24",
	MA: "25",
	MI: "26",
	MN: "27",
	MS: "28",
	MO: "29",
	MT: "30",
	NE: "31",
	NV: "32",
	NH: "33",
	NJ: "34",
	NM: "35",
	NY: "36",
	NC: "37",
	ND: "38",
	OH: "39",
	OK: "40",
	OR: "41",
	PA: "42",
	RI: "44",
	SC: "45",
	SD: "46",
	TN: "47",
	TX: "48",
	UT: "49",
	VT: "50",
	VA: "51",
	WA: "53",
	WV: "54",
	WI: "55",
	WY: "56",
	PR: "72",
}

const FIPS_TO_STATE: Readonly<Record<string, string>> = Object.fromEntries(
	Object.entries(US_STATE_FIPS).map(([abbr, fips]) => [fips, abbr])
)

/**
 * Schema family from which a bridge record was decoded.
 */
export const BridgeSchemaFormat = {
	NBILegacy: "nbi-legacy",
	SNBI2026: "snbi-2026",
} as const

export type BridgeSchemaFormat = (typeof BridgeSchemaFormat)[keyof typeof BridgeSchemaFormat]

/**
 * Whether a finite vertical clearance applies underneath the structure, over its roadway, or both.
 */
export const BridgeClearanceKind = {
	UnderHighway: "under_highway",
	OverRoadway: "over_roadway",
	Both: "both",
	UnrestrictedOrNA: "unrestricted_or_na",
} as const

export type BridgeClearanceKind = (typeof BridgeClearanceKind)[keyof typeof BridgeClearanceKind]

/**
 * Normalized FHWA bridge vertical-clearance and weight-posting record.
 */
export interface BridgeClearanceRecord {
	schemaFormat: BridgeSchemaFormat
	stateCode: string
	stateAbbr: string | null
	structureNumber: string
	facilityCarried: string | null
	featuresIntersected: string | null
	routeNumber: string | null
	functionalClassCode: string | null
	functionalClassLabel: string
	latitude: number
	longitude: number
	/**
	 * Vertical clearance over the bridge deck roadway (`ITEM53` / `ITEM10` / SNBI `B.H.09`), in meters.
	 */
	overRoadwayClearanceMeters: number | null
	/**
	 * Vertical clearance underneath the bridge over a highway, in meters.
	 *
	 * Populated from `ITEM54B` only when `ITEM54A === "H"`, or SNBI `B.H.11` for highway under-features.
	 */
	underRoadwayClearanceMeters: number | null
	/**
	 * Minimum finite highway vertical clearance across over/under clearances, in meters.
	 */
	effectiveMinClearanceMeters: number | null
	clearanceKind: BridgeClearanceKind
	/**
	 * True when `OPEN_CLOSED_POSTED_041 === "P"` (or SNBI `B.PS.01` load-posted status).
	 */
	isWeightPosted: boolean
	postingStatusCode: string | null
	postingEvalCode: string | null
}

/**
 * Raw row object accepted by {@link parseBridgeRecord} (CSV row or NTAD ArcGIS feature attributes).
 */
export type RawBridgeRow = Readonly<Record<string, unknown>>

/**
 * Maps legacy NBI `FUNCTIONAL_CLASS_026` codes to human-readable highway class buckets.
 */
export function functionalClassLabel(code: string | null | undefined): string {
	const normalized = code?.trim().padStart(2, "0")

	switch (normalized) {
		case "01":
		case "11":
			return "interstate"
		case "12":
			return "freeway_expressway"
		case "02":
		case "14":
			return "principal_arterial"
		case "06":
		case "16":
			return "minor_arterial"
		case "07":
		case "08":
		case "17":
			return "collector"
		case "09":
		case "19":
			return "local"
		default:
			return "unknown"
	}
}

/**
 * Parses legacy NBI packed unsigned DMS strings (`LAT_016`, `LONG_017`) into signed degrees.
 *
 * Legacy NBI stores Western-hemisphere longitudes as positive integers (`118092834`).
 * US longitudes are therefore negated during decoding.
 */
export function parseNBIPackedDMS(raw: string | number | null | undefined, kind: "lat" | "lon"): number | null {
	if (raw == null) return null

	const digits = String(raw).trim().replaceAll(/\D/g, "")

	if (!digits.length || /^0+$/.test(digits)) return null

	const expectedDigits = kind === "lat" ? DMS_LAT_DIGITS : DMS_LON_DIGITS
	const padded = digits.padStart(expectedDigits, "0")

	if (padded.length !== expectedDigits) {
		return null
	}

	const degLen = kind === "lat" ? 2 : 3
	const degrees = Number(padded.slice(0, degLen))
	const minutes = Number(padded.slice(degLen, degLen + 2))
	const secondsHundredths = Number(padded.slice(degLen + 2, degLen + 6))

	if (!Number.isFinite(degrees) || !Number.isFinite(minutes) || !Number.isFinite(secondsHundredths)) {
		return null
	}

	if (minutes >= MAX_ARC_MINUTES || secondsHundredths >= MAX_ARC_CENTISECONDS) return null

	const decimal = degrees + minutes / MAX_ARC_MINUTES + secondsHundredths / 100 / 3600

	if (kind === "lat") {
		return decimal > 0 && decimal <= MAX_LATITUDE_DEG ? Math.round(decimal * 1e6) / 1e6 : null
	}

	if (decimal <= 0 || decimal > MAX_LONGITUDE_DEG) return null

	return Math.round(-decimal * 1e6) / 1e6
}

function readBridgeField(row: RawBridgeRow, ...keys: string[]): string | null {
	for (const key of keys) {
		const value = row[key]

		if (value == null) continue

		const trimmed = String(value).trim()

		if (trimmed.length) return trimmed
	}

	return null
}

function readFiniteNumber(row: RawBridgeRow, ...keys: string[]): number | null {
	for (const key of keys) {
		const value = row[key]

		if (value == null || value === "") continue

		const parsed = Number(value)

		if (Number.isFinite(parsed)) return parsed
	}

	return null
}

/**
 * Parses a legacy NBI clearance field in meters.
 *
 * Rejects `0` (none) and unrestricted sentinels (`>= 30 m`, covering `99.99 m` and `99–100 ft`).
 */
export function parseLegacyNBIMeters(raw: unknown): number | null {
	if (raw == null || raw === "") return null

	const value = Number(raw)

	if (!Number.isFinite(value) || value <= 0 || value >= NBI_NO_RESTRICTION_SENTINEL) {
		return null
	}

	return Math.round(value * 1000) / 1000
}

/**
 * Parses an SNBI vertical clearance in decimal feet (`B.H.09` / `B.H.11`), returning meters.
 *
 * Rejects `<= 0` and `>= 99` unrestricted sentinels.
 */
export function parseSNBIFeetToMeters(raw: unknown): number | null {
	if (raw == null || raw === "") return null

	const feet = Number(raw)

	if (!Number.isFinite(feet) || feet <= 0 || feet >= SNBI_NO_RESTRICTION_FEET) {
		return null
	}

	return Math.round(feet * FEET_TO_METERS * 1000) / 1000
}

function resolveClearanceSummary(
	overMeters: number | null,
	underMeters: number | null
): { effectiveMinClearanceMeters: number | null; clearanceKind: BridgeClearanceKind } {
	if (overMeters != null && underMeters != null) {
		return {
			effectiveMinClearanceMeters: Math.min(overMeters, underMeters),
			clearanceKind: BridgeClearanceKind.Both,
		}
	}

	if (underMeters != null) {
		return {
			effectiveMinClearanceMeters: underMeters,
			clearanceKind: BridgeClearanceKind.UnderHighway,
		}
	}

	if (overMeters != null) {
		return {
			effectiveMinClearanceMeters: overMeters,
			clearanceKind: BridgeClearanceKind.OverRoadway,
		}
	}

	return {
		effectiveMinClearanceMeters: null,
		clearanceKind: BridgeClearanceKind.UnrestrictedOrNA,
	}
}

/**
 * Parses either a legacy NBI row or a March 2026 SNBI row into a {@link BridgeClearanceRecord}.
 *
 * Returns `null` when required structure ID or valid coordinates are missing.
 */
export function parseBridgeRecord(row: RawBridgeRow): BridgeClearanceRecord | null {
	const isSNBI = row["B.ID.01"] != null || row["B_ID_01"] != null || row["B.H.09"] != null || row["B_H_09"] != null

	if (isSNBI) {
		const structureNumber = readBridgeField(row, "B.ID.01", "B_ID_01")
		const stateCode = readBridgeField(row, "B.L.01", "B_L_01")?.padStart(2, "0") ?? ""
		const latitude = readFiniteNumber(row, "B.L.05", "B_L_05")
		const longitude = readFiniteNumber(row, "B.L.06", "B_L_06")

		if (
			structureNumber == null ||
			latitude == null ||
			longitude == null ||
			Math.abs(latitude) > MAX_LATITUDE_DEG ||
			Math.abs(longitude) > MAX_LONGITUDE_DEG
		) {
			return null
		}

		const overMeters = parseSNBIFeetToMeters(row["B.H.09"] ?? row["B_H_09"])
		const underFeature = readBridgeField(row, "B.H.01", "B_H_01", "B.H.10", "B_H_10")
		const isHighwayUnder = underFeature == null ? false : /^H/i.test(underFeature)
		const underMeters = isHighwayUnder ? parseSNBIFeetToMeters(row["B.H.11"] ?? row["B_H_11"]) : null
		const { effectiveMinClearanceMeters, clearanceKind } = resolveClearanceSummary(overMeters, underMeters)
		const postingStatusCode = readBridgeField(row, "B.PS.01", "B_PS_01")
		const isWeightPosted = postingStatusCode != null && /^(?:PP|PR|P|TP|TR)$/i.test(postingStatusCode)
		const funcCode = readBridgeField(row, "B.H.02", "B_H_02")

		return {
			schemaFormat: BridgeSchemaFormat.SNBI2026,
			stateCode,
			stateAbbr: FIPS_TO_STATE[stateCode] ?? null,
			structureNumber,
			facilityCarried: readBridgeField(row, "B.H.04", "B_H_04"),
			featuresIntersected: readBridgeField(row, "B.H.03", "B_H_03"),
			routeNumber: readBridgeField(row, "B.RT.01", "B_RT_01"),
			functionalClassCode: funcCode,
			functionalClassLabel: functionalClassLabel(funcCode),
			latitude,
			longitude,
			overRoadwayClearanceMeters: overMeters,
			underRoadwayClearanceMeters: underMeters,
			effectiveMinClearanceMeters,
			clearanceKind,
			isWeightPosted,
			postingStatusCode,
			postingEvalCode: readBridgeField(row, "B.LR.07", "B_LR_07"),
		}
	}

	const structureNumber = readBridgeField(row, "STRUCTURE_NUMBER_008", "structure_number_008")
	const stateCode = readBridgeField(row, "STATE_CODE_001", "state_code_001")?.padStart(2, "0") ?? ""

	if (structureNumber == null || !stateCode.length) return null

	let latitude = readFiniteNumber(row, "LATDD", "latdd")
	let longitude = readFiniteNumber(row, "LONGDD", "longdd")

	if (latitude == null || longitude == null || (latitude === 0 && longitude === 0)) {
		latitude = parseNBIPackedDMS((row["LAT_016"] ?? row["lat_016"]) as string | number | null | undefined, "lat")

		longitude = parseNBIPackedDMS((row["LONG_017"] ?? row["long_017"]) as string | number | null | undefined, "lon")
	}

	if (
		latitude == null ||
		longitude == null ||
		Math.abs(latitude) > MAX_LATITUDE_DEG ||
		Math.abs(longitude) > MAX_LONGITUDE_DEG
	) {
		return null
	}

	const minVert10 = parseLegacyNBIMeters(row["MIN_VERT_CLR_010"] ?? row["min_vert_clr_010"])
	const overVert53 = parseLegacyNBIMeters(row["VERT_CLR_OVER_MT_053"] ?? row["vert_clr_over_mt_053"])

	const overMeters =
		overVert53 != null && minVert10 != null ? Math.min(overVert53, minVert10) : (overVert53 ?? minVert10)

	// Mandatory ITEM54A === "H" filter: exclude railroad ("R") and non-highway ("N") underpasses.
	const underRef54A = readBridgeField(row, "VERT_CLR_UND_REF_054A", "vert_clr_und_ref_054a")

	const underMeters =
		underRef54A?.toUpperCase() === "H"
			? parseLegacyNBIMeters(row["VERT_CLR_UND_054B"] ?? row["vert_clr_und_054b"])
			: null

	const { effectiveMinClearanceMeters, clearanceKind } = resolveClearanceSummary(overMeters, underMeters)
	const postingStatusCode = readBridgeField(row, "OPEN_CLOSED_POSTED_041", "open_closed_posted_041")
	const isWeightPosted = postingStatusCode?.toUpperCase() === "P"
	const funcCode = readBridgeField(row, "FUNCTIONAL_CLASS_026", "functional_class_026")

	return {
		schemaFormat: BridgeSchemaFormat.NBILegacy,
		stateCode,
		stateAbbr: FIPS_TO_STATE[stateCode] ?? null,
		structureNumber,
		facilityCarried: readBridgeField(row, "FACILITY_CARRIED_007", "facility_carried_007"),
		featuresIntersected: readBridgeField(row, "FEATURES_DESC_006A", "features_desc_006a"),
		routeNumber: readBridgeField(row, "ROUTE_NUMBER_005D", "route_number_005d"),
		functionalClassCode: funcCode,
		functionalClassLabel: functionalClassLabel(funcCode),
		latitude,
		longitude,
		overRoadwayClearanceMeters: overMeters,
		underRoadwayClearanceMeters: underMeters,
		effectiveMinClearanceMeters,
		clearanceKind,
		isWeightPosted,
		postingStatusCode,
		postingEvalCode: readBridgeField(row, "POSTING_EVAL_070", "posting_eval_070"),
	}
}

/**
 * Reads bridge records from either a delimited CSV file or a cached NTAD JSON array file.
 */
export async function readBridgeRecords(inputPath: PathBuilderLike): Promise<BridgeClearanceRecord[]> {
	const pathString = inputPath.toString()
	const records: BridgeClearanceRecord[] = []

	if (pathString.endsWith(".json")) {
		const rawRows = await readLocalJSONFile<RawBridgeRow[]>(pathString)

		for (const row of rawRows) {
			const parsed = parseBridgeRecord(row)

			if (parsed != null) {
				records.push(parsed)
			}
		}

		return records
	}

	for await (const row of CSVSpliterator.fromAsync<RawBridgeRow>(pathString, { normalizeKeys: false })) {
		const parsed = parseBridgeRecord(row)

		if (parsed != null) {
			records.push(parsed)
		}
	}

	return records
}

const NTAD_OUT_FIELDS = [
	"STATE_CODE_001",
	"STRUCTURE_NUMBER_008",
	"ROUTE_PREFIX_005B",
	"ROUTE_NUMBER_005D",
	"FEATURES_DESC_006A",
	"FACILITY_CARRIED_007",
	"MIN_VERT_CLR_010",
	"LAT_016",
	"LONG_017",
	"LATDD",
	"LONGDD",
	"FUNCTIONAL_CLASS_026",
	"OPEN_CLOSED_POSTED_041",
	"VERT_CLR_OVER_MT_053",
	"VERT_CLR_UND_REF_054A",
	"VERT_CLR_UND_054B",
	"OPERATING_RATING_064",
	"INVENTORY_RATING_066",
	"POSTING_EVAL_070",
].join(",")

interface ArcGISQueryPage {
	features?: Array<{ attributes?: RawBridgeRow }>
	exceededTransferLimit?: boolean
	error?: { message?: string }
}

/**
 * Fetches one US state's NBI records from USDOT BTS NTAD FeatureServer and writes them as JSON.
 */
export async function fetchStateNBIFromNTAD(
	stateAbbr: string,
	outPath: PathBuilderLike
): Promise<{ rows: number; stateFIPS: string }> {
	const upper = stateAbbr.toUpperCase()
	const stateFIPS = US_STATE_FIPS[upper]

	if (!stateFIPS) {
		throw new Error(`fetchStateNBIFromNTAD: unknown US state abbreviation "${stateAbbr}"`)
	}

	const rows: RawBridgeRow[] = []
	let offset = 0
	const pageSize = 2000

	for (;;) {
		const params = new URLSearchParams({
			where: `STATE_CODE_001='${stateFIPS}'`,
			outFields: NTAD_OUT_FIELDS,
			returnGeometry: "false",
			resultOffset: String(offset),
			resultRecordCount: String(pageSize),
			orderByFields: "OBJECTID ASC",
			f: "json",
		})

		const url = `${FHWA_NBI_SOURCE.ntadFeatureServerURL}/query?${params.toString()}`
		const response = await fetch(url)

		if (!response.ok) {
			throw new Error(`NTAD NBI fetch failed with HTTP ${response.status} at offset ${offset}`)
		}

		const page = (await response.json()) as ArcGISQueryPage

		if (page.error) {
			throw new Error(`NTAD NBI ArcGIS error: ${page.error.message ?? "unknown error"}`)
		}

		const batch = page.features ?? []

		for (const feature of batch) {
			if (feature.attributes) {
				rows.push(feature.attributes)
			}
		}

		if (batch.length < pageSize && !page.exceededTransferLimit) {
			break
		}

		offset += batch.length

		if (!batch.length) break
	}

	await writeLocalJSONFile(rows, outPath)

	return { rows: rows.length, stateFIPS }
}

/**
 * SQLite table schema for the raw public-domain FHWA NBI bridge layer (zero ODbL content).
 */
export interface NBIBridgeTable {
	state_code: string
	structure_number: string
	schema_format: string
	state_abbr: string | null
	facility_carried: string | null
	features_intersected: string | null
	route_number: string | null
	functional_class_code: string | null
	functional_class_label: string
	latitude: number
	longitude: number
	h3_cell: number
	over_roadway_clearance_m: number | null
	under_roadway_clearance_m: number | null
	effective_min_clearance_m: number | null
	clearance_kind: string
	is_weight_posted: number
	posting_status_code: string | null
	posting_eval_code: string | null
}

/**
 * Database schema for a sealed FHWA NBI SQLite layer.
 */
export interface NBIDatabase extends layerschemadatabase {
	nbi_bridge: NBIBridgeTable
}

/**
 * Creates the `nbi_bridge` table and indexes via Kysely DDL.
 */
export async function createNBIBridgeTable(db: Kysely<NBIDatabase>): Promise<void> {
	await db.schema
		.createTable("nbi_bridge")
		.addColumn("state_code", "text", (col) => col.notNull())
		.addColumn("structure_number", "text", (col) => col.notNull())
		.addColumn("schema_format", "text", (col) => col.notNull())
		.addColumn("state_abbr", "text")
		.addColumn("facility_carried", "text")
		.addColumn("features_intersected", "text")
		.addColumn("route_number", "text")
		.addColumn("functional_class_code", "text")
		.addColumn("functional_class_label", "text", (col) => col.notNull())
		.addColumn("latitude", "real", (col) => col.notNull())
		.addColumn("longitude", "real", (col) => col.notNull())
		.addColumn("h3_cell", "integer", (col) => col.notNull())
		.addColumn("over_roadway_clearance_m", "real")
		.addColumn("under_roadway_clearance_m", "real")
		.addColumn("effective_min_clearance_m", "real")
		.addColumn("clearance_kind", "text", (col) => col.notNull())
		.addColumn("is_weight_posted", "integer", (col) => col.notNull())
		.addColumn("posting_status_code", "text")
		.addColumn("posting_eval_code", "text")
		.addPrimaryKeyConstraint("pk_nbi_bridge", ["state_code", "structure_number"])
		.execute()

	await db.schema.createIndex("idx_nbi_bridge_h3").on("nbi_bridge").column("h3_cell").execute()
	await db.schema.createIndex("idx_nbi_bridge_clearance").on("nbi_bridge").column("effective_min_clearance_m").execute()
}

export interface BuildNBIDatabaseOptions {
	out: PathBuilderLike
	records: readonly BridgeClearanceRecord[]
	sourceVintage: string
	buildCmd: string
	buildSHA: string
	createdAt: string
}

/**
 * Builds a sealed, readonly, strictly public-domain (`LicenseRef-USGov-Public-Domain`) NBI layer.
 */
export async function buildNBIDatabase(
	options: BuildNBIDatabaseOptions
): Promise<{ rows: number; coverageCells: number }> {
	return buildSealedArtifact<
		NBIDatabase,
		{ rows: number; coverageCounts: Map<number, number> },
		{ rows: number; coverageCells: number }
	>({
		out: options.out,
		async createTables(db) {
			await createLayerManifestTable(db)
			await createLayerCoverageTable(db)
			await createNBIBridgeTable(db)
		},
		async ingest(db) {
			const insert = db.prepare(
				"INSERT OR REPLACE INTO nbi_bridge (" +
					"state_code, structure_number, schema_format, state_abbr, facility_carried, features_intersected, " +
					"route_number, functional_class_code, functional_class_label, latitude, longitude, h3_cell, " +
					"over_roadway_clearance_m, under_roadway_clearance_m, effective_min_clearance_m, clearance_kind, " +
					"is_weight_posted, posting_status_code, posting_eval_code" +
					") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
			)

			const coverageCounts = new Map<number, number>()
			let rows = 0

			db.exec("BEGIN")

			try {
				for (const r of options.records) {
					const h3Cell = shortCellToInt(latLngToCell(r.latitude, r.longitude, NBI_H3_RESOLUTION))
					const covCell = shortCellToInt(latLngToCell(r.latitude, r.longitude, NBI_COVERAGE_RESOLUTION))

					insert.run(
						r.stateCode,
						r.structureNumber,
						r.schemaFormat,
						r.stateAbbr,
						r.facilityCarried,
						r.featuresIntersected,
						r.routeNumber,
						r.functionalClassCode,
						r.functionalClassLabel,
						r.latitude,
						r.longitude,
						h3Cell,
						r.overRoadwayClearanceMeters,
						r.underRoadwayClearanceMeters,
						r.effectiveMinClearanceMeters,
						r.clearanceKind,
						r.isWeightPosted ? 1 : 0,
						r.postingStatusCode,
						r.postingEvalCode
					)

					coverageCounts.set(covCell, (coverageCounts.get(covCell) ?? 0) + 1)

					rows++
				}

				db.exec("COMMIT")
			} catch (error) {
				db.exec("ROLLBACK")
				throw error
			}

			return { rows, coverageCounts }
		},
		async finish(db, streamed) {
			const coverageRows = sourcePresentCoverageCells(streamed.coverageCounts)

			await writeLayerCoverage(db, coverageRows)

			await writeLayerManifest(db, {
				name: "us-fhwa-nbi",
				version: options.sourceVintage,
				schemaVersion: 1,
				tier: LayerTier.Shipped,
				license: FHWA_NBI_SOURCE.license,
				attribution: FHWA_NBI_SOURCE.attribution,
				source: FHWA_NBI_SOURCE.sourceID,
				sourceVintage: options.sourceVintage,
				buildCmd: options.buildCmd,
				buildSHA: options.buildSHA,
				freshnessPolicy: LayerFreshnessPolicy.VersionedRefresh,
				spineKeys: { h3: { column: "nbi_bridge.h3_cell", resolution: NBI_H3_RESOLUTION } },
				createdAt: options.createdAt,
				sourceRecords: { [FHWA_NBI_SOURCE.sourceID]: streamed.rows },
				sourceURL: FHWA_NBI_SOURCE.ntadFeatureServerURL,
				sourceSHA256: null,
				sourceFilename: null,
				sourceSnapshotDate: options.sourceVintage,
				transformations: [
					"Filtered ITEM54B underclearance strictly by ITEM54A === 'H'",
					"Decoded packed unsigned DMS LAT_016/LONG_017 with negated West longitude when LATDD/LONGDD absent",
				],
			})

			return { rows: streamed.rows, coverageCells: coverageRows.length }
		},
	})
}
