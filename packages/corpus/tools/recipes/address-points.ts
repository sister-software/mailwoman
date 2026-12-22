// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Samples rows of a keyed address layer (`detail.db` + sibling `lookup.db`) or a legacy
 *   flat `address_point` database by random primary-key probe.
 *
 *   Each probe draws one `randrange(1, MAX(id) + 1)` from the caller's generator,
 *   in the order of the Python sampler (`corpora/address_points.py`).
 */

import { isDirectory, pathExists } from "@mailwoman/core/fs/readers/stat"
import type { SeededRandom } from "@mailwoman/core/math/random"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import type { AddressDetailDatabase, AddressLookupDatabase } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import type { AddressPointDatabase } from "@mailwoman/resolver-wof-sqlite/address/point/schema"
import {
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { sql } from "kysely"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"

/**
 * A row as the sampler returns it: street, number, postcode, locality.
 */
export type AddressPoint = readonly [street: string, number: string, postcode: string, locality: string]

/**
 * Probes per requested row before the sampler stops.
 * A rowid range is sparse after deletes, so some probes miss.
 */
export const ADDRESS_POINT_PROBE_BUDGET = 8

/**
 * Options for {@linkcode sampleAddressPoints}.
 */
export interface SampleAddressPointsOptions {
	/**
	 * Keeps only rows whose `source` is one of these.
	 *
	 * A probe that lands on another source's row counts against the budget.
	 */
	sources?: ReadonlySet<string>
	/**
	 * @defaultValue {@linkcode ADDRESS_POINT_PROBE_BUDGET}
	 */
	probeBudget?: number
}

interface ProbedFlatRow {
	street_norm: string | null
	number: string | null
	postcode: string | null
	locality_norm: string | null
	source: string | null
}

interface ProbedDetailRow {
	source_id: number
	country: string
	street_raw: string | null
	number: string | null
	postcode: string | null
	names: string | null
}

async function resolveSamplePaths(path: PathBuilderLike): Promise<{
	detailPath: string
	lookupPath: string | null
}> {
	const resolved = resolvePath(path)

	if (await isDirectory(resolved)) {
		const detail = resolvePath(resolved, "detail.db")
		const lookup = resolvePath(resolved, "lookup.db")

		return {
			detailPath: detail,
			lookupPath: (await pathExists(lookup)) ? lookup : null,
		}
	}

	if (basename(resolved) === "lookup.db") {
		const detail = resolvePath(dirname(resolved), "detail.db")

		if (await pathExists(detail)) {
			return { detailPath: detail, lookupPath: resolved }
		}
	}

	const siblingLookup = resolvePath(dirname(resolved), "lookup.db")

	return {
		detailPath: resolved,
		lookupPath: basename(resolved) === "detail.db" && (await pathExists(siblingLookup)) ? siblingLookup : null,
	}
}

function firstLocalityKeyFromNames(rawNames: string | null): string | null {
	if (!rawNames) return null

	const parsed = tryParsingJSON<Array<{ level?: string; value?: string }>>(rawNames)

	if (!Array.isArray(parsed)) return null

	for (const entry of parsed) {
		if ((entry.level === "locality" || entry.level === "dependent_locality") && typeof entry.value === "string") {
			const key = normalizeLocalityForKey(entry.value)

			if (key) return key
		}
	}

	return null
}

/**
 * Up to `count` rows, each with all four fields, in probe order.
 *
 * Supports keyed `detail.db` (or a keyed layer directory) and legacy flat `address_point` files.
 * `ORDER BY RANDOM()` scans the whole table, so the sample is drawn by primary-key probe.
 * A row missing a field is skipped.
 *
 * @throws When `path` doesn't exist, naming it.
 */
export async function sampleAddressPoints(
	path: PathBuilderLike,
	count: number,
	rng: SeededRandom,
	options: SampleAddressPointsOptions = {}
): Promise<AddressPoint[]> {
	if (!(await pathExists(path))) throw new Error(`No address-point database at ${path.toString()}`)

	const { detailPath, lookupPath } = await resolveSamplePaths(path)

	if (!(await pathExists(detailPath))) throw new Error(`No address-point database at ${path.toString()}`)

	using db = await openBuiltClient<AddressDetailDatabase & AddressPointDatabase>(detailPath)

	if (tableExists(db, "address")) {
		const allowedSourceIDs = new Set<number>()

		if (options.sources) {
			if (!lookupPath) {
				throw new Error(`Cannot filter keyed detail.db ${detailPath} by source without sibling lookup.db`)
			}

			using lookupDB = await openBuiltClient<AddressLookupDatabase>(lookupPath)

			for (const row of lookupDB.prepare("SELECT source_id, name FROM source").all() as Array<{
				source_id: number
				name: string
			}>) {
				if (options.sources.has(row.name)) {
					allowedSourceIDs.add(Number(row.source_id))
				}
			}

			if (!allowedSourceIDs.size) return []
		}

		const { max } = await db
			.selectFrom("address")
			.select(sql<number | null>`max(address_id)`.as("max"))
			.executeTakeFirstOrThrow()

		if (!max) return []

		const probe = db.prepare(
			"SELECT source_id, country, street_raw, number, postcode, names FROM address WHERE address_id = ?"
		)

		const budget = count * (options.probeBudget ?? ADDRESS_POINT_PROBE_BUDGET)
		const rows: AddressPoint[] = []
		const seen = new Set<number>()

		for (let attempts = 0; rows.length < count && attempts < budget; attempts++) {
			const addressID = rng.randrange(1, max + 1)

			if (seen.has(addressID)) continue

			seen.add(addressID)

			const row = probe.get(addressID) as ProbedDetailRow | undefined

			if (!row) continue

			if (options.sources && !allowedSourceIDs.has(Number(row.source_id))) continue

			const locale = streetLocaleForCountry(row.country)

			const streetNorm = row.street_raw
				? normalizeStreetForKeyLocale(row.street_raw, streetLocaleForSurface(row.street_raw, locale))
				: ""

			const localityNorm = firstLocalityKeyFromNames(row.names)

			if (streetNorm && row.number && row.postcode && localityNorm) {
				rows.push([streetNorm, row.number, row.postcode, localityNorm])
			}
		}

		return rows
	}

	const { max } = await db
		.selectFrom("address_point")
		.select(sql<number | null>`max(rowid)`.as("max"))
		.executeTakeFirstOrThrow()

	if (!max) return []

	// The probe is the sampler's throughput path, so it runs as one prepared statement.
	const probe = db.prepare(
		"SELECT street_norm, number, postcode, locality_norm, source FROM address_point WHERE rowid = ?"
	)

	const budget = count * (options.probeBudget ?? ADDRESS_POINT_PROBE_BUDGET)
	const rows: AddressPoint[] = []
	const seen = new Set<number>()

	for (let attempts = 0; rows.length < count && attempts < budget; attempts++) {
		const rowid = rng.randrange(1, max + 1)

		if (seen.has(rowid)) continue

		seen.add(rowid)

		const row = probe.get(rowid) as ProbedFlatRow | undefined

		if (!row) continue

		if (options.sources && !options.sources.has(row.source!)) continue

		if (row.street_norm && row.number && row.postcode && row.locality_norm) {
			rows.push([row.street_norm, row.number, row.postcode, row.locality_norm])
		}
	}

	return rows
}
