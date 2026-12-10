// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	REGION_AND_COARSER_PLACETYPES,
	SUB_LOCALITY_PLACETYPES,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { sql, type Kysely } from "kysely"

/**
 * Name of the clustered `WITHOUT ROWID` ranked prefix autocomplete table in `candidate.db`.
 *
 * Each 1–4 character prefix stores its top {@link CANDIDATE_PREFIX_TOP_K} ranked candidates.
 * Lookups answer `WHERE prefix = ? ORDER BY neg_rank ASC LIMIT ?` in one range read.
 */
export const CANDIDATE_PREFIX_TABLE = "candidate_prefix"

/**
 * Minimum Unicode code-point prefix length indexed in {@link CANDIDATE_PREFIX_TABLE}.
 *
 * A 1-code-point minimum enables per-character suggestions (`"S"`, `"P"`, `"N"`, `"東"`).
 */
export const CANDIDATE_PREFIX_MIN_LEN = 1

/**
 * Maximum Unicode code-point prefix length indexed in {@link CANDIDATE_PREFIX_TABLE}.
 */
export const CANDIDATE_PREFIX_MAX_LEN = 4

/**
 * Maximum ranked candidates retained per `(prefix)` bucket in {@link CANDIDATE_PREFIX_TABLE}.
 */
export const CANDIDATE_PREFIX_TOP_K = 24

/**
 * One pre-ranked prefix autocomplete row stored in {@link CANDIDATE_PREFIX_TABLE}.
 */
export interface CandidatePrefixTable {
	prefix: string
	neg_rank: number
	spr_id: number
	name: string
	matched_name: string | null
	parent_label: string
	placetype_id: number
	country_id: number
	latitude: number
	longitude: number
}

/**
 * Counts produced by {@link createCandidatePrefix}.
 */
export interface CandidatePrefixResult {
	prefixes: number
	rows: number
}

/**
 * Extracts the normalized 2–4 code-point prefixes of `nameKey` (and 1-char prefixes for CJK/Hangul).
 */
export function candidatePrefixesOf(nameKey: string): string[] {
	const chars = Array.from(nameKey.trim())

	if (!chars.length) return []

	const out: string[] = []
	const maxLen = Math.min(CANDIDATE_PREFIX_MAX_LEN, chars.length)

	for (let len = CANDIDATE_PREFIX_MIN_LEN; len <= maxLen; len++) {
		const prefix = chars.slice(0, len).join("").trimEnd()

		if (prefix.length >= CANDIDATE_PREFIX_MIN_LEN && !out.includes(prefix)) {
			out.push(prefix)
		}
	}

	return out
}

/**
 * Creates the clustered `WITHOUT ROWID` {@link CANDIDATE_PREFIX_TABLE}.
 */
export async function createCandidatePrefixTable<DB>(db: Kysely<DB>): Promise<void> {
	await db.schema
		.createTable(CANDIDATE_PREFIX_TABLE)
		.addColumn("prefix", "text", (c) => c.notNull())
		.addColumn("neg_rank", "real", (c) => c.notNull())
		.addColumn("spr_id", "integer", (c) => c.notNull())
		.addColumn("name", "text", (c) => c.notNull())
		.addColumn("matched_name", "text")
		.addColumn("parent_label", "text", (c) => c.notNull())
		.addColumn("placetype_id", "integer", (c) => c.notNull())
		.addColumn("country_id", "integer", (c) => c.notNull())
		.addColumn("latitude", "real", (c) => c.notNull())
		.addColumn("longitude", "real", (c) => c.notNull())
		.addPrimaryKeyConstraint("candidate_prefix_pk", ["prefix", "neg_rank", "spr_id"])
		.modifyEnd(sql`without rowid`)
		.execute()
}

interface PrefixBucketEntry {
	negRank: number
	sprID: number
	name: string
	matchedName: string | null
	placetypeID: number
	countryID: number
	latitude: number
	longitude: number
}

/**
 * Builds or rebuilds {@link CANDIDATE_PREFIX_TABLE} from `candidate` and `candidate_ancestor`.
 *
 * It keeps the top {@link CANDIDATE_PREFIX_TOP_K} places per 1–4 code-point prefix by `neg_rank`.
 */
