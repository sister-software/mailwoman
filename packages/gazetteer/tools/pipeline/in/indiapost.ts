// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * India Post All India Pincode Directory parser and per-PIN spatial aggregator.
 *
 * Reads Department of Posts CSV records (Open Government Data Platform India resource
 * `5c2f62fe-5afa-4119-a499-fec9d604d5bd`) and optional India Post Pincode Boundary GeoJSON
 * features published under Government Open Data License – India (`LicenseRef-GODL-India`).
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"

/**
 * License expression registered in `@mailwoman/license` for Government Open Data License – India.
 */
export const INDIA_POST_LICENSE = "LicenseRef-GODL-India"

/**
 * Official Gazette PDF URL for Government Open Data License – India.
 */
export const INDIA_POST_LICENSE_URL = "https://www.data.gov.in/sites/default/files/Gazette_Notification_OGDL.pdf"

/**
 * Canonical data.gov.in resource UUID for the All India Pincode Directory.
 */
export const INDIA_POST_RESOURCE_ID = "5c2f62fe-5afa-4119-a499-fec9d604d5bd"

/**
 * Canonical catalog URL cited in the GODL-India Section 5 attribution statement.
 */
export const INDIA_POST_SOURCE_URL = "https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month"

/**
 * Formats the mandatory GODL-India Section 5 attribution statement for the given release year and date.
 */
export function indiaPostAttribution(year: number, dateLabel: string): string {
	return (
		`Ministry of Communications, Department of Posts, ${year}, All India Pincode Directory, ` +
		`Open Government Data Platform India, ${dateLabel}, ${INDIA_POST_SOURCE_URL}. ` +
		`Published under Government Open Data License - India: ${INDIA_POST_LICENSE_URL}.`
	)
}

/**
 * Geographic bounding box of India (including Andaman, Nicobar, and Lakshadweep islands)
 * used to reject sentinel, missing, or swapped post-office coordinates.
 */
const INDIA_LAT_MIN = 6
const INDIA_LAT_MAX = 38
const INDIA_LON_MIN = 68
const INDIA_LON_MAX = 98

/**
 * Margin in degrees added around WOF state (`region`) and district (`county`) extents
 * when validating India Post office coordinates against their declared administrative unit.
 */
const STATE_BBOX_PAD_DEG = 0.25
const DISTRICT_BBOX_PAD_DEG = 0.5

/**
 * Axis-aligned geographic bounding box in WGS 84 degrees.
 */
export interface IndiaPostExtentBounds {
	readonly minLat: number
	readonly maxLat: number
	readonly minLon: number
	readonly maxLon: number
}

/**
 * State (`region`) and district (`county`) bounding boxes loaded from the WOF admin
 * gazetteer to reject India Post coordinates outside their declared state or district.
 */
export interface IndiaPostAdminBounds {
	readonly states: ReadonlyMap<string, IndiaPostExtentBounds>
	readonly districts: ReadonlyMap<string, IndiaPostExtentBounds>
}

const INDIA_POST_STATE_ALIASES: Readonly<Record<string, string>> = {
	orissa: "odisha",
	pondicherry: "puducherry",
	"nct of delhi": "delhi",
	"national capital territory of delhi": "delhi",
	"the dadra and nagar haveli and daman and diu": "dadra and nagar haveli and daman and diu",
	"dadra and nagar haveli": "dadra and nagar haveli and daman and diu",
	"daman and diu": "dadra and nagar haveli and daman and diu",
	"jammu kashmir": "jammu and kashmir",
}

function normalizeIndiaPostAdminKey(name: string): string {
	return name
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/gu, " ")
		.trim()
}

function withinExtent(lat: number, lon: number, bounds: IndiaPostExtentBounds, padDeg: number): boolean {
	return (
		lat >= bounds.minLat - padDeg &&
		lat <= bounds.maxLat + padDeg &&
		lon >= bounds.minLon - padDeg &&
		lon <= bounds.maxLon + padDeg
	)
}

/**
 * Loads active Indian state (`region`) and district (`county`) bounding boxes from a WOF admin
 * SQLite database for validating India Post office coordinates against their declared geography.
 */
