// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, describe, expect, it } from "vitest"

import {
	ADDRESS_POINT_COLUMNS,
	type AddressPointDatabase,
	AddressPointSqliteLookup,
	createAddressPointIndexes,
	createAddressPointTable,
	createStreetScopeIndex,
	populateStreetScopeIndex,
} from "#address"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeLocalityForKeyLocale,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
	streetLocaleForSurface,
} from "#labels/street"
import {
	createStreetCentroidScopeIndex,
	createStreetCentroidTable,
	STREET_CENTROID_COLUMNS,
	type StreetCentroidDatabase,
} from "#labels/street/centroid/schema"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

interface SeedRow {
	streetRaw: string
	number: string
	postcode: string | null
	locality: string | null
	lat: number
	lon: number
}

async function seedAddressPoints(
	kdb: DatabaseClient<AddressPointDatabase>,
	country: string,
	rows: readonly SeedRow[],
	withIndexes: boolean
): Promise<void> {
	const locale = streetLocaleForCountry(country)

	await createAddressPointTable(kdb)

	const insert = kdb.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)

	kdb.exec("BEGIN")

	for (const row of rows) {
		const surfaceLocale = streetLocaleForSurface(row.streetRaw, locale)
		const streetNorm = normalizeStreetForKeyLocale(row.streetRaw, surfaceLocale)
		const locality = row.locality ? normalizeLocalityForKeyLocale(row.locality, locale) : null

		insert.run(
			streetNorm,
			canonicalizeRouteKey(streetNorm),
			normalizeHouseNumberForKey(row.number, locale),
			null,
			row.postcode,
			locality,
			row.streetRaw,
			row.lat,
			row.lon,
			`overture:${country.toLowerCase()}`,
			"2026-05-20.0",
			null,
			null
		)
	}

	kdb.exec("COMMIT")

	if (withIndexes) {
		await createAddressPointIndexes(kdb)
	}
}

