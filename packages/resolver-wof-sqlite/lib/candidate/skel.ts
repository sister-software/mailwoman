// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { sql, type Kysely } from "kysely"

import { CANDIDATE_DEL1_EXONYM_MIN_POPULATION, CANDIDATE_DEL1_MIN_POPULATION } from "#candidate/del1"
import { CANDIDATE_SKEL_TABLE, candidatePlaceSkeleton } from "#candidate/skel/keys"
import { hasColumn } from "#sqlite-utils"

const UNCONDITIONAL_PLACETYPES = ["country", "region", "macroregion"] as const
const POPULATED_PLACETYPES = ["county", "macrocounty", "locality", "borough", "localadmin"] as const

/**
 * One multilingual skeleton index entry in `candidate.db`.
 *
 * Maps a deterministic `name_skel` back to its canonical `candidate.name_key`.
 */
export interface CandidateSkelTable {
	name_skel: string
	name_key: string
}

/**
 * Counts produced by {@link createCandidateSkel}.
 */
export interface CandidateSkelResult {
	/**
	 * Distinct prominent `name_key` values indexed.
	 */
	keys: number
	/**
	 * Total `(name_skel, name_key)` rows written to {@link CANDIDATE_SKEL_TABLE}.
	 */
	rows: number
}

async function createCandidateSkelTable<DB>(db: Kysely<DB>): Promise<void> {
	await db.schema
		.createTable(CANDIDATE_SKEL_TABLE)
		.addColumn("name_skel", "text", (c) => c.notNull())
		.addColumn("name_key", "text", (c) => c.notNull())
		.addPrimaryKeyConstraint("candidate_skel_pk", ["name_skel", "name_key"])
		.modifyEnd(sql`without rowid`)
		.execute()
}

/**
 * Builds or rebuilds {@link CANDIDATE_SKEL_TABLE} from the materialized `candidate` table.
 *
 * Indexes prominent primary places (population >= 5,000 or country/region/macroregion)
 * and prominent non-primary exonyms or variants (population >= 50,000).
 * Call after `candidate` is materialized and any key folds have run.
 */
export async function createCandidateSkel<DB>(db: DatabaseClient<DB>): Promise<CandidateSkelResult> {
	await db.schema.dropTable(CANDIDATE_SKEL_TABLE).ifExists().execute()
	await createCandidateSkelTable(db)

	const unconditionalList = UNCONDITIONAL_PLACETYPES.map((p) => `'${p}'`).join(", ")
	const populatedList = POPULATED_PLACETYPES.map((p) => `'${p}'`).join(", ")
	const allPlacetypesList = [...UNCONDITIONAL_PLACETYPES, ...POPULATED_PLACETYPES].map((p) => `'${p}'`).join(", ")

	const hasNameRole = hasColumn(db, "candidate", "name_role")
	const hasNameKind = hasColumn(db, "candidate", "name_kind")

	const exonymGuard = [
		...(hasNameRole ? ["(c.name_role IS NULL OR c.name_role NOT IN ('abbr', 'gloss'))"] : []),
		...(hasNameKind ? ["(c.name_kind IS NULL OR c.name_kind != 'brand')"] : []),
	]

	const exonymClause =
		`(c.is_primary = 0 AND c.population >= ? AND pc.placetype IN (${allPlacetypesList})` +
		`${exonymGuard.length ? ` AND ${exonymGuard.join(" AND ")}` : ""})`

	const selectProminent = db.prepare(
		"SELECT DISTINCT c.name_key " +
			"FROM candidate c " +
			"JOIN placetype_codes pc ON pc.id = c.placetype_id " +
			"WHERE c.name_key IS NOT NULL " +
			"AND (" +
			`(c.is_primary = 1 AND (pc.placetype IN (${unconditionalList}) OR (pc.placetype IN (${populatedList}) AND c.population >= ?))) ` +
			`OR ${exonymClause}` +
			")"
	)

	const insertRow = db.prepare(`INSERT OR IGNORE INTO ${CANDIDATE_SKEL_TABLE} (name_skel, name_key) VALUES (?, ?)`)

	let keys = 0
	let rows = 0

	db.exec("BEGIN")

	try {
		for (const row of selectProminent.iterate(
			CANDIDATE_DEL1_MIN_POPULATION,
			CANDIDATE_DEL1_EXONYM_MIN_POPULATION
		) as Iterable<{ name_key: string }>) {
			const nameKey = String(row.name_key)
			const skel = candidatePlaceSkeleton(nameKey)

			if (!skel) continue

			keys++
			const info = insertRow.run(skel, nameKey)

			if (Number(info.changes) > 0) {
				rows++
			}
		}

		db.exec("COMMIT")
	} catch (error) {
		db.exec("ROLLBACK")
		throw error
	}

	return { keys, rows }
}
