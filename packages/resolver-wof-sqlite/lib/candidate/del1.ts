// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { sql, type Kysely } from "kysely"

import { CANDIDATE_DEL1_TABLE, del1Keys } from "#candidate/del1/keys"
import { hasColumn } from "#sqlite-utils"

/**
 * Minimum population for primary sub-region places in {@link CANDIDATE_DEL1_TABLE}.
 */
export const CANDIDATE_DEL1_MIN_POPULATION = 5000

/**
 * Minimum population for prominent non-primary exonyms and variants indexed in {@link CANDIDATE_DEL1_TABLE}.
 */
export const CANDIDATE_DEL1_EXONYM_MIN_POPULATION = 50_000

const UNCONDITIONAL_PLACETYPES = ["country", "region", "macroregion"] as const

const POPULATED_PLACETYPES = ["county", "macrocounty", "locality", "borough", "localadmin"] as const

/**
 * One SymSpell 1-delete index entry.
 *
 * Each row maps a 0- or 1-character deletion back to its canonical `candidate.name_key`.
 */
export interface CandidateDel1Table {
	del_key: string
	name_key: string
}

/**
 * Counts produced by {@link createCandidateDel1}.
 */
export interface CandidateDel1Result {
	/**
	 * Distinct prominent `name_key` values indexed.
	 */
	keys: number
	/**
	 * Total `(del_key, name_key)` rows written to {@link CANDIDATE_DEL1_TABLE}.
	 */
	rows: number
}

async function createCandidateDel1Table<DB>(db: Kysely<DB>): Promise<void> {
	await db.schema
		.createTable(CANDIDATE_DEL1_TABLE)
		.addColumn("del_key", "text", (c) => c.notNull())
		.addColumn("name_key", "text", (c) => c.notNull())
		.addPrimaryKeyConstraint("candidate_del1_pk", ["del_key", "name_key"])
		.modifyEnd(sql`without rowid`)
		.execute()
}

/**
 * Build (or rebuild) {@link CANDIDATE_DEL1_TABLE} from the materialized `candidate` table.
 *
 * Indexes distinct primary `name_key` values for countries, regions, macroregions,
 * and counties, macrocounties, localities, boroughs, and localadmins with population >= 5,000,
 * plus prominent non-primary exonyms/variants with population >= 50,000.
 * Call after `candidate` is materialized and any key folds have run.
 */
export async function createCandidateDel1<DB>(db: DatabaseClient<DB>): Promise<CandidateDel1Result> {
	await db.schema.dropTable(CANDIDATE_DEL1_TABLE).ifExists().execute()
	await createCandidateDel1Table(db)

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

	const insertRow = db.prepare(`INSERT OR IGNORE INTO ${CANDIDATE_DEL1_TABLE} (del_key, name_key) VALUES (?, ?)`)

	let keys = 0
	let rows = 0

	db.exec("BEGIN")

	try {
		for (const row of selectProminent.iterate(
			CANDIDATE_DEL1_MIN_POPULATION,
			CANDIDATE_DEL1_EXONYM_MIN_POPULATION
		) as Iterable<{ name_key: string }>) {
			const nameKey = String(row.name_key)
			const deletes = del1Keys(nameKey)

			if (!deletes.length) continue

			keys++

			for (const delKey of deletes) {
				insertRow.run(delKey, nameKey)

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
