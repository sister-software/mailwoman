// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Standalone readonly SQLite lookup for the sealed Freight Terminal Layer (`terminals.db`).
 *
 * Keeps `@mailwoman/annotations` unchanged and exposes `byCode` and `nearestByMode` queries.
 */

import { type LayerManifest, readLayerManifest } from "@mailwoman/core/layers"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { SQLiteLookup, type SQLiteLookupOptions } from "@mailwoman/sqlite/lookup"

import type {
	FreightTerminalDatabase,
	TerminalCodeType,
	TerminalMode,
	TerminalTable,
} from "#tools/dev-tools/logistics/terminals/schema"

const KM_PER_DEG_LAT = 111
const MIN_COS_LAT = 0.01
const DEFAULT_MAX_KM = 250
const DEFAULT_LIMIT = 5

/**
 * A resolved freight terminal row returned by {@link TerminalLookup}.
 */
export interface FreightTerminalMatch {
	terminalID: string
	mode: TerminalMode
	name: string
	country: string
	subdivision: string | null
	locality: string | null
	latitude: number
	longitude: number
	unLocode: string | null
	iata: string | null
	icao: string | null
	wpiID: string | null
	btsID: string | null
	accessRoad: string | null
	mailingAddress: string | null
	harborSize: string | null
	channelDepthMeters: number | null
	cargoPierDepthMeters: number | null
	sourceID: string
	license: string
	distanceKm?: number
}

function readText(raw: Record<string, unknown>, key: string): string {
	const value = raw[key]

	return typeof value === "string" ? value : ""
}

function readNullableText(raw: Record<string, unknown>, key: string): string | null {
	const value = raw[key]

	return typeof value === "string" ? value : null
}

function readNumber(raw: Record<string, unknown>, key: string): number {
	const value = raw[key]

	return typeof value === "number" ? value : 0
}

function readNullableNumber(raw: Record<string, unknown>, key: string): number | null {
	const value = raw[key]

	return typeof value === "number" ? value : null
}

function decodeTerminalRow(raw: Record<string, unknown>): TerminalTable {
	return {
		terminal_id: readText(raw, "terminal_id"),
		mode: readText(raw, "mode"),
		name: readText(raw, "name"),
		country: readText(raw, "country"),
		subdivision: readNullableText(raw, "subdivision"),
		locality: readNullableText(raw, "locality"),
		latitude: readNumber(raw, "latitude"),
		longitude: readNumber(raw, "longitude"),
		h3_cell: readNumber(raw, "h3_cell"),
		un_locode: readNullableText(raw, "un_locode"),
		iata: readNullableText(raw, "iata"),
		icao: readNullableText(raw, "icao"),
		wpi_id: readNullableText(raw, "wpi_id"),
		bts_id: readNullableText(raw, "bts_id"),
		access_road: readNullableText(raw, "access_road"),
		mailing_address: readNullableText(raw, "mailing_address"),
		harbor_size: readNullableText(raw, "harbor_size"),
		channel_depth_m: readNullableNumber(raw, "channel_depth_m"),
		cargo_pier_depth_m: readNullableNumber(raw, "cargo_pier_depth_m"),
		source_id: readText(raw, "source_id"),
		license: readText(raw, "license"),
	}
}

function toMatch(row: TerminalTable, distanceKm?: number): FreightTerminalMatch {
	return {
		terminalID: row.terminal_id,
		mode: row.mode as TerminalMode,
		name: row.name,
		country: row.country,
		subdivision: row.subdivision,
		locality: row.locality,
		latitude: row.latitude,
		longitude: row.longitude,
		unLocode: row.un_locode,
		iata: row.iata,
		icao: row.icao,
		wpiID: row.wpi_id,
		btsID: row.bts_id,
		accessRoad: row.access_road,
		mailingAddress: row.mailing_address,
		harborSize: row.harbor_size,
		channelDepthMeters: row.channel_depth_m,
		cargoPierDepthMeters: row.cargo_pier_depth_m,
		sourceID: row.source_id,
		license: row.license,
		...(distanceKm != null ? { distanceKm: Math.round(distanceKm * 1000) / 1000 } : {}),
	}
}

