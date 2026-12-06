// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { LayerFreshnessPolicy, LayerTier } from "@mailwoman/core/layers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it, vi } from "vitest"

import { buildAddressLayer } from "#address/keys/build"
import { localAddressStatementRunner } from "#address/keys/local-runner"
import { openAddressLayerLookup } from "#address/keys/open"
import { AddressKeyPointLookup } from "#address/keys/point-lookup"
import { AddressNameForm, type AddressRecord } from "#address/record"
import { canonicalizeRouteKey, normalizeLocalityForKey, normalizeStreetForKey } from "#labels/street/normalize"

function record(
	number: string,
	postcode: string | null,
	locality: string | null,
	lat: number,
	unit: string | null = null,
	overrides: Partial<Pick<AddressRecord, "source" | "placement" | "authority" | "lon">> = {}
): AddressRecord {
	const streetKey = normalizeStreetForKey("Main St")

	return {
		source: overrides.source ?? "usgov-nad",
		sourceRecordID: `${overrides.source ?? "nad"}-${number}-${lat}-${unit ?? "base"}-${overrides.placement ?? "none"}`,
		country: "US",
		subdivision: "US-WI",
		number,
		unit,
		streetRaw: "Main St",
		streetKey,
		routeKey: canonicalizeRouteKey(streetKey),
		postcode,
		names: locality
			? [{ level: "locality", form: AddressNameForm.Written, value: locality, key: normalizeLocalityForKey(locality) }]
			: [],
		adminCode: null,
		lat,
		lon: overrides.lon ?? -88,
		placement: overrides.placement ?? null,
		authority: overrides.authority ?? null,
	}
}

async function* stream(records: AddressRecord[]) {
	yield* records
}

