// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Canonical `detail.db` record assembly and multi-source disagreement detection for `AddressKeyPointLookup`.
 */

import type { AddressPointRecord } from "@mailwoman/core/resolver"

import type { AddressStatementRunner } from "#address/keys/lookup"
import type { RawDetailRow } from "#address/keys/point-lookup/neighbor-suburb"
import { addressPostcodeKey } from "#address/keys/postcode"
import type { AddressSourceInfo, RankedAddressCandidate } from "#address/keys/ranking"
import { streetLocaleForCountry } from "#labels/street/locale"
import { normalizeLocalityForKey, normalizeStreetForKeyLocale } from "#labels/street/normalize"

/**
 * Reports whether multi-source candidates disagree on `street_raw`, `postcode`, or postal locality.
 */
export function detectSourceTextDisagreement(
	chosen: RankedAddressCandidate,
	candidates: readonly RankedAddressCandidate[],
	country: string
): boolean {
	const locale = streetLocaleForCountry(country)
	const chosenStreetKey = chosen.streetRaw ? normalizeStreetForKeyLocale(chosen.streetRaw, locale) : ""
	const chosenPostcodeKey = addressPostcodeKey(country, chosen.postcode)
	const chosenLocalityKey = chosen.locality ? normalizeLocalityForKey(chosen.locality) : ""

	if (chosen.names?.length) {
		const postalLocalityKeys = new Set<string>()

		for (const entry of chosen.names) {
			if (entry.level === "locality" && entry.form === "postal") {
				const key = normalizeLocalityForKey(entry.value)

				if (key) {
					postalLocalityKeys.add(key)
				}
			}
		}

		if (postalLocalityKeys.size > 1) return true
	}

	if (candidates.length <= 1) return false

	for (const candidate of candidates) {
		if (candidate === chosen || candidate.source === chosen.source) continue

		if (chosenStreetKey && candidate.streetRaw) {
			const otherStreetKey = normalizeStreetForKeyLocale(candidate.streetRaw, locale)

			if (otherStreetKey && otherStreetKey !== chosenStreetKey) return true
		}

		if (chosenPostcodeKey && candidate.postcode) {
			const otherPostcodeKey = addressPostcodeKey(country, candidate.postcode)

			if (otherPostcodeKey && otherPostcodeKey !== chosenPostcodeKey) return true
		}

		if (chosenLocalityKey && candidate.locality) {
			const otherLocalityKey = normalizeLocalityForKey(candidate.locality)

			if (otherLocalityKey && otherLocalityKey !== chosenLocalityKey) return true
		}
	}

	return false
}

/**
 * Builds the canonical {@link AddressPointRecord} payload for a ranked address-point winner.
 */
export function buildAddressPointRecord(
	chosen: RankedAddressCandidate,
	candidates: readonly RankedAddressCandidate[],
	matchedNumber: string,
	postcode: string | null,
	country: string
): AddressPointRecord | undefined {
	if (chosen.streetRaw == null) return undefined

	return {
		streetRaw: chosen.streetRaw,
		number: chosen.number ?? matchedNumber,
		unit: chosen.unit,
		postcode: chosen.postcode ?? postcode,
		locality: chosen.locality ?? null,
		...(chosen.dependentLocality != null ? { dependentLocality: chosen.dependentLocality } : {}),
		...(chosen.region != null ? { region: chosen.region } : {}),
		...(chosen.subregion != null ? { subregion: chosen.subregion } : {}),
		names: chosen.names ?? [],
		adminCode: chosen.adminCode ?? null,
		authority: chosen.authority,
		source: chosen.source,
		license: chosen.license ?? null,
		sourceRecordID: chosen.sourceRecordID ?? "",
		...(chosen.externalIDs ? { externalIDs: chosen.externalIDs } : {}),
		...(chosen.status != null ? { status: chosen.status } : {}),
		...(chosen.supersededBy != null ? { supersededBy: chosen.supersededBy } : {}),
		sourceTextDisagreement: detectSourceTextDisagreement(chosen, candidates, country),
		...(chosen.disputed ? { disputed: true } : {}),
	}
}

const DETAIL_ID_BATCH_SIZE = 500