describe("populateStreetScopeIndex streaming batches", () => {
	it("populates street_scope_index on an in-memory database across multiple commit batches and skips empty scopes", async () => {
		using kdb = DatabaseClient.temp<AddressPointDatabase>()
		const locale = streetLocaleForCountry("BR")

		const rows: SeedRow[] = [
			{
				streetRaw: "RUA AUGUSTA",
				number: "1001",
				postcode: "01305-100",
				locality: "São Paulo",
				lat: -23.55,
				lon: -46.65,
			},
			{
				streetRaw: "RUA AUGUSTA",
				number: "1026",
				postcode: "01305-100",
				locality: "São Paulo",
				lat: -23.55,
				lon: -46.65,
			},
			{
				streetRaw: "AVENIDA PAULISTA",
				number: "1578",
				postcode: "01310-200",
				locality: "São Paulo",
				lat: -23.56,
				lon: -46.65,
			},
			{ streetRaw: "RUA SEM CEP", number: "10", postcode: null, locality: "Campinas", lat: -22.9, lon: -47.06 },
			{ streetRaw: "RUA SEM CIDADE", number: "20", postcode: "13010-001", locality: null, lat: -22.9, lon: -47.06 },
			{ streetRaw: "RUA SEM ESCOPO", number: "30", postcode: "   ", locality: "", lat: -22.9, lon: -47.06 },
			{ streetRaw: "---", number: "40", postcode: "13010-002", locality: "Campinas", lat: -22.9, lon: -47.06 },
		]

		for (let i = 1; i <= 15; i++) {
			rows.push({
				streetRaw: `RUA EXEMPLO ${i}`,
				number: String(i),
				postcode: `01000-${String(i).padStart(3, "0")}`,
				locality: "São Paulo",
				lat: -23.55,
				lon: -46.63,
			})
		}

		await seedAddressPoints(kdb, "BR", rows, true)

		const commits: string[] = []
		const origExec = kdb.exec.bind(kdb)

		const handle = {
			schema: kdb.schema,
			prepare: kdb.prepare.bind(kdb),
			exec: (statement: string) => {
				if (statement === "COMMIT") {
					commits.push(statement)
				}

				origExec(statement)
			},
		}

		await createStreetScopeIndex(handle, locale, { country: "BR", batchSize: 4 })

		// Each pass writes 18 rows in batches of 4: 4 mid-stream commits + 1 final commit = 5 commits per pass.
		expect(commits).toHaveLength(10)

		const indexed = kdb
			.prepare("SELECT scope_kind, scope, street_canon, street_norm FROM street_scope_index ORDER BY 1, 2, 3, 4")
			.all() as Array<{ scope_kind: string; scope: string; street_canon: string; street_norm: string }>

		// Expect 18 distinct postcode tuples and 18 distinct locality tuples.
		// The two Augusta rows deduplicate, and null, blank, and punctuation-only rows drop.
		expect(indexed.filter((r) => r.scope_kind === "postcode")).toHaveLength(18)
		expect(indexed.filter((r) => r.scope_kind === "locality")).toHaveLength(18)

		expect(indexed).toContainEqual({
			scope_kind: "postcode",
			scope: "01305-100",
			street_canon: "way augusta",
			street_norm: "rua augusta",
		})

		expect(indexed).toContainEqual({
			scope_kind: "locality",
			scope: "sao paulo",
			street_canon: "avenue paulista",
			street_norm: "avenida paulista",
		})

		expect(indexed.some((r) => r.street_norm === "rua sem escopo")).toBe(false)
	})

	it("streams across multiple batches on file-backed DELETE and WAL databases with indexes and serves canonical aliases", async () => {
		const dir = fixtures.use(await temporaryDirectory("ssi-file-modes-")).path
		const brLocale = streetLocaleForCountry("BR")
		const usLocale = streetLocaleForCountry("US")

		for (const journalMode of ["DELETE", "WAL"] as const) {
			const brPath = dir(`br-${journalMode.toLowerCase()}.db`)

			{
				using kdb = new DatabaseClient<AddressPointDatabase>(brPath)

				kdb.exec(`PRAGMA journal_mode = ${journalMode};`)

				const rows: SeedRow[] = [
					{
						streetRaw: "RUA AUGUSTA",
						number: "1001",
						postcode: "01305-100",
						locality: "São Paulo",
						lat: -23.553461,
						lon: -46.655411,
					},
					{
						streetRaw: "AVENIDA PAULISTA",
						number: "1578",
						postcode: "01310-200",
						locality: "São Paulo",
						lat: -23.56205,
						lon: -46.655655,
					},
				]

				for (let i = 1; i <= 25; i++) {
					rows.push({
						streetRaw: `RUA TESTE ${i}`,
						number: String(i * 10),
						postcode: `014${String(i).padStart(2, "0")}-000`,
						locality: "São Paulo",
						lat: -23.55,
						lon: -46.64,
					})
				}

				await seedAddressPoints(kdb, "BR", rows, true)
				await createStreetScopeIndex(kdb, brLocale, { country: "BR", batchSize: 5 })
			}

			using brLookup = new AddressPointSqliteLookup(brPath, { streetLocale: brLocale })

			expect(
				brLookup.find({
					street: "R. Augusta",
					number: "1001",
					postcode: "01305-100",
					locality: "São Paulo",
					bbox: null,
				})
			).toMatchObject({
				lat: -23.553461,
				lon: -46.655411,
				matchedStreet: "rua augusta",
				streetMatch: "canonical-alias",
			})

			expect(
				brLookup.find({
					street: "Av. Paulista",
					number: "1578",
					locality: "São Paulo",
					bbox: null,
				})
			).toMatchObject({
				lat: -23.56205,
				lon: -46.655655,
				matchedStreet: "avenida paulista",
				streetMatch: "canonical-alias",
			})
		}

		// Verify US ZIP+4 reduction to 5-digit ZIP scopes on file-backed WAL.
		const usPath = dir("us-wal.db")

		{
			using kdb = new DatabaseClient<AddressPointDatabase>(usPath)

			kdb.exec("PRAGMA journal_mode = WAL;")

			await seedAddressPoints(
				kdb,
				"US",
				[
					{
						streetRaw: "West Main Street",
						number: "100",
						postcode: "53221-3633",
						locality: "Milwaukee",
						lat: 42.95,
						lon: -87.92,
					},
				],
				true
			)

			await createStreetScopeIndex(kdb, usLocale, { country: "US", batchSize: 5 })

			const postcodeScopes = kdb
				.prepare("SELECT scope, street_canon, street_norm FROM street_scope_index WHERE scope_kind = 'postcode'")
				.all() as Array<{ scope: string; street_canon: string; street_norm: string }>

			expect(postcodeScopes).toEqual([
				{
					scope: "53221",
					street_canon: "way west main",
					street_norm: "west main street",
				},
			])
		}
	})

	it("populates street_scope_index from street_centroid using locality_base", async () => {
		using kdb = DatabaseClient.temp<StreetCentroidDatabase>()
		const locale = streetLocaleForCountry("FR")

		await createStreetCentroidTable(kdb)

		const insert = kdb.prepare(
			`INSERT INTO street_centroid (${STREET_CENTROID_COLUMNS.join(", ")}) VALUES (${STREET_CENTROID_COLUMNS.map(() => "?").join(", ")})`
		)

		insert.run(
			"rue de rivoli",
			"75001",
			"paris",
			48.86,
			2.34,
			48.85,
			48.87,
			2.33,
			2.35,
			120,
			"Rue de Rivoli",
			"ban:fr",
			"2026-06-01",
			"rue de rivoli"
		)

		await createStreetCentroidScopeIndex(kdb, locale, { country: "FR" })

		const rows = kdb
			.prepare("SELECT scope_kind, scope, street_canon, street_norm FROM street_scope_index ORDER BY 1, 2")
			.all()

		expect(rows).toEqual([
			{ scope_kind: "locality", scope: "paris", street_canon: "way rivoli", street_norm: "rue de rivoli" },
			{ scope_kind: "postcode", scope: "75001", street_canon: "way rivoli", street_norm: "rue de rivoli" },
		])
	})

	it("rejects non-positive or non-integer batchSize values", async () => {
		using kdb = DatabaseClient.temp<AddressPointDatabase>()

		await createAddressPointTable(kdb)

		for (const bad of [0, -1, 1.5, Number.NaN]) {
			await expect(
				populateStreetScopeIndex(kdb, streetLocaleForCountry("ES"), {
					sourceTable: "address_point",
					localityColumn: "locality_norm",
					batchSize: bad,
				})
			).rejects.toThrow(RangeError)
		}
	})
})
