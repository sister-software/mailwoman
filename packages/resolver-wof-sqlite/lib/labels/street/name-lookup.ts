// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The SQLite backend for {@link StreetLocalityEvidence}.
 *
 *   Reads a street-name index (the FR instance is BAN `street-centroids-fr.db`,
 *   a `street_centroid` table of `street_norm × locality_base × postcode` rows)
 *   and answers "does this street surface exist as a name" for the k-best rerank.
 *   It is sync-by-interface and read-only, uses prepared statements.
 *
 *   It also degrades gracefully on a tableless extract, following the same reader
 *   discipline as `AddressPointSqliteLookup`.
 *
 *   The fold interface: the surface is folded with {@link foldStreetSurface}
 *   (the shared function), so the DB's `street_norm` column must have been built with
 *   that same fold or every hyphenated or apostrophe'd street silently misses.
 *   The column also needs a `street_norm` index before this backend is wired in production.
 */

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { foldStreetSurface, type StreetEvidenceScope, type StreetLocalityEvidence } from "@mailwoman/resolver"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { SQLiteLookup } from "@mailwoman/sqlite/lookup"
import type { PathBuilderLike } from "path-ts"

import type { WOFDatabase } from "#schema"
import { hasColumn, hasTable } from "#sqlite-utils"

const ISO2_CODE = /^[A-Z]{2}$/u
const SOURCE_COUNTRY_SUFFIX = /:([a-z]{2})$/iu
const NAME_COUNTRY_SUFFIX = /-([a-z]{2})$/iu

export interface SQLiteStreetNameLookupOpts {
	/**
	 * ISO-2 (upper-case) countries this index answers for.
	 *
	 * When omitted, covered countries are read from the database's `layer_manifest` table.
	 * If neither `countries` nor `layer_manifest` declares covered countries, construction throws.
	 */
	countries?: Iterable<string>
	/**
	 * Table name.
	 *
	 * @defaultValue `street_centroid`
	 */
	table?: string
}

function readManifestCountries(database: DatabaseClient<WOFDatabase>): string[] | null {
	if (!hasTable(database, "layer_manifest")) return null

	const columns = ["countries", "source", "name"].filter((column) => hasColumn(database, "layer_manifest", column))

	if (!columns.length) return null

	const row = database.prepare(`SELECT ${columns.join(", ")} FROM layer_manifest LIMIT 1`).get() as
		| { countries?: string | null; source?: string | null; name?: string | null }
		| undefined

	if (!row) return null

	if (typeof row.countries === "string" && row.countries.trim()) {
		const parsed = parseJSONStrict<unknown>(row.countries)

		if (Array.isArray(parsed)) {
			const codes = parsed
				.filter((code): code is string => typeof code === "string")
				.map((code) => code.trim().toUpperCase())
				.filter((code) => ISO2_CODE.test(code))

			if (codes.length) return codes
		}
	}

	if (typeof row.source === "string") {
		const match = SOURCE_COUNTRY_SUFFIX.exec(row.source.trim())

		if (match?.[1]) {
			return [match[1].toUpperCase()]
		}
	}

	if (typeof row.name === "string") {
		const match = NAME_COUNTRY_SUFFIX.exec(row.name.trim())

		if (match?.[1]) {
			return [match[1].toUpperCase()]
		}
	}

	return null
}

/**
 * A {@link StreetLocalityEvidence} backed by a street-name SQLite index.
 *
 * Positive evidence only: any doubt (missing table, read miss) returns `false`,
 * so the rerank fails open to the model's ranking.
 */
export class SQLiteStreetNameLookup extends SQLiteLookup<WOFDatabase> implements StreetLocalityEvidence {
	readonly countries: ReadonlySet<string>
	readonly #byName: ReturnType<DatabaseClient["prepare"]> | undefined
	readonly #byNameLocality: ReturnType<DatabaseClient["prepare"]> | undefined
	readonly #byNamePostcode: ReturnType<DatabaseClient["prepare"]> | undefined

	constructor(dbPath: PathBuilderLike, opts: SQLiteStreetNameLookupOpts = {}) {
		super({ databasePath: dbPath })

		const explicitCountries = opts.countries
			? [...opts.countries].map((c) => c.trim().toUpperCase()).filter((c) => ISO2_CODE.test(c))
			: null

		const resolvedCountries = explicitCountries?.length ? explicitCountries : readManifestCountries(this.database)

		if (!resolvedCountries?.length) {
			this[Symbol.dispose]()

			throw new Error(
				`SQLiteStreetNameLookup (${dbPath}) requires \`countries\` or a \`layer_manifest\` declaring covered countries.`
			)
		}

		this.countries = new Set(resolvedCountries)
		const table = opts.table ?? "street_centroid"

		// Degrade gracefully on an empty or tableless extract.
		// A no-op miss, never a crash.
		if (hasTable(this.database, table)) {
			// Prefer the `name_key` column (built with `foldStreetSurface`
			// and indexed by `idx_sc_name` for a direct seek).
			// On a pre-rebuild extract, `street_norm` is a correct fallback.
			// It uses a skip-scan.
			// The fold that built `name_key` must match `foldStreetSurface` here.
			// This is the fold-parity interface.
			const keyCol = hasColumn(this.database, table, "name_key") ? "name_key" : "street_norm"
			this.#byName = this.database.prepare(`SELECT 1 FROM ${table} WHERE ${keyCol} = ? LIMIT 1`)

			this.#byNameLocality = this.database.prepare(
				`SELECT 1 FROM ${table} WHERE ${keyCol} = ? AND locality_base = ? LIMIT 1`
			)

			this.#byNamePostcode = this.database.prepare(
				`SELECT 1 FROM ${table} WHERE ${keyCol} = ? AND postcode = ? LIMIT 1`
			)
		}
	}

	hasStreetName(streetSurface: string, scope?: StreetEvidenceScope): boolean {
		if (!this.#byName) return false
		const norm = foldStreetSurface(streetSurface)

		if (!norm) return false

		// Scoped lookups tighten precision when the hypothesis includes a locality/postcode.
		// A scoped miss falls back to the unscoped probe.
		// The scope column may be incomplete, so a miss there doesn't establish absence.
		if (scope?.locality && this.#byNameLocality && this.#byNameLocality.get(norm, foldStreetSurface(scope.locality))) {
			return true
		}

		if (scope?.postcode && this.#byNamePostcode && this.#byNamePostcode.get(norm, scope.postcode)) {
			return true
		}

		return this.#byName.get(norm) !== undefined
	}
}
