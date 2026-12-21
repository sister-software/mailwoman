// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy canonical-record hydration helpers for flat `address_point` SQLite tables.
 *
 * Kept beside `point.ts` so default lookups pay zero extra queries or object allocations
 * unless the caller requests `includeRecord: true`.
 */

import type { AddressPointHit, AddressPointRecord, NumberMatchKind, StreetMatchKind } from "@mailwoman/core/resolver"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { hasColumn } from "@mailwoman/sqlite/introspection"

import type { AddressPointDatabase, AddressPointTable } from "#address/point/schema"
import { hasTable, prepareGet, type PreparedGet } from "#sqlite-utils"

/**
 * Display and provenance columns read lazily by `rowid` only when `includeRecord: true`.
 */
export type AddressPointRecordRow = Partial<
	Pick<AddressPointTable, "street_raw" | "number" | "unit" | "admin_code" | "certified">
>

/**
 * Normalizes a secondary unit string for case- and whitespace-insensitive comparison.
 */
export function foldAddressPointUnit(unit: string | null | undefined): string | null {
	const trimmed = unit?.trim().toLowerCase().replaceAll(/\s+/g, " ")

	return trimmed || null
}

/**
 * Parses a JSON-encoded map of external publisher IDs, returning `null` when absent or empty.
 */
function parseExternalIDs(raw: string | null | undefined): Record<string, string> | null {
	if (!raw) return null

	const parsed = tryParsingJSON<unknown>(raw)

	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null

	const entries: Array<[string, string]> = []

	for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
		if (typeof value === "string" && value.trim()) {
			entries.push([key, value.trim()])
		}
	}

	return entries.length ? Object.fromEntries(entries) : null
}

/**
 * Reads the SPDX license expression from `layer_manifest` when the table and column exist.
 */
export function readAddressPointManifestLicense<DB extends AddressPointDatabase>(
	db: DatabaseClient<DB>
): string | null {
	if (!hasTable(db, "layer_manifest") || !hasColumn(db, "layer_manifest", "license")) return null

	const row = db.prepare("SELECT license FROM layer_manifest LIMIT 1").get() as { license?: unknown } | undefined

	return typeof row?.license === "string" && row.license.trim() ? row.license.trim() : null
}

/**
 * Prepares a single-row `rowid` probe for optional display and provenance columns on `address_point`.
 */
export function prepareRecordLookup<DB extends AddressPointDatabase>(
	db: DatabaseClient<DB>
): PreparedGet<[rowid: number], AddressPointRecordRow> | undefined {
	const recordCols = [
		...(hasColumn(db, "address_point", "street_raw") ? ["street_raw"] : []),
		...(hasColumn(db, "address_point", "number") ? ["number"] : []),
		...(hasColumn(db, "address_point", "unit") ? ["unit"] : []),
		...(hasColumn(db, "address_point", "admin_code") ? ["admin_code"] : []),
		...(hasColumn(db, "address_point", "certified") ? ["certified"] : []),
	]

	if (!recordCols.length) return undefined

	return prepareGet(db, `SELECT ${recordCols.join(", ")} FROM address_point WHERE rowid = ?`)
}

/**
 * Builds an {@link AddressPointHit} from a matched flat row.
 *
 * Hydrates `record`, `unitMatched`, and `certified` only when `includeRecord` is true.
 */
export function buildFlatAddressPointHit(params: {
	row: {
		rowid: number
		lat: number
		lon: number
		source: string
		release: string
		locality_norm: string | null
		postcode: string | null
		source_record_id?: string | null
		external_ids?: string | null
	}
	matchedNumber: string
	numberMatch: NumberMatchKind
	matchedStreet: string
	streetMatch: StreetMatchKind
	sourceSnapshotDate: string | null
	manifestLicense: string | null
	statedUnit: string | null | undefined
	includeRecord: boolean
	readRecordRow: ((rowid: number) => AddressPointRecordRow | null | undefined) | undefined
}): AddressPointHit {
	const {
		row,
		matchedNumber,
		numberMatch,
		matchedStreet,
		streetMatch,
		sourceSnapshotDate,
		manifestLicense,
		statedUnit,
		includeRecord,
		readRecordRow,
	} = params

	const sourceRecordID = row.source_record_id?.trim() || null
	const externalIDs = parseExternalIDs(row.external_ids)

	let hydrated: { record: AddressPointRecord; unitMatched?: boolean; certified?: boolean } | null = null

	if (includeRecord) {
		const recRow = readRecordRow?.(row.rowid) ?? null
		const statedUnitKey = foldAddressPointUnit(statedUnit)
		const unitMatched = statedUnitKey != null ? foldAddressPointUnit(recRow?.unit) === statedUnitKey : undefined
		const certified = recRow?.certified === 1 ? true : recRow?.certified === 0 ? false : undefined

		const record: AddressPointRecord = {
			streetRaw: recRow?.street_raw?.trim() || matchedStreet,
			number: recRow?.number?.trim() || matchedNumber,
			unit: recRow?.unit?.trim() || null,
			postcode: row.postcode || null,
			// Flat tables store only folded `locality_norm`, never a display-cased locality string.
			locality: null,
			names: [],
			adminCode: recRow?.admin_code?.trim() || null,
			authority: null,
			source: row.source,
			license: manifestLicense,
			sourceRecordID: sourceRecordID ?? "",
			...(externalIDs ? { externalIDs } : {}),
			sourceTextDisagreement: false,
		}

		hydrated = {
			record,
			...(unitMatched != null ? { unitMatched } : {}),
			...(certified != null ? { certified } : {}),
		}
	}

	return {
		lat: row.lat,
		lon: row.lon,
		source: row.source,
		release: row.release,
		...(sourceSnapshotDate ? { sourceSnapshotDate } : {}),
		localityNorm: row.locality_norm || null,
		postcode: row.postcode || null,
		matchedNumber,
		numberMatch,
		matchedStreet,
		streetMatch,
		...(sourceRecordID ? { sourceRecordID } : {}),
		...(externalIDs ? { externalIDs } : {}),
		...hydrated,
	}
}