export function loadIndiaPostAdminBounds(adminDBPath: PathBuilderLike): IndiaPostAdminBounds {
	using db = new DatabaseClient<WOFDatabase>(adminDBPath, { readOnly: true })
	const states = new Map<string, IndiaPostExtentBounds>()
	const districts = new Map<string, IndiaPostExtentBounds>()

	const stmt = db.prepare(
		`SELECT placetype, name, min_latitude, max_latitude, min_longitude, max_longitude
		 FROM spr
		 WHERE country = 'IN' AND placetype IN ('region', 'county') AND is_deprecated = 0
		   AND min_latitude IS NOT NULL AND max_latitude IS NOT NULL
		   AND min_longitude IS NOT NULL AND max_longitude IS NOT NULL`
	)

	for (const row of stmt.iterate()) {
		const key = normalizeIndiaPostAdminKey(String(row.name ?? ""))

		if (!key) continue

		const bounds: IndiaPostExtentBounds = {
			minLat: Number(row.min_latitude),
			maxLat: Number(row.max_latitude),
			minLon: Number(row.min_longitude),
			maxLon: Number(row.max_longitude),
		}

		const target = row.placetype === "region" ? states : districts
		const existing = target.get(key)

		if (existing) {
			target.set(key, {
				minLat: Math.min(existing.minLat, bounds.minLat),
				maxLat: Math.max(existing.maxLat, bounds.maxLat),
				minLon: Math.min(existing.minLon, bounds.minLon),
				maxLon: Math.max(existing.maxLon, bounds.maxLon),
			})
		} else {
			target.set(key, bounds)
		}
	}

	return { states, districts }
}

/**
 * Validates that a candidate coordinate pair falls inside India's geographic bounds.
 */
function isValidIndiaCoordinate(lat: number, lon: number): boolean {
	return (
		Number.isFinite(lat) &&
		Number.isFinite(lon) &&
		lat >= INDIA_LAT_MIN &&
		lat <= INDIA_LAT_MAX &&
		lon >= INDIA_LON_MIN &&
		lon <= INDIA_LON_MAX
	)
}

/**
 * Aggregate spatial and administrative summary for one Indian six-digit PIN code.
 */
export interface IndiaPostPINRecord {
	readonly pincode: string
	readonly latitude: number
	readonly longitude: number
	readonly minLat: number
	readonly maxLat: number
	readonly minLon: number
	readonly maxLon: number
	readonly officeCount: number
	readonly locatedOfficeCount: number
	readonly hasPolygonBbox: boolean
	readonly district: string | null
	readonly state: string | null
}

/**
 * Counters emitted while parsing an India Post Pincode Directory CSV.
 */
export interface IndiaPostParseStats {
	read: number
	validCoordinates: number
	skippedInvalidPIN: number
	skippedNoCoordinate: number
	skippedOutOfBounds: number
	skippedOutsideState: number
	skippedOutsideDistrict: number
	distinctPINs: number
	polygonBboxesApplied: number
}

/**
 * Parses one RFC 4180 CSV line, supporting quoted fields and escaped double quotes.
 */
function parseCSVLine(line: string): string[] {
	const fields: string[] = []
	let current = ""
	let inQuotes = false

	for (let i = 0; i < line.length; i++) {
		const ch = line[i]!

		if (inQuotes) {
			if (ch === '"') {
				if (line[i + 1] === '"') {
					current += '"'

					i++
				} else {
					inQuotes = false
				}
			} else {
				current += ch
			}

			continue
		}

		if (ch === '"') {
			inQuotes = true
		} else if (ch === ",") {
			fields.push(current)
			current = ""
		} else {
			current += ch
		}
	}

	fields.push(current)

	return fields
}

