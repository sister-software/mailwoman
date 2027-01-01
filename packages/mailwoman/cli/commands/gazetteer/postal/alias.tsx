// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer postal-alias` — build the postal-city alias table from the pinned-release
 *   Overture US Parquet: per-address ground truth for the postal-city/geographic-city split
 *   that the resolver's coordinate-first soft-scorer currently approximates geometrically.
 *
 *   The signal: 45.9M US rows contain both `postal_city`
 *   (what the postal system calls the place — USPS "acceptable city names", vanity cities)
 *   and a geographic locality (`address_levels[2]`). 16.0M of them (34.9%) diverge.
 *   Aggregated per `(postcode, postal_city, geo_locality)` with observed counts, that divergence
 *   is the alias evidence: "postcode 10954's mail lists Nanuet. the polygon lists Clarkstown".
 *
 *   sibling table by design (`postal_city_alias`, its own sqlite) — never mixed into the PIP-derived
 *   `postcode_locality` rows: one table = one provenance class (feedback-no-irrelevant-trivia).
 *   A count floor drops typo noise. everything kept is observed-in-the-wild N times, with N recorded.
 *
 *   Writes the output DB directly (deletes any prior file, then builds in place).
 *   Progress streams to stderr.
 *
 *   The final summary is on stdout. @duckdb/node-api is an optional peer,
 *   imported dynamically inside the build.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { removePathIfPresent, makeDirectories } from "@mailwoman/platform-node/fs/writers"
import type { PostalCityAliasDatabase } from "@mailwoman/resolver-wof-sqlite"
import { dirname } from "path-ts"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	useCommandTask,
} from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "postal-alias",
	description: "Build the postal-city alias database",
	options: {
		release: { type: "string", default: "2026-05-20.0", description: "Pinned Overture release" },
		"min-count": {
			type: "number",
			default: 25,
			validate: (value: number) => Number.isInteger(value) && value > 0,
			description: "Minimum aggregate observation count",
		},
		out: { type: "string", description: "Output DB path. Default <data-root>/db/wof/postal-city-alias-us.db" },
	},
} as const satisfies CommandSpec

const GazetteerPostalAlias: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			client: { DatabaseClient },
			dataRoot: { snapshotSourcePath },
			paths: { wofDatabasePath },
		} = await allKeyed({
			client: import("@mailwoman/sqlite/client"),
			dataRoot: import("@mailwoman/platform-node/data-root"),
			paths: import("@mailwoman/resolver-wof-sqlite/paths"),
		})

		const out = options.out ?? wofDatabasePath("postal-city-alias-us.db")
		const parquet = snapshotSourcePath("overture", options.release, "addresses-us.parquet")
		const minCount = options.minCount

		await makeDirectories(dirname(out))
		await removePathIfPresent(out)

		// @duckdb/node-api is an optional peer dep. Import it dynamically so merely loading this
		// command (e.g. `mailwoman --help`) doesn't fault when the peer isn't installed. That command eagerly imports every command.
		const { DuckDBInstance } = await import("@duckdb/node-api")

		console.error(`▸ aggregating ${parquet} (min-count ${minCount})`)

		const instance = await DuckDBInstance.create()
		const duck = await instance.connect()

		const result = await duck.runAndReadAll(`
			SELECT
				trim(postcode) AS postcode,
				lower(trim(postal_city)) AS postal_city,
				lower(trim(address_levels[2].value)) AS geo_locality,
				count(*)::BIGINT AS n
			FROM read_parquet('${parquet}')
			WHERE nullif(trim(postcode), '') IS NOT NULL
				AND nullif(trim(postal_city), '') IS NOT NULL
				AND nullif(trim(address_levels[2].value), '') IS NOT NULL
			GROUP BY 1, 2, 3
			HAVING count(*) >= ${minCount}
		`)

		const rows = result.getRowObjects() as {
			postcode: string
			postal_city: string
			geo_locality: string
			n: bigint
		}[]

		console.error(`▸ writing ${rows.length.toLocaleString()} rows → ${out}`)

		using kdb = new DatabaseClient<PostalCityAliasDatabase>(out)
		kdb.exec("PRAGMA journal_mode = WAL;")
		// The shared builder creates the exact table the reader and tests use,
		// so this producer cannot drift from postal-city-alias-schema.ts.
		const { createPostalCityAliasTable } = await import("@mailwoman/resolver-wof-sqlite/labels/locality")

		await createPostalCityAliasTable(kdb)

		const insert = kdb.prepare(
			"INSERT INTO postal_city_alias (postcode, postal_city, geo_locality, n, divergent, source, release) VALUES (?, ?, ?, ?, ?, ?, ?)"
		)

		kdb.exec("BEGIN")
		let divergent = 0

		for (const r of rows) {
			const isDivergent = r.postal_city !== r.geo_locality ? 1 : 0
			divergent += isDivergent

			insert.run(r.postcode, r.postal_city, r.geo_locality, Number(r.n), isDivergent, "overture:US", options.release)
		}

		kdb.exec("COMMIT")
		kdb.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;")

		return [
			`postal-city alias: ${out}`,
			`${rows.length.toLocaleString()} (postcode, postal_city, geo_locality) pairs (n >= ${minCount})`,
			`divergent pairs: ${divergent.toLocaleString()} (${((100 * divergent) / Math.max(1, rows.length)).toFixed(1)}%)`,
		]
	})

	// Progress streams to stderr until the summary lands.
	// `CommandTaskResult` renders it.
	if (state.status !== "done") return <CommandTaskResult state={state} />

	return <CommandSummaryLines lines={state.result} />
}

export default GazetteerPostalAlias
