// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { sql, type Kysely } from "kysely"

/**
 * Name of the clustered `WITHOUT ROWID` SymSpell 1-delete index table.
 * It indexes prominent primary candidate names.
 */
export const CANDIDATE_DEL1_TABLE = "candidate_del1"

/**
 * Minimum Unicode code-point length indexed in {@link CANDIDATE_DEL1_TABLE}.
 *
 * Below four characters, single-character edits collide broadly across short names.
 */
const CANDIDATE_DEL1_MIN_LENGTH = 4

/**
 * Maximum Unicode code-point length indexed in {@link CANDIDATE_DEL1_TABLE}.
 *
 * Longer names fall back to `candidate_fts` and avoid excessive delete keys per entry.
 */
export const CANDIDATE_DEL1_MAX_LENGTH = 40

/**
 * Minimum population for sub-region administrative and locality places in {@link CANDIDATE_DEL1_TABLE}.
 */
const CANDIDATE_DEL1_MIN_POPULATION = 5000

const UNCONDITIONAL_PLACETYPES = ["country", "region", "macroregion"] as const

const POPULATED_PLACETYPES = ["county", "macrocounty", "locality", "borough", "localadmin"] as const

const HAS_LETTER_RE = /\p{L}/u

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

/**
 * Returns the first Unicode code point of `text`, or the empty string when `text` is empty.
 */
export function firstCodePoint(text: string): string {
	const cp = text.codePointAt(0)

	return typeof cp === "number" ? String.fromCodePoint(cp) : ""
}

/**
 * Computes the deduplicated SymSpell 1-delete key set (`{text} ∪ del1(text)`),
 * measured in Unicode code points.
 *
 * Returns an empty array when `text` contains no letter (skipping numeric postcodes)
 * or falls outside `[4, maxLength]` code points.
 */
export function del1Keys(text: string, maxLength = CANDIDATE_DEL1_MAX_LENGTH): string[] {
	if (!HAS_LETTER_RE.test(text)) return []

	const chars = Array.from(text)

	if (chars.length < CANDIDATE_DEL1_MIN_LENGTH || chars.length > maxLength) return []

	const seen = new Set<string>([text])

	for (let i = 0; i < chars.length; i++) {
		seen.add(chars.slice(0, i).join("") + chars.slice(i + 1).join(""))
	}

	return [...seen]
}

/**
 * Reports whether `a` and `b` lie within Damerau-Levenshtein distance 1 in code points.
 *
 * Counts one insertion, deletion, substitution, or adjacent transposition as one edit.
 */
export function isWithinOneEdit(a: string, b: string): boolean {
	if (a === b) return true

	const ca = Array.from(a)
	const cb = Array.from(b)

	if (Math.abs(ca.length - cb.length) > 1) return false

	if (ca.length === cb.length) {
		let firstMismatch = -1
		let secondMismatch = -1

		for (let i = 0; i < ca.length; i++) {
			if (ca[i] !== cb[i]) {
				if (firstMismatch === -1) {
					firstMismatch = i
				} else if (secondMismatch === -1) {
					secondMismatch = i
				} else {
					return false
				}
			}
		}

		if (secondMismatch === -1) return true

		return (
			secondMismatch === firstMismatch + 1 &&
			ca[firstMismatch] === cb[secondMismatch] &&
			ca[secondMismatch] === cb[firstMismatch]
		)
	}

	const [shorter, longer] = ca.length < cb.length ? [ca, cb] : [cb, ca]
	let i = 0
	let j = 0
	let edits = 0

	while (i < shorter.length && j < longer.length) {
		if (shorter[i] === longer[j]) {
			i++

			j++
		} else {
			edits++

			j++

			if (edits > 1) return false
		}
	}

	return true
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
 * and counties, macrocounties, localities, boroughs, and localadmins with population >= 5,000.
 * Call after `candidate` is materialized and any key folds have run.
 */
export async function createCandidateDel1<DB>(db: DatabaseClient<DB>): Promise<CandidateDel1Result> {
	await db.schema.dropTable(CANDIDATE_DEL1_TABLE).ifExists().execute()
	await createCandidateDel1Table(db)

	const unconditionalList = UNCONDITIONAL_PLACETYPES.map((p) => `'${p}'`).join(", ")
	const populatedList = POPULATED_PLACETYPES.map((p) => `'${p}'`).join(", ")

	const selectProminent = db.prepare(
		"SELECT DISTINCT c.name_key " +
			"FROM candidate c " +
			"JOIN placetype_codes pc ON pc.id = c.placetype_id " +
			"WHERE c.name_key IS NOT NULL " +
			"AND c.is_primary = 1 " +
			`AND (pc.placetype IN (${unconditionalList}) ` +
			`OR (pc.placetype IN (${populatedList}) AND c.population >= ?))`
	)

	const insertRow = db.prepare(`INSERT OR IGNORE INTO ${CANDIDATE_DEL1_TABLE} (del_key, name_key) VALUES (?, ?)`)

	let keys = 0
	let rows = 0

	db.exec("BEGIN")

	try {
		for (const row of selectProminent.iterate(CANDIDATE_DEL1_MIN_POPULATION) as Iterable<{ name_key: string }>) {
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
