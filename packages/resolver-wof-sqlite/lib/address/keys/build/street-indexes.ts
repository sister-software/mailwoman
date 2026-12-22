// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Street alias, Pigeonhole core, and multilingual skeleton table builders for `lookup.db`.
 *
 * Rows stream through JavaScript into temporary tables before each sorted bulk insert
 * so Node's `node:sqlite` UDF handle scope never retains millions of strings across
 * a single `db.exec` call on large national registers.
 */

import { isEligibleSkeleton, streetSkeleton } from "@mailwoman/codex/names/skeleton"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

import type { AddressLookupDatabase } from "#address/keys/schema"
import { canonicalStreetKey, parseCanonicalStreetKey, reverseCodePoints } from "#labels/street/canonical"
import { streetLocaleForCountry } from "#labels/street/locale"
import { streetLocaleForSurface } from "#labels/street/normalize"

const BATCH_COMMIT_ROWS = 200_000

interface AliasSourceRow {
	scope: string
	street: string
	raw: string | null
	country: string | null
	status: string | null
	superseded_by: string | null
}

interface AliasTableRow {
	scope: string
	street_canon: string
	street: string
	status: string | null
	superseded_by: string | null
}

interface AliasCountryRow extends AliasTableRow {
	country: string | null
}

/**
 * Populates `street_alias_*`, `street_core_*`, and `street_skel_*` from the attached `staged`
 * database without invoking JavaScript UDFs inside a multi-million-row SQL statement.
 */