export async function createCandidatePrefix<DB>(
	db: DatabaseClient<DB>,
	topK = CANDIDATE_PREFIX_TOP_K
): Promise<CandidatePrefixResult> {
	await db.schema.dropTable(CANDIDATE_PREFIX_TABLE).ifExists().execute()
	await createCandidatePrefixTable(db)

	const placetypes = new Map<number, string>(
		(db.prepare("SELECT id, placetype FROM placetype_codes").all() as Array<{ id: number; placetype: string }>).map(
			(row) => [Number(row.id), String(row.placetype)]
		)
	)

	const countries = new Map<number, string>(
		(db.prepare("SELECT id, code FROM country_codes").all() as Array<{ id: number; code: string }>).map((row) => [
			Number(row.id),
			String(row.code).toUpperCase(),
		])
	)

	const selectRows = db.prepare(
		"SELECT name_key, spr_id, name, placetype_id, country_id, neg_rank, latitude, longitude, is_primary " +
			"FROM candidate " +
			"WHERE name_key IS NOT NULL AND name IS NOT NULL AND latitude IS NOT NULL AND longitude IS NOT NULL " +
			"AND (is_primary = 1 OR name_kind IN ('preferred', 'exonym') OR name_role = 'foreign-script') " +
			"ORDER BY neg_rank ASC, is_primary DESC, spr_id ASC"
	)

	const buckets = new Map<string, { ids: Set<number>; entries: PrefixBucketEntry[] }>()

	for (const row of selectRows.iterate() as Iterable<{
		name_key: string
		spr_id: number
		name: string
		placetype_id: number
		country_id: number
		neg_rank: number
		latitude: number
		longitude: number
		is_primary: number | null
	}>) {
		const nameKey = String(row.name_key)
		const sprID = Number(row.spr_id)
		const prefixes = candidatePrefixesOf(nameKey)

		if (!prefixes.length) continue

		const name = String(row.name)
		const matchedName = row.is_primary === 1 ? null : nameKey

		for (const prefix of prefixes) {
			let bucket = buckets.get(prefix)

			if (!bucket) {
				bucket = { ids: new Set<number>(), entries: [] }
				buckets.set(prefix, bucket)
			}

			if (bucket.entries.length >= topK || bucket.ids.has(sprID)) continue

			bucket.ids.add(sprID)

			bucket.entries.push({
				negRank: Number(row.neg_rank),
				sprID,
				name,
				matchedName,
				placetypeID: Number(row.placetype_id),
				countryID: Number(row.country_id),
				latitude: Number(row.latitude),
				longitude: Number(row.longitude),
			})
		}
	}

	const hasAncestors = Boolean(
		db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'candidate_ancestor' LIMIT 1").get()
	)

	const ancestorStmt = hasAncestors
		? db.prepare(
				"SELECT parent_name, parent_placetype_id FROM candidate_ancestor WHERE spr_id = ? AND is_primary = 1 ORDER BY depth ASC"
			)
		: null

	const parentLabelCache = new Map<number, string>()

	const parentLabelFor = (sprID: number, placetypeID: number, countryID: number): string => {
		const cached = parentLabelCache.get(sprID)

		if (cached !== undefined) return cached

		const placetype = placetypes.get(placetypeID) ?? ""
		const country = countries.get(countryID) ?? ""
		const parts: string[] = []

		if (ancestorStmt) {
			const ancestors = ancestorStmt.all(sprID) as Array<{ parent_name: string; parent_placetype_id: number }>

			for (const ancestor of ancestors) {
				const ancestorType = placetypes.get(Number(ancestor.parent_placetype_id)) ?? ""

				const include =
					(ancestorType === "locality" && SUB_LOCALITY_PLACETYPES.has(placetype)) ||
					(ancestorType !== "country" && REGION_AND_COARSER_PLACETYPES.has(ancestorType))

				if (include && ancestor.parent_name && !parts.includes(ancestor.parent_name)) {
					parts.push(String(ancestor.parent_name))
				}
			}
		}

		if (country && placetype !== "country" && !parts.includes(country)) {
			parts.push(country)
		}

		const label = parts.join(", ")

		parentLabelCache.set(sprID, label)

		return label
	}

	const insertRow = db.prepare(
		`INSERT OR IGNORE INTO ${CANDIDATE_PREFIX_TABLE} ` +
			"(prefix, neg_rank, spr_id, name, matched_name, parent_label, placetype_id, country_id, latitude, longitude) " +
			"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
	)

	let rows = 0
	const sortedPrefixes = [...buckets.keys()].toSorted()

	db.exec("BEGIN")

	try {
		for (const prefix of sortedPrefixes) {
			const bucket = buckets.get(prefix)!

			for (const entry of bucket.entries) {
				insertRow.run(
					prefix,
					entry.negRank,
					entry.sprID,
					entry.name,
					entry.matchedName,
					parentLabelFor(entry.sprID, entry.placetypeID, entry.countryID),
					entry.placetypeID,
					entry.countryID,
					entry.latitude,
					entry.longitude
				)

				rows++
			}
		}

		db.exec("COMMIT")
	} catch (error) {
		db.exec("ROLLBACK")
		throw error
	}

	return { prefixes: sortedPrefixes.length, rows }
}
