// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared read-only SQLite detail-table helpers for register auditing and snapshot diffing.
 */

import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { readLayerManifest, type LayerManifest } from "@mailwoman/core/layers"
import type { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import type { AddressDetailDatabase, AddressLookupDatabase } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { hasColumn, tableExists } from "@mailwoman/sqlite/introspection"
import { dirname, join, resolvePath, type PathBuilderLike } from "path-ts"

/**
 * Geographic WGS84 latitude and longitude bounds in decimal degrees.
 */
const WGS84_MIN_LAT = -90
const WGS84_MAX_LAT = 90
const WGS84_MIN_LON = -180
const WGS84_MAX_LON = 180

/**
 * Checks whether a finite `(lat, lon)` coordinate lies within WGS84 degree bounds.
 */
export function isWithinWGS84Bounds(lat: number, lon: number): boolean {
	return lat >= WGS84_MIN_LAT && lat <= WGS84_MAX_LAT && lon >= WGS84_MIN_LON && lon <= WGS84_MAX_LON
}

/**
 * One parsed place-name entry from `detail.db`'s `address.names` JSON array.
 */
export interface RegisterNameEntry {
	level: string
	form: string
	value: string
}

/**
 * One normalized row read from `detail.db`'s `address` table.
 */
export interface RegisterDetailRow {
	addressID: number
	sourceID: number
	sourceRecordID: string
	country: string
	number: string
	unit: string | null
	streetRaw: string
	postcode: string | null
	namesRaw: string
	names: RegisterNameEntry[]
	adminCode: string | null
	lat: number
	lon: number
	placement: string | null
	authority: string | null
	status: AddressLifecycleStatus | null
	supersededBy: string | null
}

/**
 * Result of reading all rows from a sealed `detail.db`.
 */
export interface ReadRegisterDetailResult {
	detailDBPath: string
	rows: RegisterDetailRow[]
	hasStatusColumn: boolean
	hasSupersededByColumn: boolean
}

/**
 * Parses `address.names` JSON into normalized name entries.
 */
export function parseRegisterNames(raw: string | null | undefined): RegisterNameEntry[] {
	if (!raw) return []

	const parsed = tryParsingJSON<unknown>(raw)

	if (!Array.isArray(parsed)) return []

	const entries: RegisterNameEntry[] = []

	for (const item of parsed) {
		if (!item || typeof item !== "object") continue

		const record = item as Record<string, unknown>
		const level = typeof record.level === "string" ? record.level.trim() : ""
		const form = typeof record.form === "string" ? record.form.trim() : ""
		const value = typeof record.value === "string" ? record.value.trim() : ""

		if (!value) continue

		entries.push({ level, form, value })
	}

	return entries
}

/**
 * Picks the primary locality display name from a record's parsed `names` array.
 */
export function extractPrimaryLocality(names: readonly RegisterNameEntry[]): string | null {
	const writtenLocality = names.find((entry) => entry.level === "locality" && entry.form === "written")

	if (writtenLocality) return writtenLocality.value

	const anyLocality = names.find((entry) => entry.level === "locality")

	if (anyLocality) return anyLocality.value

	const fallback = names.find(
		(entry) => entry.level === "postal_city" || entry.level === "borough" || entry.level === "neighborhood"
	)

	return fallback ? fallback.value : null
}

/**
 * Resolves the companion `lookup.db` path for a given `detail.db`.
 *
 * Returns `null` when `override` is explicitly `null`.
 * Checks a sibling `lookup.db` beside `detail.db` when `override` is omitted.
 */
export async function resolveCompanionLookupDB(
	detailDBPath: PathBuilderLike,
	override?: PathBuilderLike | null
): Promise<string | null> {
	if (override === null) return null

	if (override != null) {
		const resolved = resolvePath(override)

		if (!(await pathExists(resolved))) {
			throw new Error(`Companion lookup.db does not exist: ${resolved}`)
		}

		return resolved
	}

	const sibling = join(dirname(resolvePath(detailDBPath)), "lookup.db")

	return (await pathExists(sibling)) ? sibling : null
}

/**
 * Reads `layer_manifest` from a companion `lookup.db`, distinguishing absence from read failures.
 */
export async function readCompanionManifest(lookupDBPath: string): Promise<{
	manifest: LayerManifest | null
	error: string | null
}> {
	using db = new DatabaseClient<AddressLookupDatabase>(lookupDBPath, { readOnly: true })

	if (!tableExists(db, "layer_manifest")) {
		return { manifest: null, error: null }
	}

	try {
		const manifest = await readLayerManifest(db)

		return { manifest, error: null }
	} catch (error) {
		return {
			manifest: null,
			error: error instanceof Error ? error.message : String(error),
		}
	}
}

/**
 * Reads every address record from a sealed `detail.db` SQLite file.
 *
 * Detects optional `status` and `superseded_by` columns at open time.
 */
export async function readRegisterDetailRows(detailDBPath: PathBuilderLike): Promise<ReadRegisterDetailResult> {
	const resolved = resolvePath(detailDBPath)

	if (!(await pathExists(resolved))) {
		throw new Error(`Address detail database does not exist: ${resolved}`)
	}

	using db = new DatabaseClient<AddressDetailDatabase>(resolved, { readOnly: true })

	if (!tableExists(db, "address")) {
		throw new Error(`Address detail database has no "address" table: ${resolved}`)
	}

	const hasStatusColumn = hasColumn(db, "address", "status")
	const hasSupersededByColumn = hasColumn(db, "address", "superseded_by")

	const baseColumns = [
		"address_id",
		"source_id",
		"source_record_id",
		"country",
		"number",
		"unit",
		"street_raw",
		"postcode",
		"names",
		"admin_code",
		"lat",
		"lon",
		"placement",
		"authority",
	] as const

	const rawRows = await db
		.selectFrom("address")
		.select([
			...baseColumns,
			...(hasStatusColumn ? (["status"] as const) : []),
			...(hasSupersededByColumn ? (["superseded_by"] as const) : []),
		])
		.orderBy("address_id", "asc")
		.execute()

	const rows: RegisterDetailRow[] = rawRows.map((row) => {
		const record = row as Record<string, unknown>
		const namesRaw = typeof record.names === "string" ? record.names : ""

		return {
			addressID: Number(record.address_id),
			sourceID: Number(record.source_id),
			sourceRecordID: typeof record.source_record_id === "string" ? record.source_record_id : "",
			country: typeof record.country === "string" ? record.country : "",
			number: typeof record.number === "string" ? record.number : "",
			unit: typeof record.unit === "string" ? record.unit : null,
			streetRaw: typeof record.street_raw === "string" ? record.street_raw : "",
			postcode: typeof record.postcode === "string" ? record.postcode : null,
			namesRaw,
			names: parseRegisterNames(namesRaw),
			adminCode: typeof record.admin_code === "string" ? record.admin_code : null,
			lat: typeof record.lat === "number" ? record.lat : Number.NaN,
			lon: typeof record.lon === "number" ? record.lon : Number.NaN,
			placement: typeof record.placement === "string" ? record.placement : null,
			authority: typeof record.authority === "string" ? record.authority : null,
			status: typeof record.status === "string" ? (record.status as AddressLifecycleStatus) : null,
			supersededBy: typeof record.superseded_by === "string" ? record.superseded_by : null,
		}
	})

	return {
		detailDBPath: resolved,
		rows,
		hasStatusColumn,
		hasSupersededByColumn,
	}
}
