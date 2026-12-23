// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Primary-key `candidate.db` alias preloader for strict ranker gold verification.
 *
 * Queries only the unique folded `name_key` values present in an evaluation split.
 * Uses exact clustered-PK seeks (`WHERE name_key IN (...)`) and never scans `candidate`.
 */

import {
	CANDIDATE_KEY_FOLD_TABLE,
	composeCandidateKeyFold,
} from "@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { regionKeys } from "@mailwoman/resolver-wof-sqlite/labels/region"
import { normalizeLocalityForKey, type NameKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"

import type { CorrectionEvalCase, ExpectedComponents } from "#tools/eval-harness/correction/schema"

const SQLITE_IN_BATCH_SIZE = 500

const REGION_TIER_PLACETYPES: ReadonlySet<string> = new Set([
	"region",
	"macroregion",
	"prefecture",
	"state",
	"province",
])

/**
 * One preloaded `candidate.db` row proving that a folded `name_key` belongs to `sprID`.
 */
export interface WOFAliasVerificationRecord {
	readonly sprID: number
	readonly countryCode: string
	readonly regionID: number
	readonly placetype: string
	readonly isPrimary: boolean
	readonly lat: number | null
	readonly lon: number | null
}

/**
 * Compact serializable index mapping folded `name_key`s to verified `candidate.db` rows
 * and region-name keys to valid region `spr_id`s.
 */
export interface WOFAliasVerificationIndex {
	readonly keyFolds: readonly string[]
	readonly byNameKey: Readonly<Record<string, readonly WOFAliasVerificationRecord[]>>
	readonly regionIDsByCountryAndKey: Readonly<Record<string, readonly number[]>>
}

function componentText(components: ExpectedComponents | null, key: string): string | null {
	if (components == null) return null

	const raw = components[key]

	if (raw == null) return null

	const text = Array.isArray(raw) ? raw.join(" ").trim() : raw.trim()

	return text.length ? text : null
}

/**
 * Computes the `candidate.db` `name_key` for `raw` under `keyFolds`, or `null` when empty.
 */
export function foldAliasLookupKey(raw: string | null | undefined, keyFolds: readonly string[] = []): string | null {
	if (!raw?.trim()) return null

	const normalized = normalizeLocalityForKey(raw)

	if (!normalized) return null

	const applyFold = composeCandidateKeyFold(keyFolds)

	return applyFold(normalized as NameKey)
}

/**
 * Collects all folded `name_key`s and region keys needed to verify `item` against `candidate.db`.
 */
export function collectExpectedLookupKeysForCase(
	item: CorrectionEvalCase,
	keyFolds: readonly string[] = []
): {
	readonly placeNameKeys: readonly string[]
	readonly regionNameKeys: readonly string[]
	readonly countryCode: string
} {
	const applyFold = composeCandidateKeyFold(keyFolds)
	const placeSet = new Set<string>()
	const regionSet = new Set<string>()
	const countryCode = item.country.trim().toUpperCase()

	const addPlace = (raw: string | null): void => {
		if (!raw) return

		const normalized = normalizeLocalityForKey(raw)

		if (normalized) {
			placeSet.add(applyFold(normalized as NameKey))
		}
	}

	const addRegion = (raw: string | null): void => {
		if (!raw) return

		addPlace(raw)

		const normalized = normalizeLocalityForKey(raw)

		if (normalized) {
			regionSet.add(applyFold(normalized as NameKey))
		}

		for (const expanded of regionKeys(raw, countryCode === "ZZ" ? null : countryCode)) {
			const normExpanded = normalizeLocalityForKey(expanded)

			if (normExpanded) {
				regionSet.add(applyFold(normExpanded as NameKey))
			}
		}
	}

	addPlace(componentText(item.expectedComponents, "locality"))
	addPlace(componentText(item.expectedComponents, "dependent_locality"))
	addPlace(componentText(item.expectedComponents, "subregion"))
	addPlace(componentText(item.expectedComponents, "county"))
	addPlace(componentText(item.expectedComponents, "venue"))
	addRegion(componentText(item.expectedComponents, "region"))
	addRegion(componentText(item.expectedComponents, "prefecture"))

	return {
		placeNameKeys: [...placeSet],
		regionNameKeys: [...regionSet],
		countryCode,
	}
}

function readKeyFolds(db: DatabaseClient<CandidateDatabase>): string[] {
	try {
		const rows = db.prepare(`SELECT fold FROM ${CANDIDATE_KEY_FOLD_TABLE} ORDER BY fold`).all() as Array<{
			fold: string
		}>

		return rows.map((row) => row.fold)
	} catch {
		return []
	}
}

/**
 * Preloads verified WOF alias rows and region IDs for every unique expected name across `cases`.
 *
 * Uses batched exact clustered-PK seeks (`WHERE name_key IN (...)`) on `candidate.db`.
 */
export async function preloadWOFAliasVerificationIndex(
	dbPath: PathBuilderLike,
	cases: readonly CorrectionEvalCase[]
): Promise<WOFAliasVerificationIndex> {
	using db = new DatabaseClient<CandidateDatabase>(dbPath.toString(), { readOnly: true })

	const keyFolds = readKeyFolds(db)
	const allKeys = new Set<string>()
	const wantedRegionKeys = new Set<string>()

	for (const item of cases) {
		const collected = collectExpectedLookupKeysForCase(item, keyFolds)

		for (const key of collected.placeNameKeys) {
			allKeys.add(key)
		}

		for (const key of collected.regionNameKeys) {
			allKeys.add(key)
			wantedRegionKeys.add(key)
		}
	}

	if (!allKeys.size) {
		return { keyFolds, byNameKey: {}, regionIDsByCountryAndKey: {} }
	}

	const [countryRows, placetypeRows] = await Promise.all([
		db.selectFrom("country_codes").select(["id", "code"]).execute(),
		db.selectFrom("placetype_codes").select(["id", "placetype"]).execute(),
	])

	const countryByID = new Map<number, string>()

	for (const row of countryRows) {
		countryByID.set(Number(row.id), row.code.trim().toUpperCase())
	}

	const placetypeByID = new Map<number, string>()

	for (const row of placetypeRows) {
		placetypeByID.set(Number(row.id), row.placetype.trim().toLowerCase())
	}

	const byNameKey: Record<string, WOFAliasVerificationRecord[]> = {}
	const regionSets = new Map<string, Set<number>>()
	const uniqueKeys = [...allKeys]

	for (let offset = 0; offset < uniqueKeys.length; offset += SQLITE_IN_BATCH_SIZE) {
		const chunk = uniqueKeys.slice(offset, offset + SQLITE_IN_BATCH_SIZE) as NameKey[]

		const rows = await db
			.selectFrom("candidate")
			.select(["name_key", "country_id", "region_id", "placetype_id", "spr_id", "is_primary", "latitude", "longitude"])
			.where("name_key", "in", chunk)
			.execute()

		for (const row of rows) {
			const countryCode = countryByID.get(Number(row.country_id)) ?? ""
			const placetype = placetypeByID.get(Number(row.placetype_id)) ?? ""
			const sprID = Number(row.spr_id)
			const regionID = Number(row.region_id)

			const record: WOFAliasVerificationRecord = {
				sprID,
				countryCode,
				regionID,
				placetype,
				isPrimary: Number(row.is_primary) === 1,
				lat: typeof row.latitude === "number" && Number.isFinite(row.latitude) ? row.latitude : null,
				lon: typeof row.longitude === "number" && Number.isFinite(row.longitude) ? row.longitude : null,
			}

			const bucket = byNameKey[row.name_key]

			if (bucket) {
				bucket.push(record)
			} else {
				byNameKey[row.name_key] = [record]
			}

			if (wantedRegionKeys.has(row.name_key) && REGION_TIER_PLACETYPES.has(placetype) && countryCode) {
				const composite = `${countryCode}|${row.name_key}`
				let ids = regionSets.get(composite)

				if (!ids) {
					ids = new Set<number>()
					regionSets.set(composite, ids)
				}

				ids.add(sprID)
			}
		}
	}

	const regionIDsByCountryAndKey: Record<string, number[]> = {}

	for (const [key, ids] of regionSets) {
		regionIDsByCountryAndKey[key] = [...ids].toSorted((a, b) => a - b)
	}

	return {
		keyFolds,
		byNameKey,
		regionIDsByCountryAndKey,
	}
}

/**
 * Extracts only the entries relevant to one case from a split {@link WOFAliasVerificationIndex}.
 *
 * Keeps worker IPC payloads compact while providing identical verification coverage.
 */
export function filterWOFAliasIndexForCase(
	index: WOFAliasVerificationIndex | null | undefined,
	item: CorrectionEvalCase
): WOFAliasVerificationIndex | null {
	if (index == null) return null

	const collected = collectExpectedLookupKeysForCase(item, index.keyFolds)
	const byNameKey: Record<string, readonly WOFAliasVerificationRecord[]> = {}
	const regionIDsByCountryAndKey: Record<string, readonly number[]> = {}
	let hasAny = false

	for (const key of collected.placeNameKeys) {
		const rows = index.byNameKey[key]

		if (rows?.length) {
			byNameKey[key] = rows
			hasAny = true
		}
	}

	for (const key of collected.regionNameKeys) {
		const rows = index.byNameKey[key]

		if (rows?.length && !byNameKey[key]) {
			byNameKey[key] = rows
			hasAny = true
		}

		const composite = `${collected.countryCode}|${key}`
		const regionIDs = index.regionIDsByCountryAndKey[composite]

		if (regionIDs?.length) {
			regionIDsByCountryAndKey[composite] = regionIDs
			hasAny = true
		}
	}

	return hasAny ? { keyFolds: index.keyFolds, byNameKey, regionIDsByCountryAndKey } : null
}
