// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Record-level address register snapshot differ and GeoJSON diff-feed exporter.
 *
 * Compares two sealed `detail.db` snapshots keyed by `(source_id, source_record_id)`.
 * Records lacking `source_record_id` fall back to `address_id`.
 *
 * Emits a GeoJSON `FeatureCollection` under `standard` or `google-content-partners`.
 */

import type { AddressLifecycleStatus, AddressPlacement } from "@mailwoman/core/resolver"
import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { classifyPlacement } from "@mailwoman/resolver-wof-sqlite/address/keys/ranking"
import type { PathBuilderLike } from "path-ts"

import {
	extractPrimaryLocality,
	isWithinWGS84Bounds,
	readCompanionManifest,
	readRegisterDetailRows,
	type RegisterDetailRow,
	resolveCompanionLookupDB,
} from "#register/shared"

/**
 * Supported diff-feed property schemas.
 *
 * @public
 */
export const RegisterDiffProfile = {
	Standard: "standard",
	GoogleContentPartners: "google-content-partners",
} as const

/**
 * Diff-feed profile union.
 *
 * @public
 */
export type RegisterDiffProfile = (typeof RegisterDiffProfile)[keyof typeof RegisterDiffProfile]

/**
 * All valid diff-feed profile strings.
 *
 * @public
 */
export const REGISTER_DIFF_PROFILES: readonly RegisterDiffProfile[] = Object.values(RegisterDiffProfile)

/**
 * Record-level diff operation for the `standard` profile.
 *
 * @public
 */
export type StandardDiffOperation = "added" | "modified" | "retired"

/**
 * Record-level diff operation for the `google-content-partners` profile.
 *
 * @public
 */
export type GoogleContentPartnersOperation = "ADD" | "UPDATE" | "DELETE"

/**
 * GeoJSON Point geometry for a diff feature.
 *
 * @public
 */
export interface DiffFeaturePointGeometry {
	type: "Point"
	coordinates: [lon: number, lat: number]
}

/**
 * Properties emitted on each GeoJSON Feature under `--profile standard`.
 *
 * @public
 */
export interface StandardDiffFeatureProperties {
	operation: StandardDiffOperation
	record_key: string
	address_id: number
	source_id: number
	source_record_id: string
	country: string
	street_raw: string
	number: string
	unit: string | null
	postcode: string | null
	locality: string | null
	admin_code: string | null
	placement: string | null
	placement_class: AddressPlacement | null
	authority: string | null
	status: AddressLifecycleStatus | null
	superseded_by: string | null
	snapshot_date: string | null
	changed_fields?: string[]
}

/**
 * Properties emitted on each GeoJSON Feature under `--profile google-content-partners`.
 *
 * @public
 */
export interface GoogleContentPartnersDiffFeatureProperties {
	operation: GoogleContentPartnersOperation
	source_record_id: string
	country: string
	street: string
	house_number: string
	unit: string | null
	postcode: string | null
	locality: string | null
	placement: string | null
	snapshot_date: string | null
}

/**
 * One GeoJSON Feature in an address-register diff feed.
 *
 * @public
 */
export interface RegisterDiffFeature<
	P extends StandardDiffFeatureProperties | GoogleContentPartnersDiffFeatureProperties =
		| StandardDiffFeatureProperties
		| GoogleContentPartnersDiffFeatureProperties,
> {
	type: "Feature"
	id: string
	geometry: DiffFeaturePointGeometry | null
	properties: P
}

/**
 * GeoJSON / OGC FeatureCollection representing the record-level diff between two snapshots.
 *
 * @public
 */
export interface RegisterDiffFeatureCollection<
	P extends StandardDiffFeatureProperties | GoogleContentPartnersDiffFeatureProperties =
		| StandardDiffFeatureProperties
		| GoogleContentPartnersDiffFeatureProperties,
> {
	type: "FeatureCollection"
	profile: RegisterDiffProfile
	numberMatched: number
	numberReturned: number
	timeStamp: string
	features: Array<RegisterDiffFeature<P>>
}

