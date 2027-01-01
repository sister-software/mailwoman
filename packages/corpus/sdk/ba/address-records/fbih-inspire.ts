// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Bosnia and Herzegovina Federation (FBiH) INSPIRE Address (`ad:Address`) record parser.
 *
 * Parses INSPIRE Address GML, GeoJSON FeatureCollections, and CSV exports into
 * Mailwoman's {@link AddressRecord}.
 * This module performs format parsing only and makes no license election.
 */

import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import {
	AddressNameForm,
	type AddressRecord,
	type AddressStreetAlias,
	collectAddressNames,
} from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeStreetForKeyLocale,
	parseStreetLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import type { PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"

import { rawTextDiscriminator } from "#adapters/record-id"

/**
 * Source identifier stamped onto parsed FBiH INSPIRE address records.
 *
 * @public
 */
export const FBIH_INSPIRE_ADDRESS_SOURCE = "fbih-inspire:ba"

/**
 * Normalized intermediate representation of one FBiH INSPIRE address feature
 * extracted from GML, GeoJSON, or CSV.
 *
 * @public
 */
export interface FBiHINSPIREAddressInput {
	/**
	 * INSPIRE `localId` or publisher record identifier.
	 */
	localID?: string | null
	/**
	 * INSPIRE address locator designator (building / house number, such as `"12"` or `"14A"`).
	 */
	designator: string
	/**
	 * Optional sub-unit / entrance designator.
	 */
	unit?: string | null
	/**
	 * Thoroughfare / street name (`naziv_ulice` / `ThoroughfareName`).
	 */
	thoroughfare: string
	/**
	 * Optional alternate or former street name.
	 */
	alternateThoroughfare?: string | null
	/**
	 * Five-digit Bosnian postcode (`71000`, `88000`, ...).
	 */
	postcode?: string | null
	/**
	 * Settlement or locality name (`naselje` / `AddressAreaName`).
	 */
	locality?: string | null
	/**
	 * Municipality (`općina` / `opština`) name.
	 */
	municipality?: string | null
	/**
	 * Canton (`kanton`) or first-level administrative unit name.
	 */
	canton?: string | null
	/**
	 * Publisher municipality code (`šifra općine`).
	 */
	adminCode?: string | null
	/**
	 * WGS 84 latitude in decimal degrees.
	 */
	lat: number
	/**
	 * WGS 84 longitude in decimal degrees.
	 */
	lon: number
	/**
	 * INSPIRE geometry specification (`entrance`, `building`, `parcel`, `thoroughfare`, ...).
	 */
	specification?: string | null
	/**
	 * Authority that assigned the address (defaults to `"FGU FBiH"`).
	 */
	authority?: string | null
	/**
	 * INSPIRE address status (`current`, `retired`, `proposed`, `alternative`, ...).
	 */
	status?: string | null
}

/**
 * Supported FBiH INSPIRE extract formats.
 *
 * @public
 */
export const FBiHINSPIREFormat = {
	GML: "gml",
	GeoJSON: "geojson",
	CSV: "csv",
} as const

/**
 * One of the {@link FBiHINSPIREFormat} values.
 *
 * @public
 */
export type FBiHINSPIREFormat = (typeof FBiHINSPIREFormat)[keyof typeof FBiHINSPIREFormat]

/**
 * Options for streaming FBiH INSPIRE files via {@link readFBiHINSPIREAddressRecords}.
 *
 * @public
 */
export interface FBiHINSPIREStreamOptions {
	/**
	 * Explicit format override (`"gml"`, `"geojson"`, or `"csv"`).
	 * When omitted, inferred from the file extension.
	 */
	format?: FBiHINSPIREFormat
	/**
	 * Column delimiter for CSV files (defaults to `","`).
	 */
	csvDelimiter?: string
	/**
	 * Abort signal to stop streaming early.
	 */
	signal?: AbortSignal
	/**
	 * Maximum number of valid {@link AddressRecord} items to yield.
	 */
	limit?: number
}

const FBIH_STREET_LOCALE = parseStreetLocale("und")
const FBIH_POSTCODE_RE = /^\d{5}$/u

/**
 * WGS 84 geographic latitude and longitude bounds in decimal degrees.
 */
const MIN_WGS84_LAT = -90
const MAX_WGS84_LAT = 90
const MIN_WGS84_LON = -180
const MAX_WGS84_LON = 180

/**
 * Reports whether `(lat, lon)` lies within valid WGS 84 bounds and excludes the `(0, 0)` placeholder.
 */
function isValidWGS84(lat: number, lon: number): boolean {
	return (
		Number.isFinite(lat) &&
		Number.isFinite(lon) &&
		lat >= MIN_WGS84_LAT &&
		lat <= MAX_WGS84_LAT &&
		lon >= MIN_WGS84_LON &&
		lon <= MAX_WGS84_LON &&
		!(lat === 0 && lon === 0)
	)
}

function cleanOptionalText(value: unknown): string | null {
	if (typeof value !== "string") return null

	const trimmed = value.replaceAll(/\s+/gu, " ").trim()

	return trimmed.length ? trimmed : null
}

function normalizeBosniaPostcode(raw: string | null | undefined): string | null {
	const trimmed = cleanOptionalText(raw)

	if (!trimmed) return null

	const digits = trimmed.replaceAll(/\s+/gu, "")

	return FBIH_POSTCODE_RE.test(digits) ? digits : null
}

function mapINSPIREStatus(raw: string | null | undefined): AddressLifecycleStatus {
	const value = cleanOptionalText(raw)?.toLowerCase()

	if (!value) return AddressLifecycleStatus.Current

	if (value === "current" || value === "active" || value === "valid" || value === "važeći" || value === "vazeci") {
		return AddressLifecycleStatus.Current
	}

	if (value === "retired" || value === "obsolete" || value === "inactive" || value === "ugašen" || value === "ugasen") {
		return AddressLifecycleStatus.Retired
	}

	if (value === "historical" || value === "historic" || value === "former") {
		return AddressLifecycleStatus.Historical
	}

	if (value === "proposed" || value === "reserved" || value === "planned") {
		return AddressLifecycleStatus.Reserved
	}

	return AddressLifecycleStatus.Unknown
}

/**
 * Projects one normalized FBiH INSPIRE address input into Mailwoman's {@link AddressRecord}.
 *
 * Returns `null` when required fields (`thoroughfare`, `designator`, or valid WGS 84 coordinates) are absent.
 *
 * @public
 */
export function fbihINSPIREAddressRecord(input: FBiHINSPIREAddressInput): AddressRecord | null {
	if (!isValidWGS84(input.lat, input.lon)) return null

	const streetRaw = cleanOptionalText(input.thoroughfare)
	const rawDesignator = cleanOptionalText(input.designator)

	if (!streetRaw || !rawDesignator) return null

	const streetKey = normalizeStreetForKeyLocale(streetRaw, FBIH_STREET_LOCALE)
	const number = normalizeHouseNumberForKey(rawDesignator, FBIH_STREET_LOCALE)

	if (!streetKey || !number) return null

	const postcode = normalizeBosniaPostcode(input.postcode)
	const { names, add } = collectAddressNames()

	add("locality", AddressNameForm.Written, cleanOptionalText(input.locality))
	add("subregion", AddressNameForm.Written, cleanOptionalText(input.municipality))
	add("region", AddressNameForm.Written, cleanOptionalText(input.canton))

	const localID = cleanOptionalText(input.localID)
	const adminCode = cleanOptionalText(input.adminCode)
	const unit = cleanOptionalText(input.unit)
	const placement = cleanOptionalText(input.specification)
	const authority = cleanOptionalText(input.authority) ?? "FGU FBiH"
	const status = mapINSPIREStatus(input.status)

	const alternate = cleanOptionalText(input.alternateThoroughfare)

	const streetAliases: AddressStreetAlias[] =
		alternate && alternate.toLowerCase() !== streetRaw.toLowerCase()
			? [
					{
						name: alternate,
						status: AddressLifecycleStatus.Historical,
						supersededBy: streetRaw,
					},
				]
			: []

	const sourceRecordID =
		localID ??
		`ba:${rawTextDiscriminator(`${streetRaw}|${number}|${postcode ?? ""}|${input.lat.toFixed(6)}|${input.lon.toFixed(6)}`)}`

	return {
		source: FBIH_INSPIRE_ADDRESS_SOURCE,
		sourceRecordID,
		country: "BA",
		subdivision: "BA-BIH",
		number,
		unit,
		streetRaw,
		streetKey,
		routeKey: canonicalizeRouteKey(streetKey),
		postcode,
		names,
		adminCode,
		lat: input.lat,
		lon: input.lon,
		placement,
		authority,
		status,
		...(streetAliases.length ? { streetAliases } : {}),
	}
}

const XML_ENTITIES: Readonly<Record<string, string>> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
}