export function populateLookupStreetIndexes(db: DatabaseClient<AddressLookupDatabase>): void {
	const hasStagedAliases = db.prepare("SELECT 1 FROM staged.stage_alias LIMIT 1").get() != null

	for (const [table, level] of [
		["street_alias_postcode", "key_postcode"],
		["street_alias_locality", "key_locality"],
	] as const) {
		db.exec(
			"CREATE TEMP TABLE alias_work (" +
				"scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, " +
				"status TEXT, superseded_by TEXT)"
		)

		const insertAlias = db.prepare(
			"INSERT INTO temp.alias_work (scope, street_canon, street, status, superseded_by) VALUES (?, ?, ?, ?, ?)"
		)

		const streamAliases = (sqlQuery: string): void => {
			let pending = 0

			db.exec("BEGIN")

			try {
				for (const row of db.prepare(sqlQuery).iterate() as Iterable<AliasSourceRow>) {
					if (typeof row.raw !== "string" || !row.raw) continue

					const locale = streetLocaleForCountry(typeof row.country === "string" ? row.country : "")
					const streetCanon = canonicalStreetKey(row.raw, locale).key

					if (!streetCanon) continue

					insertAlias.run(row.scope, streetCanon, row.street, row.status ?? null, row.superseded_by ?? null)

					if (++pending >= BATCH_COMMIT_ROWS) {
						db.exec("COMMIT; BEGIN")
						pending = 0
					}
				}

				db.exec("COMMIT")
			} catch (error) {
				db.exec("ROLLBACK")

				throw error
			}
		}

		streamAliases(
			`SELECT DISTINCT s.scope, s.street, a.street_raw AS raw, a.country, a.status, a.superseded_by
			 FROM staged.stage s JOIN staged.address a USING (address_id)
			 WHERE s.level = '${level}'`
		)

		if (hasStagedAliases) {
			streamAliases(
				`SELECT DISTINCT s.scope, s.street, sa.alias_raw AS raw, a.country, sa.status, sa.superseded_by
				 FROM staged.stage s
				 JOIN staged.address a USING (address_id)
				 JOIN staged.stage_alias sa USING (address_id)
				 WHERE s.level = '${level}'`
			)
		}

		db.exec(
			`INSERT OR IGNORE INTO ${table} (scope, street_canon, street, status, superseded_by)
			 SELECT scope, street_canon, street, status, superseded_by
			 FROM temp.alias_work
			 ORDER BY scope, street_canon, street`
		)

		db.exec("DROP TABLE temp.alias_work")
	}

	const stagedCountries = (
		db.prepare("SELECT DISTINCT country FROM staged.address WHERE country IS NOT NULL").all() as Array<{
			country: string
		}>
	).map((row) => String(row.country))

	const singleCountry = stagedCountries.length === 1 ? stagedCountries[0]! : null

	for (const [aliasTable, coreTable, skelTable, level] of [
		["street_alias_postcode", "street_core_postcode", "street_skel_postcode", "key_postcode"],
		["street_alias_locality", "street_core_locality", "street_skel_locality", "key_locality"],
	] as const) {
		db.exec(
			"CREATE TEMP TABLE core_work (" +
				"scope TEXT NOT NULL, rev_flag INTEGER NOT NULL, core_key TEXT NOT NULL, " +
				"street_canon TEXT NOT NULL, street TEXT NOT NULL, status TEXT, superseded_by TEXT)"
		)

		const insertCore = db.prepare(
			"INSERT INTO temp.core_work (scope, rev_flag, core_key, street_canon, street, status, superseded_by) " +
				"VALUES (?, ?, ?, ?, ?, ?, ?)"
		)

		let pendingCore = 0

		db.exec("BEGIN")

		try {
			for (const row of db
				.prepare(`SELECT scope, street_canon, street, status, superseded_by FROM ${aliasTable}`)
				.iterate() as Iterable<AliasTableRow>) {
				if (!row.street_canon) continue

				const core = parseCanonicalStreetKey(row.street_canon).core

				if (!core) continue

				const status = row.status ?? null
				const supersededBy = row.superseded_by ?? null

				insertCore.run(row.scope, 0, core, row.street_canon, row.street, status, supersededBy)

				pendingCore++

				const reversed = reverseCodePoints(core)

				if (reversed) {
					insertCore.run(row.scope, 1, reversed, row.street_canon, row.street, status, supersededBy)

					pendingCore++
				}

				if (pendingCore >= BATCH_COMMIT_ROWS) {
					db.exec("COMMIT; BEGIN")
					pendingCore = 0
				}
			}

			db.exec("COMMIT")
		} catch (error) {
			db.exec("ROLLBACK")

			throw error
		}

		db.exec(
			`INSERT OR IGNORE INTO ${coreTable} (scope, rev_flag, core_key, street_canon, street, status, superseded_by)
			 SELECT scope, rev_flag, core_key, street_canon, street, status, superseded_by
			 FROM temp.core_work
			 ORDER BY scope, rev_flag, core_key, street_canon, street`
		)

		db.exec("DROP TABLE temp.core_work")

		db.exec(
			"CREATE TEMP TABLE skel_work (" +
				"scope TEXT NOT NULL, skel_key TEXT NOT NULL, street_canon TEXT NOT NULL, " +
				"street TEXT NOT NULL, status TEXT, superseded_by TEXT)"
		)

		const insertSkel = db.prepare(
			"INSERT INTO temp.skel_work (scope, skel_key, street_canon, street, status, superseded_by) " +
				"VALUES (?, ?, ?, ?, ?, ?)"
		)

		let pendingSkel = 0

		db.exec("BEGIN")

		try {
			if (singleCountry !== null) {
				const baseLocale = streetLocaleForCountry(singleCountry)

				for (const row of db
					.prepare(`SELECT scope, street_canon, street, status, superseded_by FROM ${aliasTable}`)
					.iterate() as Iterable<AliasTableRow>) {
					if (!row.street_canon) continue

					const core = parseCanonicalStreetKey(row.street_canon).core

					if (!core) continue

					const surface = row.street || core
					const effectiveLocale = streetLocaleForSurface(surface, baseLocale)
					const skel = streetSkeleton(core, effectiveLocale)

					if (!isEligibleSkeleton(skel)) continue

					insertSkel.run(row.scope, skel, row.street_canon, row.street, row.status ?? null, row.superseded_by ?? null)

					if (++pendingSkel >= BATCH_COMMIT_ROWS) {
						db.exec("COMMIT; BEGIN")
						pendingSkel = 0
					}
				}
			} else {
				const multiCountryQuery = `SELECT a.scope, a.street_canon, a.street, sc.country, a.status, a.superseded_by
					 FROM ${aliasTable} a
					 JOIN (
					   SELECT DISTINCT s.scope, s.street, ad.country
					   FROM staged.stage s JOIN staged.address ad USING (address_id)
					   WHERE s.level = '${level}'
					 ) sc ON sc.scope = a.scope AND sc.street = a.street`

				for (const row of db.prepare(multiCountryQuery).iterate() as Iterable<AliasCountryRow>) {
					if (!row.street_canon) continue

					const core = parseCanonicalStreetKey(row.street_canon).core

					if (!core) continue

					const baseLocale = streetLocaleForCountry(typeof row.country === "string" ? row.country : "")
					const surface = row.street || core
					const effectiveLocale = streetLocaleForSurface(surface, baseLocale)
					const skel = streetSkeleton(core, effectiveLocale)

					if (!isEligibleSkeleton(skel)) continue

					insertSkel.run(row.scope, skel, row.street_canon, row.street, row.status ?? null, row.superseded_by ?? null)

					if (++pendingSkel >= BATCH_COMMIT_ROWS) {
						db.exec("COMMIT; BEGIN")
						pendingSkel = 0
					}
				}
			}

			db.exec("COMMIT")
		} catch (error) {
			db.exec("ROLLBACK")

			throw error
		}

		db.exec(
			`INSERT OR IGNORE INTO ${skelTable} (scope, skel_key, street_canon, street, status, superseded_by)
			 SELECT scope, skel_key, street_canon, street, status, superseded_by
			 FROM temp.skel_work
			 ORDER BY scope, skel_key, street_canon, street`
		)

		db.exec("DROP TABLE temp.skel_work")
	}
}