function medianCoordinate(values: readonly number[]): number {
	const sorted = values.toSorted((a, b) => a - b)
	const mid = Math.floor(sorted.length / 2)

	return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

interface PINAccumulator {
	deliveryLats: number[]
	deliveryLons: number[]
	nonDeliveryLats: number[]
	nonDeliveryLons: number[]
	officeCount: number
	district: string | null
	state: string | null
}

/**
 * Parses India Post All India Pincode Directory CSV text and aggregates post offices
 * into one spatial record per distinct six-digit PIN code.
 *
 * Prefers `Delivery` offices over `Non Delivery` counter and branch offices,
 * falling back to `Non Delivery` rows only when a PIN has zero valid `Delivery` offices.
 * When `adminBounds` is provided, rejects office coordinates outside their declared
 * state (`region`) or district (`county`) extent.
 */
export function aggregateIndiaPostCSVText(
	csvText: string,
	options: { adminBounds?: IndiaPostAdminBounds } = {}
): {
	records: IndiaPostPINRecord[]
	stats: IndiaPostParseStats
} {
	const stats: IndiaPostParseStats = {
		read: 0,
		validCoordinates: 0,
		skippedInvalidPIN: 0,
		skippedNoCoordinate: 0,
		skippedOutOfBounds: 0,
		skippedOutsideState: 0,
		skippedOutsideDistrict: 0,
		distinctPINs: 0,
		polygonBboxesApplied: 0,
	}

	const lines = csvText.split(/\r?\n/u)
	const headerLine = lines.find((line) => line.trim().length > 0)

	if (!headerLine) {
		return { records: [], stats }
	}

	const headerIndex = lines.indexOf(headerLine)
	const headers = parseCSVLine(headerLine).map((h) => h.trim().toLowerCase())

	const colPIN = headers.indexOf("pincode")
	const colLat = headers.indexOf("latitude")
	const colLon = headers.indexOf("longitude")
	const colDelivery = headers.indexOf("delivery")
	const colDistrict = headers.indexOf("district")
	const colState = headers.indexOf("statename")

	if (colPIN === -1 || colLat === -1 || colLon === -1) {
		throw new Error(
			`India Post CSV is missing required columns (need pincode, latitude, longitude; found: ${headers.join(", ")})`
		)
	}

	const adminBounds = options.adminBounds
	const byPIN = new Map<string, PINAccumulator>()

	for (let i = headerIndex + 1; i < lines.length; i++) {
		const rawLine = lines[i]

		if (!rawLine || !rawLine.trim()) continue

		stats.read++
		const fields = parseCSVLine(rawLine)
		const pin = (fields[colPIN] ?? "").replaceAll(/\s+/gu, "")

		if (!/^[1-8]\d{5}$/u.test(pin)) {
			stats.skippedInvalidPIN++

			continue
		}

		const rowDistrict = colDistrict !== -1 ? fields[colDistrict]?.trim() || null : null
		const rowState = colState !== -1 ? fields[colState]?.trim() || null : null

		let acc = byPIN.get(pin)

		if (!acc) {
			acc = {
				deliveryLats: [],
				deliveryLons: [],
				nonDeliveryLats: [],
				nonDeliveryLons: [],
				officeCount: 0,
				district: rowDistrict,
				state: rowState,
			}

			byPIN.set(pin, acc)
		}

		acc.officeCount++

		const rawLat = (fields[colLat] ?? "").trim()
		const rawLon = (fields[colLon] ?? "").trim()

		if (!rawLat || !rawLon || /^na$/iu.test(rawLat) || /^na$/iu.test(rawLon)) {
			stats.skippedNoCoordinate++

			continue
		}

		const lat = Number(rawLat)
		const lon = Number(rawLon)

		if (!isValidIndiaCoordinate(lat, lon)) {
			stats.skippedOutOfBounds++

			continue
		}

		if (adminBounds) {
			if (rowState) {
				const normState = normalizeIndiaPostAdminKey(rowState)
				const canonicalState = INDIA_POST_STATE_ALIASES[normState] ?? normState
				const stateExtent = adminBounds.states.get(canonicalState)

				if (stateExtent && !withinExtent(lat, lon, stateExtent, STATE_BBOX_PAD_DEG)) {
					stats.skippedOutsideState++

					continue
				}
			}

			if (rowDistrict) {
				const normDistrict = normalizeIndiaPostAdminKey(rowDistrict)
				const districtExtent = adminBounds.districts.get(normDistrict)

				if (districtExtent && !withinExtent(lat, lon, districtExtent, DISTRICT_BBOX_PAD_DEG)) {
					stats.skippedOutsideDistrict++

					continue
				}
			}
		}

		const deliveryStatus = colDelivery !== -1 ? (fields[colDelivery] ?? "").trim().toLowerCase() : "delivery"
		const isDeliveryOffice = deliveryStatus === "" || deliveryStatus === "delivery"

		if (isDeliveryOffice) {
			acc.deliveryLats.push(lat)
			acc.deliveryLons.push(lon)
		} else {
			acc.nonDeliveryLats.push(lat)
			acc.nonDeliveryLons.push(lon)
		}

		stats.validCoordinates++
	}

	const records: IndiaPostPINRecord[] = []

	for (const pin of [...byPIN.keys()].toSorted()) {
		const acc = byPIN.get(pin)!
		const lats = acc.deliveryLats.length ? acc.deliveryLats : acc.nonDeliveryLats
		const lons = acc.deliveryLats.length ? acc.deliveryLons : acc.nonDeliveryLons

		if (!lats.length) continue

		let minLat = lats[0]!
		let maxLat = lats[0]!
		let minLon = lons[0]!
		let maxLon = lons[0]!

		for (let i = 1; i < lats.length; i++) {
			const lat = lats[i]!
			const lon = lons[i]!

			minLat = Math.min(minLat, lat)
			maxLat = Math.max(maxLat, lat)
			minLon = Math.min(minLon, lon)
			maxLon = Math.max(maxLon, lon)
		}

		records.push({
			pincode: pin,
			latitude: medianCoordinate(lats),
			longitude: medianCoordinate(lons),
			minLat,
			maxLat,
			minLon,
			maxLon,
			officeCount: acc.officeCount,
			locatedOfficeCount: lats.length,
			hasPolygonBbox: false,
			district: acc.district,
			state: acc.state,
		})
	}

	stats.distinctPINs = records.length

	return { records, stats }
}

interface GeoJSONFeatureCollection {
	type?: string
	features?: Array<{
		properties?: Record<string, unknown> | null
		geometry?: { type?: string; coordinates?: unknown } | null
	}>
}

function collectCoordsBbox(
	coords: unknown,
	bounds: {
		minLat: number
		maxLat: number
		minLon: number
		maxLon: number
		count: number
	}
): void {
	if (!Array.isArray(coords) || !coords.length) return

	if (typeof coords[0] === "number" && typeof coords[1] === "number") {
		const lon = coords[0]
		const lat = coords[1]

		if (isValidIndiaCoordinate(lat, lon)) {
			if (bounds.count === 0) {
				bounds.minLat = lat
				bounds.maxLat = lat
				bounds.minLon = lon
				bounds.maxLon = lon
			} else {
				bounds.minLat = Math.min(bounds.minLat, lat)
				bounds.maxLat = Math.max(bounds.maxLat, lat)
				bounds.minLon = Math.min(bounds.minLon, lon)
				bounds.maxLon = Math.max(bounds.maxLon, lon)
			}

			bounds.count++
		}

		return
	}

	for (const child of coords) {
		collectCoordsBbox(child, bounds)
	}
}

/**
 * Extracts per-PIN polygon bounding boxes from an India Post Pincode Boundary GeoJSON file and merges
 * them onto aggregated PIN records, replacing point envelopes with authoritative polygon bounds
 * and filling in any PINs present in the GeoJSON whose post-office rows lacked coordinates.
 */
export function mergeIndiaPostBoundaryGeoJSON(
	records: readonly IndiaPostPINRecord[],
	geoJSONText: string,
	stats: IndiaPostParseStats
): IndiaPostPINRecord[] {
	const parsed = parseJSONStrict(geoJSONText) as GeoJSONFeatureCollection
	const features = Array.isArray(parsed.features) ? parsed.features : []
	const byPIN = new Map<string, IndiaPostPINRecord>(records.map((r) => [r.pincode, r]))

	for (const feature of features) {
		const props = feature.properties ?? {}
		const rawPIN = props["Pincode"] ?? props["pincode"] ?? props["PINCODE"] ?? props["pin_code"]
		const pin = typeof rawPIN === "string" || typeof rawPIN === "number" ? String(rawPIN).replaceAll(/\s+/gu, "") : ""

		if (!/^[1-8]\d{5}$/u.test(pin)) continue

		const bounds = { minLat: 0, maxLat: 0, minLon: 0, maxLon: 0, count: 0 }

		collectCoordsBbox(feature.geometry?.coordinates, bounds)

		if (bounds.count === 0) continue

		const existing = byPIN.get(pin)

		if (existing) {
			byPIN.set(pin, {
				...existing,
				minLat: bounds.minLat,
				maxLat: bounds.maxLat,
				minLon: bounds.minLon,
				maxLon: bounds.maxLon,
				hasPolygonBbox: true,
			})
		} else {
			byPIN.set(pin, {
				pincode: pin,
				latitude: (bounds.minLat + bounds.maxLat) / 2,
				longitude: (bounds.minLon + bounds.maxLon) / 2,
				minLat: bounds.minLat,
				maxLat: bounds.maxLat,
				minLon: bounds.minLon,
				maxLon: bounds.maxLon,
				officeCount: 0,
				locatedOfficeCount: 0,
				hasPolygonBbox: true,
				district: typeof props["Division"] === "string" ? props["Division"].trim() || null : null,
				state: typeof props["Circle"] === "string" ? props["Circle"].trim() || null : null,
			})
		}

		stats.polygonBboxesApplied++
	}

	const merged = [...byPIN.values()].toSorted((a, b) => (a.pincode < b.pincode ? -1 : a.pincode > b.pincode ? 1 : 0))

	stats.distinctPINs = merged.length

	return merged
}

/**
 * Reads an India Post Pincode Directory CSV (and optional Boundary GeoJSON) from disk
 * and returns aggregated per-PIN records.
 */
export async function readIndiaPostPINRecords(options: {
	csvPath: PathBuilderLike
	boundaryGeoJSONPath?: PathBuilderLike
	adminDBPath?: PathBuilderLike
}): Promise<{ records: IndiaPostPINRecord[]; stats: IndiaPostParseStats }> {
	const csvText = await readLocalTextFile(options.csvPath)
	const adminBounds = options.adminDBPath ? loadIndiaPostAdminBounds(options.adminDBPath) : undefined
	const { records, stats } = aggregateIndiaPostCSVText(csvText, adminBounds ? { adminBounds } : {})

	if (!options.boundaryGeoJSONPath) {
		return { records, stats }
	}

	const geoJSONText = await readLocalTextFile(options.boundaryGeoJSONPath)

	return {
		records: mergeIndiaPostBoundaryGeoJSON(records, geoJSONText, stats),
		stats,
	}
}