describe("openAddressLayerLookup", () => {
	it("answers the resolver's address-point query with the source name and layer version", async () => {
		await using dir = await temporaryDirectory("address-point-lookup-")

		await buildAddressLayer({
			records: stream([
				record("10", "53001", "Adell", 43.6),
				record("10", null, "Allenton", 43.4),
				record("10", null, null, 43.45),
			]),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: null }]]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-11-07",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-11-07T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")

		expect(await lookup.find({ street: "Main Street", number: "10", postcode: "53001", bbox: null })).toEqual({
			lat: 43.6,
			lon: -88,
			source: "usgov-nad",
			release: "2026-11-07",
			localityNorm: null,
			postcode: "53001",
			matchedNumber: "10",
			numberMatch: "written",
			matchedStreet: "main street",
			streetMatch: "written",
			candidates: [
				{
					lat: 43.6,
					lon: -88,
					source: "usgov-nad",
					placement: null,
					distanceM: null,
					chosen: true,
				},
			],
			sourceDisagreementM: null,
		})

		expect(await lookup.find({ street: "Main Street", number: "10A", postcode: "53001", bbox: null })).toMatchObject({
			lat: 43.6,
			matchedNumber: "10",
			numberMatch: "base",
		})

		expect(await lookup.find({ street: "Main St", number: "10", locality: "Allenton", bbox: null })).toMatchObject({
			lat: 43.4,
		})

		// A query that states a street and number and no place answers only inside the resolver's box.
		expect(await lookup.find({ street: "Main St", number: "10", bbox: null })).toBeNull()

		// Inside the box, the Allenton row states a locality, so it would have matched its own scope.
		// The row that states neither a postcode nor a locality answers.
		expect(
			await lookup.find({
				street: "Main St",
				number: "10",
				bbox: { minLat: 43.3, maxLat: 43.5, minLon: -89, maxLon: -87 },
			})
		).toMatchObject({ lat: 43.45 })

		expect(
			await lookup.find({
				street: "Main St",
				number: "10",
				bbox: { minLat: 43.35, maxLat: 43.42, minLon: -89, maxLon: -87 },
			})
		).toBeNull()

		// When `extent` is supplied beside a postcode-widened `bbox`, a blank-scope region row outside `extent` is refused.
		expect(
			await lookup.find({
				street: "Main St",
				number: "10",
				postcode: "53099",
				bbox: { minLat: 43.3, maxLat: 43.5, minLon: -89, maxLon: -87 },
				extent: { minLat: 43.35, maxLat: 43.42, minLon: -89, maxLon: -87 },
			})
		).toBeNull()
	})

	it("returns precomputed street centroids from street_postcode and street_locality without crossing stated postcodes", async () => {
		await using dir = await temporaryDirectory("address-street-centroid-")

		await buildAddressLayer({
			records: stream([
				record("1", "60173", "Schaumburg", 42.045),
				record("5", "60173", "Schaumburg", 42.047),
				record("10", null, "Allenton", 43.4),
				record("1", "99999", "Farville", 40),
				record("2", "99999", "Farville", 40.5),
			]),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: null }]]),
			manifest: {
				name: "addresses-us-il",
				version: "2026-11-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-11-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")

		const byPostcode = await lookup.findStreetCentroid?.({
			street: "Main St",
			postcode: "60173",
			locality: "Schaumburg",
		})

		expect(byPostcode).not.toBeNull()
		expect(byPostcode!.lat).toBeCloseTo(42.046, 5)
		expect(byPostcode!.lon).toBe(-88)
		expect(byPostcode!.uncertaintyM).toBeGreaterThanOrEqual(50)
		expect(byPostcode!.source).toBe("usgov-nad")
		expect(byPostcode!.release).toBe("2026-11-21")

		// Locality lookup runs when postcode is absent.
		const byLocality = await lookup.findStreetCentroid?.({ street: "Main Street", locality: "Allenton" })

		expect(byLocality?.lat).toBeCloseTo(43.4, 5)

		// Never falls back to locality when a stated postcode misses.
		expect(
			await lookup.findStreetCentroid?.({ street: "Main St", postcode: "60199", locality: "Schaumburg" })
		).toBeNull()

		// Rejects streets spanning more than 25 km (0.5 deg lat ≈ 55.6 km).
		expect(await lookup.findStreetCentroid?.({ street: "Main St", postcode: "99999", locality: "Farville" })).toBeNull()
	})

	it("returns precomputed street centroids from street_place when placeIDs are supplied without a postcode", async () => {
		await using dir = await temporaryDirectory("address-street-place-centroid-")

		await buildAddressLayer({
			records: stream([
				{ ...record("1", null, null, 43.07), placeIDs: [101_731_535] },
				{ ...record("5", null, null, 43.074), placeIDs: [101_731_535] },
			]),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: null }]]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-12-06",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-06T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")
		const byPlace = await lookup.findStreetCentroid?.({ street: "Main St", placeIDs: [101_731_535] })

		expect(byPlace).not.toBeNull()
		expect(byPlace!.lat).toBeCloseTo(43.072, 5)
		expect(byPlace!.source).toBe("usgov-nad")
		expect(byPlace!.release).toBe("2026-12-06")
	})

	it("prefers a base building record without a unit over a sub-unit outbuilding under the same key", async () => {
		await using dir = await temporaryDirectory("address-point-base-building-")

		await buildAddressLayer({
			records: stream([
				record("1320", "24201", "Bristol", 36.6014, "FUEL CENTE"),
				record("1320", "24201", "Bristol", 36.6002, null),
			]),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: null }]]),
			manifest: {
				name: "addresses-us-va",
				version: "2026-11-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-11-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")

		expect(await lookup.find({ street: "Main St", number: "1320", postcode: "24201", bbox: null })).toMatchObject({
			lat: 36.6002,
		})
	})

	it("ranks multi-source candidates by publisher rank, placement, and distance, and opens detail.db lazily", async () => {
		await using dir = await temporaryDirectory("address-point-ranking-")

		await buildAddressLayer({
			records: stream([
				record("100", "53211", "Milwaukee", 43.0715, null, {
					source: "overture:OpenAddresses/WI",
					placement: "Structure - Rooftop",
				}),
				record("100", "53211", "Milwaukee", 43.0702, null, {
					source: "usgov-nad",
					placement: "Parcel",
					authority: "co.milwaukee.wi.us",
				}),
				record("200", "53211", "Milwaukee", 43.08, null, {
					source: "usgov-nad",
					placement: "Structure - Rooftop",
				}),
			]),
			sources: new Map([
				["overture:OpenAddresses/WI", { license: "CC-BY-4.0", authority: null }],
				["usgov-nad", { license: "public-domain", authority: "co.milwaukee.wi.us" }],
			]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-11-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-11-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookupDB = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		using detailDB = new DatabaseClient<unknown>(dir.path("detail.db"), { readOnly: true })
		const openDetail = vi.fn(async () => localAddressStatementRunner(detailDB))

		const lookup = new AddressKeyPointLookup(localAddressStatementRunner(lookupDB), {
			country: "US",
			detail: openDetail,
		})

		// Single-hit scoped lookup ends at lookup.db and never opens detail.db.
		const single = await lookup.find({ street: "Main St", number: "200", postcode: "53211", bbox: null })

		expect(single?.lat).toBe(43.08)
		expect(openDetail).not.toHaveBeenCalled()

		// Multi-hit key opens detail.db once, ranks usgov-nad ahead of overture, and reports both candidates.
		const multi = await lookup.find({
			street: "Main St",
			number: "100",
			postcode: "53211",
			near: { lat: 43.07, lon: -88 },
			bbox: null,
		})

		expect(openDetail).toHaveBeenCalledTimes(1)
		expect(multi?.source).toBe("usgov-nad")
		expect(multi?.lat).toBe(43.0702)
		expect(multi?.candidates).toHaveLength(2)
		expect(multi?.candidates?.[0]).toMatchObject({ source: "usgov-nad", placement: "Parcel", chosen: true })

		expect(multi?.candidates?.[1]).toMatchObject({
			source: "overture:OpenAddresses/WI",
			placement: "Structure - Rooftop",
			chosen: false,
		})

		expect(multi?.sourceDisagreementM).toBeGreaterThan(100)
	})
})
