// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Street alias, Pigeonhole core, and multilingual skeleton table builders for `lookup.db`.
 */

import { isEligibleSkeleton, streetSkeleton } from "@mailwoman/codex/names/skeleton"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

import type { AddressLookupDatabase } from "#address/keys/schema"
import { canonicalStreetKey, parseCanonicalStreetKey, reverseCodePoints } from "#labels/street/canonical"
import { streetLocaleForCountry } from "#labels/street/locale"
import { streetLocaleForSurface } from "#labels/street/normalize"

/**
 * Registers the deterministic street-key SQLite functions and populates `street_alias_*`,
 * `street_core_*`, and `street_skel_*` from the attached `staged` database.
 */
export function populateLookupStreetIndexes(db: DatabaseClient<AddressLookupDatabase>): void {
	db.function("canonical_street_key", { deterministic: true }, (streetRaw: unknown, country: unknown): string => {
		if (typeof streetRaw !== "string" || !streetRaw) return ""

		const locale = streetLocaleForCountry(typeof country === "string" ? country : "")

		return canonicalStreetKey(streetRaw, locale).key
	})

	db.function("street_core_of", { deterministic: true }, (streetCanon: unknown): string => {
		if (typeof streetCanon !== "string" || !streetCanon) return ""

		return parseCanonicalStreetKey(streetCanon).core
	})

	db.function("reverse_codepoints", { deterministic: true }, (text: unknown): string => {
		if (typeof text !== "string" || !text) return ""

		return reverseCodePoints(text)
	})

	db.function(
		"street_skel_of",
		{ deterministic: true },
		(streetCanon: unknown, streetSurface: unknown, country: unknown): string => {
			if (typeof streetCanon !== "string" || !streetCanon) return ""

			const core = parseCanonicalStreetKey(streetCanon).core

			if (!core) return ""

			const baseLocale = streetLocaleForCountry(typeof country === "string" ? country : "")
			const surface = typeof streetSurface === "string" && streetSurface ? streetSurface : core
			const effectiveLocale = streetLocaleForSurface(surface, baseLocale)
			const skel = streetSkeleton(core, effectiveLocale)

			return isEligibleSkeleton(skel) ? skel : ""
		}
	)

	for (const [table, level] of [
		["street_alias_postcode", "key_postcode"],
		["street_alias_locality", "key_locality"],
	] as const) {
		db.exec(
			`INSERT OR IGNORE INTO ${table} (scope, street_canon, street, status, superseded_by)
			 SELECT scope, street_canon, street, status, superseded_by FROM (
			   SELECT scope, canonical_street_key(street_raw, country) AS street_canon, street, status, superseded_by
			   FROM (
			     SELECT DISTINCT s.scope, s.street, a.street_raw, a.country, a.status, a.superseded_by
			     FROM staged.stage s JOIN staged.address a USING (address_id)
			     WHERE s.level = '${level}'
			   )
			 )
			 WHERE street_canon != ''
			 ORDER BY scope, street_canon, street`
		)

		db.exec(
			`INSERT OR IGNORE INTO ${table} (scope, street_canon, street, status, superseded_by)
			 SELECT scope, street_canon, street, status, superseded_by FROM (
			   SELECT scope, canonical_street_key(alias_raw, country) AS street_canon, street, status, superseded_by
			   FROM (
			     SELECT DISTINCT s.scope, s.street, sa.alias_raw, a.country, sa.status, sa.superseded_by
			     FROM staged.stage s
			     JOIN staged.address a USING (address_id)
			     JOIN staged.stage_alias sa USING (address_id)
			     WHERE s.level = '${level}'
			   )
			 )
			 WHERE street_canon != ''
			 ORDER BY scope, street_canon, street`
		)
	}

	const stagedCountries = (
		db.prepare("SELECT DISTINCT country FROM staged.address WHERE country IS NOT NULL").all() as Array<{
			country: string
		}>
	).map((row) => String(row.country))

	const singleCountry = stagedCountries.length === 1 ? stagedCountries[0]!.replaceAll("'", "''") : null

	for (const [aliasTable, coreTable, skelTable, level] of [
		["street_alias_postcode", "street_core_postcode", "street_skel_postcode", "key_postcode"],
		["street_alias_locality", "street_core_locality", "street_skel_locality", "key_locality"],
	] as const) {
		db.exec(
			`INSERT OR IGNORE INTO ${coreTable} (scope, rev_flag, core_key, street_canon, street, status, superseded_by)
			 SELECT scope, rev_flag, core_key, street_canon, street, status, superseded_by FROM (
			   SELECT scope, 0 AS rev_flag, street_core_of(street_canon) AS core_key, street_canon, street, status, superseded_by
			   FROM ${aliasTable}
			   UNION ALL
			   SELECT scope, 1 AS rev_flag, reverse_codepoints(street_core_of(street_canon)) AS core_key, street_canon, street, status, superseded_by
			   FROM ${aliasTable}
			 )
			 WHERE core_key != ''
			 ORDER BY scope, rev_flag, core_key, street_canon, street`
		)

		if (singleCountry !== null) {
			db.exec(
				`INSERT OR IGNORE INTO ${skelTable} (scope, skel_key, street_canon, street, status, superseded_by)
				 SELECT scope, skel_key, street_canon, street, status, superseded_by FROM (
				   SELECT scope, street_skel_of(street_canon, street, '${singleCountry}') AS skel_key, street_canon, street, status, superseded_by
				   FROM ${aliasTable}
				 )
				 WHERE skel_key != ''
				 ORDER BY scope, skel_key, street_canon, street`
			)
		} else {
			db.exec(
				`INSERT OR IGNORE INTO ${skelTable} (scope, skel_key, street_canon, street, status, superseded_by)
				 SELECT scope, skel_key, street_canon, street, status, superseded_by FROM (
				   SELECT a.scope, street_skel_of(a.street_canon, a.street, sc.country) AS skel_key, a.street_canon, a.street, a.status, a.superseded_by
				   FROM ${aliasTable} a
				   JOIN (
				     SELECT DISTINCT s.scope, s.street, ad.country
				     FROM staged.stage s JOIN staged.address ad USING (address_id)
				     WHERE s.level = '${level}'
				   ) sc ON sc.scope = a.scope AND sc.street = a.street
				 )
				 WHERE skel_key != ''
				 ORDER BY scope, skel_key, street_canon, street`
			)
		}
	}
}