/**
 * Optional columns probed once per opened `detail.db` handle.
 */
export interface DetailOptionalColumns {
	externalIDs: boolean
	certified: boolean
	status: boolean
	supersededBy: boolean
	disputed: boolean
}

/**
 * Inspects optional `detail.db` columns once per handle so legacy artifacts still answer safely.
 */
export async function probeDetailOptionalColumns(
	detail: AddressStatementRunner | null
): Promise<DetailOptionalColumns> {
	if (!detail) return { externalIDs: false, certified: false, status: false, supersededBy: false, disputed: false }

	const rows = await detail.query<{ name: string }>("SELECT name FROM pragma_table_info('address')", [])
	const names = new Set(rows.map((row) => String(row.name)))

	return {
		externalIDs: names.has("external_ids"),
		certified: names.has("certified"),
		status: names.has("status"),
		supersededBy: names.has("superseded_by"),
		disputed: names.has("disputed"),
	}
}

/**
 * Queries `detail.db` rows for a batch of address IDs in one `SELECT` statement per batch.
 */
export async function queryDetailRowsForIDs(
	detail: AddressStatementRunner,
	addressIDs: readonly number[],
	optionalCols: DetailOptionalColumns,
	includeScopeFields: boolean,
	includeRecord: boolean
): Promise<RawDetailRow[]> {
	if (!addressIDs.length) return []

	const columns = [
		"address_id",
		"source_record_id",
		"unit",
		"placement",
		"names",
		...(includeScopeFields || includeRecord ? ["postcode"] : []),
		...(includeRecord ? ["street_raw", "number", "admin_code", "authority"] : []),
		...(optionalCols.externalIDs ? ["external_ids"] : []),
		...(optionalCols.certified ? ["certified"] : []),
		...(optionalCols.disputed ? ["disputed"] : []),
		...(includeRecord && optionalCols.status ? ["status"] : []),
		...(includeRecord && optionalCols.supersededBy ? ["superseded_by"] : []),
	].join(", ")

	const results: RawDetailRow[] = []

	for (let offset = 0; offset < addressIDs.length; offset += DETAIL_ID_BATCH_SIZE) {
		const batch = addressIDs.slice(offset, offset + DETAIL_ID_BATCH_SIZE)
		const placeholders = batch.map(() => "?").join(", ")

		const rows = await detail.query<RawDetailRow>(
			`SELECT ${columns} FROM address WHERE address_id IN (${placeholders})`,
			batch
		)

		results.push(...rows)
	}

	return results
}

/**
 * Reads the `source` provenance table from `lookup.db`.
 */
export async function readLayerSources(runner: AddressStatementRunner): Promise<Map<number, AddressSourceInfo>> {
	const rows = await runner.query<{
		source_id: number
		name: string
		license?: string | null
		authority: string | null
		has_external_ids?: number | null
	}>("SELECT * FROM source", [])

	return new Map<number, AddressSourceInfo>(
		rows.map((row) => [
			Number(row.source_id),
			{
				sourceID: Number(row.source_id),
				name: String(row.name),
				license: row.license == null ? null : String(row.license),
				authority: row.authority == null ? null : String(row.authority),
				...(Number(row.has_external_ids ?? 0) === 1 ? { hasExternalIDs: true } : {}),
			},
		])
	)
}

/**
 * Reads the release version and optional snapshot date from `layer_manifest`.
 */
export async function readLayerVersionProvenance(
	runner: AddressStatementRunner
): Promise<{ release: string; sourceSnapshotDate: string | null }> {
	const rows = await runner.query<{ version?: unknown; source_snapshot_date?: unknown }>(
		"SELECT * FROM layer_manifest LIMIT 1",
		[]
	)

	const row = rows[0]
	const version = typeof row?.version === "string" && row.version.trim() ? row.version.trim() : null

	if (!version) throw new Error("lookup.db holds no layer_manifest version")

	const rawSnapshotDate = row?.source_snapshot_date

	const sourceSnapshotDate =
		typeof rawSnapshotDate === "string" && rawSnapshotDate.trim() ? rawSnapshotDate.trim() : null

	return { release: version, sourceSnapshotDate }
}
