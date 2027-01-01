// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file `sampleAddressPoints` draws the rows recorded in `fixtures/builders/address-points/sample-reference.json` from
 *   the same table and seed.
 */

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { SeededRandom } from "@mailwoman/core/math/random"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import {
	type AddressDetailDatabase,
	type AddressLookupDatabase,
	createAddressDetailTable,
	createAddressSourceTable,
} from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { AddressNameForm, type AddressRecord } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath } from "path-ts"
import { describe, expect, it } from "vitest"

import { sampleAddressPoints } from "#tools/recipes/address-points"
import { ReferenceFixture } from "#tools/test-kit"

const FIXTURE_ROWS = 60

/**
 * Writes sixty rows across keyed `detail.db` and `lookup.db`.
 *
 * One in seven rows omits a postcode, two sources populate the rows, and ids 10 to
 * 19 are deleted so primary-key probes match the reference fixture.
 */
async function writeFixture(dir: string): Promise<void> {
	await makeDirectories(dir)

	using lookupDB = new DatabaseClient<AddressLookupDatabase>(resolvePath(dir, "lookup.db"))

	await createAddressSourceTable(lookupDB)

	await lookupDB
		.insertInto("source")
		.values([
			{ source_id: 1, name: "a", license: "CC0-1.0", authority: null, records: 40, has_external_ids: 0 },
			{ source_id: 2, name: "b", license: "CC0-1.0", authority: null, records: 20, has_external_ids: 0 },
		])
		.execute()

	using detailDB = new DatabaseClient<AddressDetailDatabase>(resolvePath(dir, "detail.db"))

	await createAddressDetailTable(detailDB)

	for (let i = 1; i <= FIXTURE_ROWS; i++) {
		await detailDB
			.insertInto("address")
			.values({
				address_id: i,
				source_id: i % 3 === 0 ? 2 : 1,
				source_record_id: `rec-${i}`,
				country: "FR",
				number: String(i),
				unit: null,
				street_raw: `Rue ${i}`,
				postcode: i % 7 === 0 ? null : `750${i}`,
				names: stringifyJSON([{ level: "locality", form: "written", value: i % 2 ? "Paris" : "Lyon" }]),
				admin_code: null,
				lat: 0,
				lon: 0,
				placement: null,
				authority: null,
				status: null,
				superseded_by: null,
				external_ids: null,
				certified: null,
			})
			.execute()
	}

	await detailDB
		.deleteFrom("address")
		.where("number", "in", ["10", "11", "12", "13", "14", "15", "16", "17", "18", "19"])
		.execute()
}

const REFERENCE = resolvePackagePath(
	"@mailwoman/corpus",
	"fixtures",
	"builders",
	"address-points",
	"sample-reference.json"
)

interface SampleReference {
	all: string[][]
	source_a: string[][]
	one_probe: string[][]
}

describe("sampleAddressPoints", async () => {
	const reference = await ReferenceFixture.read<SampleReference>(REFERENCE)

	it("draws the recorded rows, with and without a source filter", async () => {
		await using scratch = await temporaryDirectory("mailwoman-address-points-")
		const dir = scratch.path("address-points").toString()

		await writeFixture(dir)

		const all = await sampleAddressPoints(dir, 12, new SeededRandom(7))
		const sourceA = await sampleAddressPoints(dir, 12, new SeededRandom(7), { sources: new Set(["a"]) })
		// The budget of one probe per requested row runs out before 60 rows are found, so fewer come back.
		const oneProbe = await sampleAddressPoints(dir, 60, new SeededRandom(3), { probeBudget: 1 })

		expect([all.length, sourceA.length]).toEqual([12, 12])
		expect(oneProbe.length).toBeLessThan(60)
		reference.expect("all", all)
		reference.expect("source_a", sourceA)
		reference.expect("one_probe", oneProbe)
		await reference.save()
	})

	it("names the path of a missing database", async () => {
		await using scratch = await temporaryDirectory("mailwoman-address-points-")
		const path = scratch.path("absent.db").toString()

		await expect(sampleAddressPoints(path, 1, new SeededRandom(0))).rejects.toThrow(path)
	})

	it("samples keyed detail.db directories and filters by source through sibling lookup.db", async () => {
		await using scratch = await temporaryDirectory("mailwoman-keyed-sample-")
		const layerDir = scratch.path("fr")
		const frLocale = streetLocaleForCountry("FR")

		const records: AddressRecord[] = Array.from({ length: 20 }, (_, index) => {
			const i = index + 1
			const streetRaw = `Rue Example ${i}`
			const streetKey = normalizeStreetForKeyLocale(streetRaw, frLocale)

			return {
				source: i % 2 === 0 ? "b" : "a",
				sourceRecordID: `fr-${i}`,
				country: "FR",
				subdivision: null,
				number: String(i),
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode: `750${String(i).padStart(2, "0")}`,
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: "Paris",
						key: normalizeLocalityForKey("Paris"),
					},
				],
				adminCode: null,
				lat: 48.85 + i * 0.001,
				lon: 2.35 + i * 0.001,
				placement: null,
				authority: null,
			}
		})

		await buildAddressLayer({
			records: (async function* () {
				yield* records
			})(),
			sources: new Map([
				["a", { license: "CC0-1.0", authority: null }],
				["b", { license: "CC0-1.0", authority: null }],
			]),
			manifest: {
				name: "sample-fr",
				version: "2026-12-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "2026-12-21",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: layerDir("lookup.db"),
			detailPath: layerDir("detail.db"),
		})

		const sampledAll = await sampleAddressPoints(layerDir, 5, new SeededRandom(7))

		expect(sampledAll).toHaveLength(5)
		expect(sampledAll[0]![3]).toBe("paris")

		const sampledSourceA = await sampleAddressPoints(layerDir, 5, new SeededRandom(7), {
			sources: new Set(["a"]),
		})

		expect(sampledSourceA).toHaveLength(5)
		// Source "a" rows have odd numbers.
		expect(sampledSourceA.every(([, num]) => Number(num) % 2 === 1)).toBe(true)
	})
})
