// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * USDOT Bureau of Transportation Statistics (BTS) NTAD Intermodal Freight Facilities readers.
 *
 * Covers the Rail TOFC/COFC, Marine Roll-on/Roll-off, and Air-to-Truck FeatureServer tables.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import type { PathBuilderLike } from "path-ts"

/**
 * Committed source metadata for BTS NTAD Intermodal Freight Facilities (17 U.S.C. § 105).
 */
export const BTS_INTERMODAL_SOURCES = {
	license: "LicenseRef-USGov-Public-Domain",
	publisher: "US Department of Transportation, Bureau of Transportation Statistics (NTAD)",
	attribution:
		"Intermodal Freight Facilities (NTAD), Bureau of Transportation Statistics, US Department of Transportation.",
	railTOFCCOFCURL:
		"https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_Intermodal_Freight_Facilities_Rail_TOFC_COFC/FeatureServer/0",
	marineRoRoURL:
		"https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_Intermodal_Freight_Facilities_Marine_Roll_on_Roll_off/FeatureServer/0",
	airToTruckURL:
		"https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_Intermodal_Freight_Facilities_Air_to_Truck/FeatureServer/0",
} as const

/**
 * Modal table kind inside BTS NTAD Intermodal Freight Facilities.
 */
export const BTSIntermodalTableKind = {
	RailTOFCCOFC: "rail_tofc_cofc",
	MarineRoRo: "marine_roro",
	AirToTruck: "air_to_truck",
} as const

export type BTSIntermodalTableKind = (typeof BTSIntermodalTableKind)[keyof typeof BTSIntermodalTableKind]

/**
 * Normalized US intermodal freight terminal record from BTS NTAD.
 */
export interface BTSIntermodalRecord {
	btsID: string
	tableKind: BTSIntermodalTableKind
	mode: "rail_ramp" | "port" | "intermodal"
	name: string
	portName: string | null
	operator: string | null
	railCarrier: string | null
	splc: string | null
	iata: string | null
	mailingAddress: string | null
	accessRoad: string | null
	city: string | null
	state: string | null
	postcode: string | null
	country: "US"
	latitude: number
	longitude: number
}

interface ArcGISFeature {
	attributes?: Record<string, unknown>
	geometry?: { x?: number; y?: number }
}

interface ArcGISFeatureCollection {
	features?: ArcGISFeature[]
}

function cleanText(value: unknown): string | null {
	if (value == null) return null

	const trimmed = String(value).trim()

	return trimmed.length ? trimmed : null
}

function readCoord(
	attr: Record<string, unknown>,
	geom: { x?: number; y?: number } | undefined
): {
	lat: number
	lon: number
} | null {
	const lat = typeof attr["LAT"] === "number" ? attr["LAT"] : geom?.y
	const lon = typeof attr["LON"] === "number" ? attr["LON"] : geom?.x

	if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) {
		return null
	}

	return { lat, lon }
}

/**
 * Decodes one ArcGIS feature from a BTS NTAD Intermodal FeatureServer query response.
 */
export function parseBTSIntermodalFeature(
	feature: ArcGISFeature,
	tableKind: BTSIntermodalTableKind
): BTSIntermodalRecord | null {
	const attr = feature.attributes ?? {}
	const coord = readCoord(attr, feature.geometry)

	if (!coord) return null

	const objectID = cleanText(attr["OBJECTID"])

	if (!objectID) return null

	if (tableKind === BTSIntermodalTableKind.AirToTruck) {
		const iata = cleanText(attr["LOCID"])?.toUpperCase() ?? null
		const carrier = cleanText(attr["FACILITY_C"])
		const name = carrier ? `${iata ?? "US"} Air Cargo — ${carrier}` : `${iata ?? "US"} Air Cargo Terminal`

		return {
			btsID: `air:${objectID}`,
			tableKind,
			mode: "intermodal",
			name,
			portName: null,
			operator: carrier,
			railCarrier: null,
			splc: null,
			iata,
			mailingAddress: null,
			accessRoad: null,
			city: null,
			state: null,
			postcode: null,
			country: "US",
			latitude: coord.lat,
			longitude: coord.lon,
		}
	}

	const terminalName = cleanText(attr["TERMINAL"])
	const portName = cleanText(attr["PORT"])
	const name = terminalName ?? portName

	if (!name) return null

	return {
		btsID: `${tableKind === BTSIntermodalTableKind.RailTOFCCOFC ? "rail" : "roro"}:${objectID}`,
		tableKind,
		mode: tableKind === BTSIntermodalTableKind.RailTOFCCOFC ? "rail_ramp" : "port",
		name,
		portName,
		operator: cleanText(attr["OPERATED_BY"]),
		railCarrier: cleanText(attr["RAIL_CO"]),
		splc: cleanText(attr["SPLC"]),
		iata: null,
		mailingAddress: cleanText(attr["TERM_ADDRESS"]),
		accessRoad: cleanText(attr["ACCESS_RD"]),
		city: cleanText(attr["CITY"]),
		state: cleanText(attr["STATE"]),
		postcode: cleanText(attr["ZIP_CODE"]),
		country: "US",
		latitude: coord.lat,
		longitude: coord.lon,
	}
}

/**
 * Reads a cached BTS NTAD ArcGIS JSON export into normalized {@link BTSIntermodalRecord} entries.
 */
export async function readBTSIntermodalJSON(
	path: PathBuilderLike,
	tableKind: BTSIntermodalTableKind
): Promise<BTSIntermodalRecord[]> {
	const payload = await readLocalJSONFile<ArcGISFeatureCollection>(path.toString())
	const records: BTSIntermodalRecord[] = []

	for (const feature of payload.features ?? []) {
		const parsed = parseBTSIntermodalFeature(feature, tableKind)

		if (parsed != null) {
			records.push(parsed)
		}
	}

	return records
}