/**
 * Summary counts and GeoJSON diff feed returned by {@linkcode diffAddressRegisters}.
 *
 * @public
 */
export interface AddressRegisterDiffResult {
	profile: RegisterDiffProfile
	previousDBPath: string
	currentDBPath: string
	snapshotDate: string | null
	summary: {
		previousTotal: number
		currentTotal: number
		added: number
		modified: number
		retired: number
		unchanged: number
	}
	feed: RegisterDiffFeatureCollection
}

/**
 * Options for {@linkcode diffAddressRegisters}.
 *
 * @public
 */
export interface DiffAddressRegistersOptions {
	/**
	 * Output property profile (`standard` or `google-content-partners`).
	 *
	 * @defaultValue `"standard"`
	 */
	profile?: RegisterDiffProfile
	/**
	 * Optional companion `lookup.db` for `currentDetailDB`, used to read `source_snapshot_date`.
	 *
	 * Omit to auto-detect a sibling `lookup.db`.
	 * Pass `null` to skip companion reads.
	 */
	currentLookupDBPath?: PathBuilderLike | null
	/**
	 * Explicit snapshot date (`YYYY-MM-DD`) overriding `layer_manifest.source_snapshot_date`.
	 */
	snapshotDate?: string | null
	/**
	 * Optional ISO-8601 timestamp recorded in `feed.timeStamp`.
	 */
	timeStamp?: string
}

function recordKeyOf(row: RegisterDetailRow): string {
	const recordID = row.sourceRecordID.trim()

	if (recordID) {
		return `src:${row.sourceID}:${recordID}`
	}

	return `id:${row.addressID}`
}

function pointGeometryOf(row: RegisterDetailRow): DiffFeaturePointGeometry | null {
	if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon)) return null

	if (!isWithinWGS84Bounds(row.lat, row.lon)) return null

	return {
		type: "Point",
		coordinates: [row.lon, row.lat],
	}
}

function diffChangedFields(previous: RegisterDetailRow, current: RegisterDetailRow): string[] {
	const changed: string[] = []

	if (previous.country !== current.country) {
		changed.push("country")
	}

	if (previous.number !== current.number) {
		changed.push("number")
	}

	if (previous.unit !== current.unit) {
		changed.push("unit")
	}

	if (previous.streetRaw !== current.streetRaw) {
		changed.push("street_raw")
	}

	if (previous.postcode !== current.postcode) {
		changed.push("postcode")
	}

	if (previous.namesRaw !== current.namesRaw) {
		changed.push("names")
	}

	if (previous.adminCode !== current.adminCode) {
		changed.push("admin_code")
	}

	if (previous.lat !== current.lat || previous.lon !== current.lon) {
		changed.push("coordinates")
	}

	if (previous.placement !== current.placement) {
		changed.push("placement")
	}

	if (previous.authority !== current.authority) {
		changed.push("authority")
	}

	if (previous.status !== current.status) {
		changed.push("status")
	}

	if (previous.supersededBy !== current.supersededBy) {
		changed.push("superseded_by")
	}

	return changed
}

function mapGCPOperation(operation: StandardDiffOperation): GoogleContentPartnersOperation {
	switch (operation) {
		case "added":
			return "ADD"
		case "modified":
			return "UPDATE"
		case "retired":
			return "DELETE"
	}
}