function decodeXMLEntities(text: string): string {
	return text.replaceAll(/&(amp|lt|gt|quot|apos);/gu, (match, name: string) => XML_ENTITIES[name] ?? match)
}

function firstTagText(xml: string, localNames: readonly string[]): string | null {
	for (const name of localNames) {
		const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${name}>`, "iu")
		const match = re.exec(xml)

		if (match?.[1]) {
			const cleaned = decodeXMLEntities(match[1].replaceAll(/<[^>]+>/gu, " "))
				.replaceAll(/\s+/gu, " ")
				.trim()

			if (cleaned) return cleaned
		}
	}

	return null
}

function allTagBlocks(xml: string, localName: string): string[] {
	const re = new RegExp(`<(?:[\\w-]+:)?${localName}\\b[^>]*>[\\s\\S]*?<\\/(?:[\\w-]+:)?${localName}>`, "giu")
	const blocks: string[] = []

	for (const match of xml.matchAll(re)) {
		if (match[0]) {
			blocks.push(match[0])
		}
	}

	return blocks
}

function parseGMLPosition(block: string): { lat: number; lon: number } | null {
	const posMatch = /<(?:[\w-]+:)?pos\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?pos>/iu.exec(block)

	if (!posMatch?.[2]) return null

	const pointTagMatch = /<(?:[\w-]+:)?Point\b([^>]*)>/iu.exec(block)
	const attrs = `${pointTagMatch?.[1] ?? ""} ${posMatch[1] ?? ""}`
	const srsMatch = /srsName\s*=\s*["']([^"']+)["']/iu.exec(attrs)
	const srs = srsMatch?.[1]?.toUpperCase() ?? ""

	const coords = posMatch[2].trim().split(/\s+/u).map(Number)

	if (coords.length < 2 || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) return null

	// CRS84 uses (lon, lat); EPSG:4326 / urn:ogc:def:crs:EPSG::4326 uses (lat, lon).
	const isLonLat = srs.includes("CRS84") || srs.includes("CRS:84")
	const lat = isLonLat ? coords[1]! : coords[0]!
	const lon = isLonLat ? coords[0]! : coords[1]!

	return { lat, lon }
}

/**
 * Parses an INSPIRE AD GML document containing `<ad:Address>` elements into {@link AddressRecord} items.
 *
 * @public
 */
export function* parseFBiHINSPIREGML(gmlText: string): Generator<AddressRecord> {
	for (const block of allTagBlocks(gmlText, "Address")) {
		const coords = parseGMLPosition(block)

		if (!coords) continue

		const localID = firstTagText(block, ["localId"])
		const designator = firstTagText(block, ["designator"]) ?? ""
		const thoroughfareBlock = allTagBlocks(block, "ThoroughfareName")[0] ?? ""
		const thoroughfare = firstTagText(thoroughfareBlock || block, ["text", "thoroughfareName"]) ?? ""

		const postalBlock = allTagBlocks(block, "PostalDescriptor")[0] ?? ""
		const postcode = firstTagText(postalBlock || block, ["postCode"])

		const areaBlock = allTagBlocks(block, "AddressAreaName")[0] ?? ""
		const adminUnitBlocks = allTagBlocks(block, "AdminUnitName")

		const locality = areaBlock
			? firstTagText(areaBlock, ["text"])
			: adminUnitBlocks[0]
				? firstTagText(adminUnitBlocks[0], ["text"])
				: null

		const municipality = areaBlock
			? adminUnitBlocks[0]
				? firstTagText(adminUnitBlocks[0], ["text"])
				: null
			: adminUnitBlocks[1]
				? firstTagText(adminUnitBlocks[1], ["text"])
				: null

		const canton = areaBlock
			? adminUnitBlocks[1]
				? firstTagText(adminUnitBlocks[1], ["text"])
				: null
			: adminUnitBlocks[2]
				? firstTagText(adminUnitBlocks[2], ["text"])
				: null

		const positionBlock = allTagBlocks(block, "position")[0] ?? ""
		const specification = firstTagText(positionBlock || block, ["specification"])
		const status = firstTagText(block, ["status"])

		const record = fbihINSPIREAddressRecord({
			localID,
			designator,
			thoroughfare,
			postcode,
			locality,
			municipality,
			canton,
			lat: coords.lat,
			lon: coords.lon,
			specification,
			status,
		})

		if (record) {
			yield record
		}
	}
}

function pickProperty(props: Record<string, unknown>, keys: readonly string[]): string | null {
	for (const key of keys) {
		const direct = cleanOptionalText(props[key])

		if (direct) return direct
	}

	const lower = new Map<string, unknown>()

	for (const [key, value] of Object.entries(props)) {
		lower.set(key.toLowerCase(), value)
	}

	for (const key of keys) {
		const hit = cleanOptionalText(lower.get(key.toLowerCase()))

		if (hit) return hit
	}

	return null
}

function recordFromProperties(props: Record<string, unknown>, lat: number, lon: number): AddressRecord | null {
	return fbihINSPIREAddressRecord({
		localID: pickProperty(props, ["localId", "local_id", "inspireId", "inspire_id", "id"]),
		designator: pickProperty(props, ["designator", "house_number", "housenumber", "kucni_broj", "broj"]) ?? "",
		unit: pickProperty(props, ["unit", "sub_unit", "ulaz", "stan"]),
		thoroughfare: pickProperty(props, ["thoroughfare", "thoroughfareName", "street", "naziv_ulice", "ulica"]) ?? "",
		alternateThoroughfare: pickProperty(props, ["alternate_thoroughfare", "alternate_street", "alias", "stari_naziv"]),
		postcode: pickProperty(props, ["postCode", "postcode", "postal_code", "postanski_broj"]),
		locality: pickProperty(props, ["addressArea", "locality", "naselje", "settlement", "mjesto"]),
		municipality: pickProperty(props, ["municipality", "opcina", "opstina", "općina", "opština"]),
		canton: pickProperty(props, ["canton", "kanton", "region"]),
		adminCode: pickProperty(props, ["adminCode", "admin_code", "sifra_opcine", "municipality_code"]),
		lat,
		lon,
		specification: pickProperty(props, ["specification", "placement", "geometry_specification"]),
		authority: pickProperty(props, ["authority", "nadlezni_organ"]),
		status: pickProperty(props, ["status", "lifecycle_status"]),
	})
}

/**
 * Parses a GeoJSON FeatureCollection or single Feature of FBiH INSPIRE address points.
 *
 * @public
 */
export function* parseFBiHINSPIREGeoJSON(geojson: unknown): Generator<AddressRecord> {
	if (!geojson || typeof geojson !== "object") return

	const root = geojson as { type?: unknown; features?: unknown[]; geometry?: unknown; properties?: unknown }

	const features: unknown[] =
		root.type === "FeatureCollection" && Array.isArray(root.features)
			? root.features
			: root.type === "Feature"
				? [root]
				: []

	for (const item of features) {
		if (!item || typeof item !== "object") continue

		const feature = item as {
			id?: unknown
			geometry?: { type?: unknown; coordinates?: unknown } | null
			properties?: Record<string, unknown> | null
		}

		if (feature.geometry?.type !== "Point" || !Array.isArray(feature.geometry.coordinates)) continue

		const [lon, lat] = feature.geometry.coordinates as [unknown, unknown]

		if (typeof lat !== "number" || typeof lon !== "number") continue

		const props: Record<string, unknown> = {
			...feature.properties,
			...(feature.id != null && feature.properties?.["id"] == null ? { id: String(feature.id) } : {}),
		}

		const record = recordFromProperties(props, lat, lon)

		if (record) {
			yield record
		}
	}
}

/**
 * Parses one CSV row object from an FBiH INSPIRE extract into an {@link AddressRecord}.
 *
 * Returns `null` when required fields or coordinates are absent.
 *
 * @public
 */
export function fbihINSPIRECSVRowToAddressRecord(row: Record<string, string>): AddressRecord | null {
	const rawLat = pickProperty(row, ["lat", "latitude", "y", "wgs84_lat"])
	const rawLon = pickProperty(row, ["lon", "lng", "longitude", "x", "wgs84_lon"])

	if (!rawLat || !rawLon) return null

	const lat = Number(rawLat.replace(",", "."))
	const lon = Number(rawLon.replace(",", "."))

	return recordFromProperties(row, lat, lon)
}

function inferFormatFromPath(pathText: string): FBiHINSPIREFormat {
	const lower = pathText.toLowerCase()

	if (lower.endsWith(".gml") || lower.endsWith(".xml")) return FBiHINSPIREFormat.GML

	if (lower.endsWith(".geojson") || lower.endsWith(".json")) return FBiHINSPIREFormat.GeoJSON

	return FBiHINSPIREFormat.CSV
}

/**
 * Streams FBiH INSPIRE address records from a local GML, GeoJSON, or CSV file.
 *
 * @public
 */
export async function* readFBiHINSPIREAddressRecords(
	inputPath: PathBuilderLike,
	options: FBiHINSPIREStreamOptions = {}
): AsyncGenerator<AddressRecord> {
	const format = options.format ?? inferFormatFromPath(String(inputPath))
	let yielded = 0

	if (format === FBiHINSPIREFormat.CSV) {
		const rows = CSVSpliterator.fromAsync(inputPath.toString(), {
			normalizeKeys: false,
			...(options.csvDelimiter ? { columnDelimiter: options.csvDelimiter } : {}),
		})

		for await (const row of rows as AsyncIterable<Record<string, string>>) {
			if (options.signal?.aborted) return

			if (typeof options.limit === "number" && yielded >= options.limit) return

			const record = fbihINSPIRECSVRowToAddressRecord(row)

			if (!record) continue

			yield record
			yielded += 1
		}

		return
	}

	const text = await readLocalTextFile(inputPath)

	const iterable =
		format === FBiHINSPIREFormat.GML
			? parseFBiHINSPIREGML(text)
			: parseFBiHINSPIREGeoJSON(parseJSONStrict<unknown>(text))

	for (const record of iterable) {
		if (options.signal?.aborted) return

		if (typeof options.limit === "number" && yielded >= options.limit) return

		yield record
		yielded += 1
	}
}