/**
 * Lookup options for {@link TerminalLookup}.
 */
export type TerminalLookupOptions = SQLiteLookupOptions<FreightTerminalDatabase>

/**
 * Readonly SQLite lookup over a sealed Freight Terminal Layer.
 */
export class TerminalLookup extends SQLiteLookup<FreightTerminalDatabase> {
	#byCodeAny: ReturnType<DatabaseClient["prepare"]>
	#byCodeTyped: ReturnType<DatabaseClient["prepare"]>
	#byModeBox: ReturnType<DatabaseClient["prepare"]>

	constructor(options: TerminalLookupOptions) {
		super(options)

		this.#byCodeAny = this.database.prepare(
			"SELECT t.* FROM terminal_code c JOIN terminal t ON t.terminal_id = c.terminal_id WHERE c.code_value = ? " +
				"ORDER BY CASE t.mode WHEN 'port' THEN 0 WHEN 'airport' THEN 1 WHEN 'rail_ramp' THEN 2 ELSE 3 END, t.terminal_id"
		)

		this.#byCodeTyped = this.database.prepare(
			"SELECT t.* FROM terminal_code c JOIN terminal t ON t.terminal_id = c.terminal_id WHERE c.code_type = ? AND c.code_value = ? " +
				"ORDER BY CASE t.mode WHEN 'port' THEN 0 WHEN 'airport' THEN 1 WHEN 'rail_ramp' THEN 2 ELSE 3 END, t.terminal_id"
		)

		this.#byModeBox = this.database.prepare(
			"SELECT * FROM terminal WHERE mode = ? AND latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?"
		)
	}

	/**
	 * Reads and validates the sealed layer manifest.
	 */
	manifest(): Promise<LayerManifest> {
		return readLayerManifest(this.database)
	}

	/**
	 * Resolves one or more terminals by canonical code (`"US NYC"`, `"USNYC"`, `"LAX"`, `"KLAX"`).
	 */
	byCode(code: string, codeType?: TerminalCodeType): FreightTerminalMatch[] {
		const normalized = code.trim().toUpperCase().replaceAll(/\s+/g, "")

		if (!normalized.length) return []

		const rawRows = codeType ? this.#byCodeTyped.all(codeType, normalized) : this.#byCodeAny.all(normalized)

		return rawRows.map((raw) => toMatch(decodeTerminalRow(raw)))
	}

	/**
	 * Returns up to `limit` nearest verified terminals of `mode` within `maxKm`.
	 */
	nearestByMode(
		latitude: number,
		longitude: number,
		mode: TerminalMode,
		maxKm = DEFAULT_MAX_KM,
		limit = DEFAULT_LIMIT
	): FreightTerminalMatch[] {
		const dLat = maxKm / KM_PER_DEG_LAT
		const dLon = maxKm / (KM_PER_DEG_LAT * Math.max(MIN_COS_LAT, Math.cos((latitude * Math.PI) / 180)))

		const candidates = this.#byModeBox
			.all(mode, latitude - dLat, latitude + dLat, longitude - dLon, longitude + dLon)
			.map((raw) => decodeTerminalRow(raw))

		const scored: Array<{ row: TerminalTable; distanceKm: number }> = []

		for (const row of candidates) {
			const distanceKm = haversine(latitude, longitude, row.latitude, row.longitude)

			if (distanceKm <= maxKm) {
				scored.push({ row, distanceKm })
			}
		}

		return scored
			.toSorted((a, b) => a.distanceKm - b.distanceKm)
			.slice(0, limit)
			.map((hit) => toMatch(hit.row, hit.distanceKm))
	}
}