function buildFeature(
	key: string,
	operation: StandardDiffOperation,
	row: RegisterDetailRow,
	profile: RegisterDiffProfile,
	snapshotDate: string | null,
	changedFields?: string[]
): RegisterDiffFeature {
	const locality = extractPrimaryLocality(row.names)
	const placement = row.placement?.trim() ? row.placement.trim() : null
	const geometry = pointGeometryOf(row)

	if (profile === RegisterDiffProfile.GoogleContentPartners) {
		const properties: GoogleContentPartnersDiffFeatureProperties = {
			operation: mapGCPOperation(operation),
			source_record_id: row.sourceRecordID.trim() || String(row.addressID),
			country: row.country,
			street: row.streetRaw,
			house_number: row.number,
			unit: row.unit,
			postcode: row.postcode,
			locality,
			placement: placement ? classifyPlacement(placement) : null,
			snapshot_date: snapshotDate,
		}

		return {
			type: "Feature",
			id: key,
			geometry,
			properties,
		}
	}

	const properties: StandardDiffFeatureProperties = {
		operation,
		record_key: key,
		address_id: row.addressID,
		source_id: row.sourceID,
		source_record_id: row.sourceRecordID,
		country: row.country,
		street_raw: row.streetRaw,
		number: row.number,
		unit: row.unit,
		postcode: row.postcode,
		locality,
		admin_code: row.adminCode,
		placement,
		placement_class: placement ? classifyPlacement(placement) : null,
		authority: row.authority,
		status: row.status,
		superseded_by: row.supersededBy,
		snapshot_date: snapshotDate,
		...(changedFields?.length ? { changed_fields: changedFields } : {}),
	}

	return {
		type: "Feature",
		id: key,
		geometry,
		properties,
	}
}

/**
 * Computes a deterministic record-level diff between two sealed `detail.db` snapshots.
 *
 * Emits a GeoJSON `FeatureCollection` containing `added`, `modified`, and `retired` records.
 *
 * @public
 */
export async function diffAddressRegisters(
	previousDetailDB: PathBuilderLike,
	currentDetailDB: PathBuilderLike,
	options: DiffAddressRegistersOptions = {}
): Promise<AddressRegisterDiffResult> {
	const profile = options.profile ?? RegisterDiffProfile.Standard
	const timeStamp = options.timeStamp ?? new Date().toISOString()

	const [previous, current] = await Promise.all([
		readRegisterDetailRows(previousDetailDB),
		readRegisterDetailRows(currentDetailDB),
	])

	let snapshotDate: string | null = options.snapshotDate ?? null

	if (snapshotDate === null) {
		const lookupDBPath = await resolveCompanionLookupDB(current.detailDBPath, options.currentLookupDBPath)

		if (lookupDBPath) {
			const { manifest } = await readCompanionManifest(lookupDBPath)

			snapshotDate = manifest?.sourceSnapshotDate ?? null
		}
	}

	const previousByKey = new Map<string, RegisterDetailRow>()
	const currentByKey = new Map<string, RegisterDetailRow>()

	for (const row of previous.rows) {
		previousByKey.set(recordKeyOf(row), row)
	}

	for (const row of current.rows) {
		currentByKey.set(recordKeyOf(row), row)
	}

	const allKeys = [...new Set([...previousByKey.keys(), ...currentByKey.keys()])].toSorted(compareByScalarValue)

	const features: RegisterDiffFeature[] = []
	let added = 0
	let modified = 0
	let retired = 0
	let unchanged = 0

	for (const key of allKeys) {
		const prevRow = previousByKey.get(key)
		const currRow = currentByKey.get(key)

		if (!prevRow && currRow) {
			added++
			features.push(buildFeature(key, "added", currRow, profile, snapshotDate))
		} else if (prevRow && !currRow) {
			retired++
			features.push(buildFeature(key, "retired", prevRow, profile, snapshotDate))
		} else if (prevRow && currRow) {
			const changedFields = diffChangedFields(prevRow, currRow)

			if (!changedFields.length) {
				unchanged++
			} else {
				modified++
				features.push(buildFeature(key, "modified", currRow, profile, snapshotDate, changedFields))
			}
		}
	}

	return {
		profile,
		previousDBPath: previous.detailDBPath,
		currentDBPath: current.detailDBPath,
		snapshotDate,
		summary: {
			previousTotal: previous.rows.length,
			currentTotal: current.rows.length,
			added,
			modified,
			retired,
			unchanged,
		},
		feed: {
			type: "FeatureCollection",
			profile,
			numberMatched: features.length,
			numberReturned: features.length,
			timeStamp,
			features,
		},
	}
}
