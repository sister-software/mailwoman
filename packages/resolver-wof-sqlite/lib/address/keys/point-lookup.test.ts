// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LayerFreshnessPolicy, readLayerCoverage } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { latLngToCell } from "@sister.software/h3"
import { describe, expect, it, vi } from "vitest"

import { ADDRESS_LAYER_COVERAGE_RESOLUTION, buildAddressLayer } from "#address/keys/build"
import { localAddressStatementRunner } from "#address/keys/local-runner"
import { openAddressLayerLookup } from "#address/keys/open"
import { AddressKeyPointLookup } from "#address/keys/point-lookup"
import {
	NEIGHBOR_SUBURB_MAX_DISTANCE_KM,
	NEIGHBOR_SUBURB_MAX_SPREAD_KM,
} from "#address/keys/point-lookup/neighbor-suburb"
import type { AddressDetailDatabase, AddressLookupDatabase } from "#address/keys/schema"
import { AddressNameForm, type AddressRecord } from "#address/record"
import { streetLocaleForCountry } from "#labels/street/locale"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKey,
	normalizeStreetForKeyLocale,
} from "#labels/street/normalize"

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

		// Falls back to locality when a stated postcode misses, flagging postcodeUnfollowed.
		expect(
			await lookup.findStreetCentroid?.({ street: "Main St", postcode: "60199", locality: "Schaumburg" })
		).toMatchObject({
			lat: 42.046,
			lon: -88,
			postcodeUnfollowed: true,
		})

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

	it("recovers a key_locality hit when multi-municipality postcode hits all contradict the queried locality", async () => {
		await using dir = await temporaryDirectory("address-point-postcode-locality-")

		const deStreetKey = normalizeStreetForKeyLocale("Teichstraße", streetLocaleForCountry("DE"))

		const deRecord = (
			id: string,
			postcode: string | null,
			locality: string,
			lat: number,
			lon: number
		): AddressRecord => ({
			source: "openstreetmap:de",
			sourceRecordID: id,
			country: "DE",
			subdivision: null,
			number: "3",
			unit: null,
			streetRaw: "Teichstraße",
			streetKey: deStreetKey,
			routeKey: canonicalizeRouteKey(deStreetKey),
			postcode,
			names: [
				{
					level: "locality",
					form: AddressNameForm.Written,
					value: locality,
					key: normalizeLocalityForKey(locality),
				},
			],
			adminCode: null,
			lat,
			lon,
			placement: "rooftop",
			authority: null,
		})

		await buildAddressLayer({
			records: stream([
				deRecord("wiedemar", "04509", "Wiedemar", 51.43667, 12.19578),
				deRecord("lobnitz", "04509", "Löbnitz", 51.55598, 12.46001),
				deRecord("schonwolkau", null, "Schönwölkau", 51.48355, 12.49992),
				deRecord("berlin-13158", "13158", "Berlin", 52.61, 13.38),
				deRecord("berlin-10827", "10827", "Berlin", 52.49, 13.36),
			]),
			sources: new Map([["openstreetmap:de", { license: "ODbL-1.0", authority: null }]]),
			manifest: {
				name: "addresses-de",
				version: "2026-10-26",
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "2026-10-26",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-10-26T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "DE")

		// Both postcode `04509` rows belong to Wiedemar and Löbnitz, contradicting Schönwölkau.
		// The Schönwölkau row has no postcode tag and is recovered via `key_locality`.
		const recovered = await lookup.find({
			street: "Teichstraße",
			number: "3",
			postcode: "04509",
			locality: "Schönwölkau",
			near: { lat: 51.49626, lon: 12.49772 },
			bbox: null,
		})

		expect(recovered?.lat).toBeCloseTo(51.48355, 4)
		expect(recovered?.lon).toBeCloseTo(12.49992, 4)

		// When the postcode row's locality agrees with the query, keep the stated postcode
		// even if another postcode in the same city sits closer to the city centroid.
		const kept = await lookup.find({
			street: "Teichstraße",
			number: "3",
			postcode: "13158",
			locality: "Berlin",
			near: { lat: 52.52, lon: 13.4 },
			bbox: null,
		})

		expect(kept?.lat).toBeCloseTo(52.61, 4)
	})

	it("recovers unscoped region rows just outside a tight extent or inside 15 km for an unindexed locality, and refuses indexed or ambiguous fallbacks", async () => {
		await using dir = await temporaryDirectory("address-point-unscoped-near-extent-")

		const pkStreet = (raw: string) => normalizeStreetForKeyLocale(raw, streetLocaleForCountry("PK"))

		const pkRow = (
			id: string,
			streetRaw: string,
			number: string,
			lat: number,
			lon: number,
			opts: { locality?: string | null; postcode?: string | null; placeIDs?: number[] } = {}
		): AddressRecord => {
			const streetKey = pkStreet(streetRaw)

			return {
				source: "openstreetmap:pk",
				sourceRecordID: id,
				country: "PK",
				subdivision: null,
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode: opts.postcode ?? null,
				names: opts.locality
					? [
							{
								level: "locality",
								form: AddressNameForm.Written,
								value: opts.locality,
								key: normalizeLocalityForKey(opts.locality),
							},
						]
					: [],
				...(opts.placeIDs ? { placeIDs: opts.placeIDs } : {}),
				adminCode: null,
				lat,
				lon,
				placement: "rooftop",
				authority: null,
			}
		}

		await buildAddressLayer({
			records: stream([
				// Unscoped point 300 m outside Muzaffarabad's tight WOF extent (2 km edge buffer).
				pkRow("muz-1", "Awan Street", "02", 34.3858, 73.4574),
				pkRow("muz-other", "Other Road", "1", 34.374, 73.468, { placeIDs: [421_187_637] }),
				// Unscoped point 12 km from Sharqpur (indexed under tehsil 8906102908785, zero rows under 421172371).
				pkRow("shq-1", "Street 2", "122", 31.3823, 74.1891, { placeIDs: [8_906_102_908_785] }),
				// Scoped Lahore row 29 km away must be excluded as scoped.
				pkRow("lhr-1", "Street 2", "122", 31.4614, 74.4087, { locality: "Lahore" }),
				// Two distant unscoped rows within 15 km (> 2 km apart) must abstain as ambiguous.
				pkRow("amb-1", "Ambiguous St", "5", 31.41, 74.13),
				pkRow("amb-2", "Ambiguous St", "5", 31.37, 74.19),
				// Unscoped row 10 km outside an already-indexed town must be refused.
				pkRow("idx-local", "Indexed Rd", "1", 31.5, 74.3, { locality: "IndexedTown", placeIDs: [999] }),
				pkRow("idx-far", "Outside Rd", "9", 31.42, 74.3),
			]),
			sources: new Map([["openstreetmap:pk", { license: "ODbL-1.0", authority: null }]]),
			manifest: {
				name: "addresses-pk",
				version: "2026-10-26",
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "2026-10-26",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-10-26T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "PK")

		const muzExtent = { minLat: 34.366, maxLat: 34.3845, minLon: 73.4605, maxLon: 73.4765 }

		// Edge buffer recovers an unscoped point 300 m outside the locality box even when the place has other rows.
		expect(
			await lookup.find({
				street: "Awan Street",
				number: "02",
				locality: "Muzaffarabad",
				placeIDs: [421_187_637],
				near: { lat: 34.3745, lon: 73.4684 },
				bbox: muzExtent,
				extent: muzExtent,
			})
		).toMatchObject({ lat: 34.3858, lon: 73.4574 })

		const shqExtent = { minLat: 31.4547, maxLat: 31.4758, minLon: 74.0877, maxLon: 74.1108 }

		// Unindexed-locality fallback recovers a compact unscoped cluster within 15 km.
		expect(
			await lookup.find({
				street: "Street 2",
				number: "122",
				locality: "Sharqpur",
				placeIDs: [421_172_371],
				near: { lat: 31.4647, lon: 74.1021 },
				bbox: shqExtent,
				extent: shqExtent,
			})
		).toMatchObject({ lat: 31.3823, lon: 74.1891 })

		// Ambiguous unscoped hits > 2 km apart within 15 km are refused.
		expect(
			await lookup.find({
				street: "Ambiguous St",
				number: "5",
				locality: "Sharqpur",
				placeIDs: [421_172_371],
				near: { lat: 31.4647, lon: 74.1021 },
				bbox: shqExtent,
				extent: shqExtent,
			})
		).toBeNull()

		// A stated postcode disables the outside-extent fallback.
		expect(
			await lookup.find({
				street: "Street 2",
				number: "122",
				postcode: "39350",
				locality: "Sharqpur",
				placeIDs: [421_172_371],
				near: { lat: 31.4647, lon: 74.1021 },
				bbox: shqExtent,
				extent: shqExtent,
			})
		).toBeNull()

		// An already-indexed locality never reaches 10 km outside its extent.
		const idxExtent = { minLat: 31.49, maxLat: 31.51, minLon: 74.29, maxLon: 74.31 }

		expect(
			await lookup.find({
				street: "Outside Rd",
				number: "9",
				locality: "IndexedTown",
				placeIDs: [999],
				near: { lat: 31.5, lon: 74.3 },
				bbox: idxExtent,
				extent: idxExtent,
			})
		).toBeNull()
	})

	it("reads sourceSnapshotDate from layer_manifest, honors positionPreference, and reads single-hit detail when includePositions is true", async () => {
		await using dir = await temporaryDirectory("address-point-placement-snapshot-")

		await buildAddressLayer({
			records: stream([
				record("50", "53211", "Milwaukee", 43.0701, null, {
					source: "usgov-nad",
					placement: "Parcel - Centroid",
					authority: "co.milwaukee.wi.us",
				}),
				record("50", "53211", "Milwaukee", 43.0703, null, {
					source: "usgov-nad",
					placement: "Structure - Rooftop",
					authority: "co.milwaukee.wi.us",
				}),
				record("50", "53211", "Milwaukee", 43.0705, null, {
					source: "usgov-nad",
					placement: "Building Entrance",
					authority: "co.milwaukee.wi.us",
				}),
				record("60", "53211", "Milwaukee", 43.072, null, {
					source: "usgov-nad",
					placement: "entrée",
					authority: "co.milwaukee.wi.us",
				}),
				record("70", "53211", "Milwaukee", 43.073, null, {
					source: "usgov-nad",
					placement: null,
					authority: "co.milwaukee.wi.us",
				}),
			]),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: "co.milwaukee.wi.us" }]]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-12-01",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				sourceSnapshotDate: "2026-11-15",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-01T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")

		const entranceHit = await lookup.find({
			street: "Main St",
			number: "50",
			postcode: "53211",
			bbox: null,
			positionPreference: "entrance",
			includePositions: true,
		})

		expect(entranceHit).toMatchObject({
			lat: 43.0705,
			placement: "entrance",
			rawPlacement: "Building Entrance",
			sourceSnapshotDate: "2026-11-15",
		})

		expect(entranceHit?.candidates).toHaveLength(3)

		expect(entranceHit?.candidates?.[0]).toMatchObject({
			lat: 43.0705,
			placement: "Building Entrance",
			placementClass: "entrance",
			authority: "co.milwaukee.wi.us",
			chosen: true,
		})

		const parcelHit = await lookup.find({
			street: "Main St",
			number: "50",
			postcode: "53211",
			bbox: null,
			positionPreference: "parcel",
		})

		expect(parcelHit).toMatchObject({ lat: 43.0701, placement: "parcel", rawPlacement: "Parcel - Centroid" })

		// Single-hit lookup with includePositions reads detail.db and exposes real placement.
		const singleWithDetail = await lookup.find({
			street: "Main St",
			number: "60",
			postcode: "53211",
			bbox: null,
			includePositions: true,
		})

		expect(singleWithDetail).toMatchObject({ lat: 43.072, placement: "entrance", rawPlacement: "entrée" })

		// Single-hit row whose detail.db placement is null never fabricates a placement.
		const singleNullPlacement = await lookup.find({
			street: "Main St",
			number: "70",
			postcode: "53211",
			bbox: null,
			includePositions: true,
		})

		expect(singleNullPlacement?.placement).toBeUndefined()
		expect(singleNullPlacement?.rawPlacement).toBeUndefined()
		expect(singleNullPlacement?.candidates?.[0]?.placement).toBeNull()
		expect(singleNullPlacement?.candidates?.[0]?.placementClass).toBeUndefined()

		// Street centroid also forwards sourceSnapshotDate from layer_manifest.
		const centroid = await lookup.findStreetCentroid?.({ street: "Main St", postcode: "53211" })

		expect(centroid?.sourceSnapshotDate).toBe("2026-11-15")
	})

	it("surfaces matchedStatus and currentStreet on AddressPointHit when resolving a historical BAN street alias", async () => {
		await using dir = await temporaryDirectory("address-point-ban-historical-")
		const frLocale = streetLocaleForCountry("FR")
		const streetKey = normalizeStreetForKeyLocale("Avenue de la Liberté", frLocale)

		await buildAddressLayer({
			records: stream([
				{
					source: "ban:fr",
					sourceRecordID: "75101_a_1",
					country: "FR",
					subdivision: "FR-IDF",
					number: "10",
					unit: null,
					streetRaw: "Avenue de la Liberté",
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode: "75001",
					names: [
						{
							level: "locality",
							form: AddressNameForm.Bare,
							value: "Paris",
							key: normalizeLocalityForKey("Paris"),
						},
					],
					adminCode: "75101",
					lat: 48.861,
					lon: 2.34,
					placement: "entrée",
					authority: null,
					status: "current",
					streetAliases: [
						{
							name: "Ancienne Rue Nationale",
							status: "historical",
							supersededBy: "Avenue de la Liberté",
						},
					],
				},
			]),
			sources: new Map([["ban:fr", { license: "etalab-2.0", authority: "IGN" }]]),
			manifest: {
				name: "addresses-fr",
				version: "2026-12-10",
				tier: LayerTier.Shipped,
				license: "etalab-2.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-10T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "FR")

		const hit = await lookup.find({
			street: "Ancienne Rue Nationale",
			number: "10",
			postcode: "75001",
			locality: "Paris",
			bbox: null,
		})

		expect(hit).toMatchObject({
			lat: 48.861,
			lon: 2.34,
			source: "ban:fr",
			matchedStreet: "avenue de la liberte",
			streetMatch: "canonical-alias",
			matchedStatus: "historical",
			currentStreet: "Avenue de la Liberté",
		})
	})

	it("locates specific units in 220-unit MDU buildings past rowCap = 8 and never verifies missing units on base-building fallback", async () => {
		await using dir = await temporaryDirectory("address-point-mdu-220-")

		const mduRecords: AddressRecord[] = []

		for (let unitNum = 1; unitNum <= 220; unitNum++) {
			mduRecords.push({
				...record("500", "53211", "Milwaukee", 43.07 + unitNum * 0.00001, `Apt ${unitNum}`, {
					source: "usgov-nad",
					placement: "Structure - Rooftop",
				}),
				sourceRecordID: `mdu-unit-${unitNum}`,
				externalIDs: { unit_id: `U-${unitNum}` },
			})
		}

		// Base building sits at address_id 221, far past rowCap = 8.
		mduRecords.push({
			...record("500", "53211", "Milwaukee", 43.07, null, {
				source: "usgov-nad",
				placement: "Structure - Rooftop",
			}),
			sourceRecordID: "mdu-base",
			externalIDs: { building_id: "BLDG-500" },
		})

		// Single-row base-only house with no units at all.
		mduRecords.push(record("502", "53211", "Milwaukee", 43.08, null, { source: "usgov-nad" }))

		await buildAddressLayer({
			records: stream(mduRecords),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: "co.milwaukee.wi.us" }]]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-12-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")

		// Exact unit past rowCap = 8 is located with unitMatched: true and exact external_ids.
		const hit205 = await lookup.find({
			street: "Main St",
			number: "500",
			unit: "Apt 205",
			postcode: "53211",
			bbox: null,
		})

		expect(hit205).toMatchObject({
			lat: 43.07 + 205 * 0.00001,
			sourceRecordID: "mdu-unit-205",
			externalIDs: { unit_id: "U-205" },
			unitMatched: true,
		})

		// Equivalent unit designator spelling ("#205") locates the same unit.
		const hitHash205 = await lookup.find({
			street: "Main St",
			number: "500",
			unit: "#205",
			postcode: "53211",
			bbox: null,
		})

		expect(hitHash205).toMatchObject({
			sourceRecordID: "mdu-unit-205",
			unitMatched: true,
		})

		// A conflicting unit designator ("Floor 205") doesn't match "Apt 205" and falls back to the base building.
		const hitFloor205 = await lookup.find({
			street: "Main St",
			number: "500",
			unit: "Floor 205",
			postcode: "53211",
			bbox: null,
		})

		expect(hitFloor205).toMatchObject({
			lat: 43.07,
			sourceRecordID: "mdu-base",
			externalIDs: { building_id: "BLDG-500" },
			unitMatched: false,
		})

		// Missing unit ("Apt 999") falls back to base building and marks unitMatched: false.
		const hitMissing = await lookup.find({
			street: "Main St",
			number: "500",
			unit: "Apt 999",
			postcode: "53211",
			bbox: null,
		})

		expect(hitMissing).toMatchObject({
			lat: 43.07,
			sourceRecordID: "mdu-base",
			externalIDs: { building_id: "BLDG-500" },
			unitMatched: false,
		})

		// Single-row base-only house queried with a missing unit never falsely verifies the unit.
		const singleHouseMissingUnit = await lookup.find({
			street: "Main St",
			number: "502",
			unit: "Apt 999",
			postcode: "53211",
			bbox: null,
		})

		expect(singleHouseMissingUnit).toMatchObject({
			lat: 43.08,
			unitMatched: false,
		})

		// Query without a unit expands past rowCap = 8 when the first 8 rows are sub-units, finding the base building.
		const baseNoUnit = await lookup.find({
			street: "Main St",
			number: "500",
			postcode: "53211",
			bbox: null,
		})

		expect(baseNoUnit).toMatchObject({
			lat: 43.07,
			sourceRecordID: "mdu-base",
			externalIDs: { building_id: "BLDG-500" },
		})

		expect(baseNoUnit?.unitMatched).toBeUndefined()
	})

	it("round-trips external_ids (UPRN/USRN/TOID) and BAN certified/designated coverage through build.ts -> detail.db -> AddressPointHit", async () => {
		await using dir = await temporaryDirectory("address-point-extids-certified-")
		const gbLocale = streetLocaleForCountry("GB")
		const gbStreetKey = normalizeStreetForKeyLocale("Fictional Way", gbLocale)

		await buildAddressLayer({
			records: stream([
				{
					source: "os-addressbase:gb",
					sourceRecordID: "100099900001",
					country: "GB",
					subdivision: null,
					number: "42",
					unit: "Flat 1",
					streetRaw: "Fictional Way",
					streetKey: gbStreetKey,
					routeKey: canonicalizeRouteKey(gbStreetKey),
					postcode: "SW1A 9ZZ",
					names: [
						{
							level: "locality",
							form: AddressNameForm.Written,
							value: "Testminster",
							key: normalizeLocalityForKey("Testminster"),
						},
					],
					adminCode: "E09000999",
					lat: 51.50111,
					lon: -0.14111,
					placement: "rooftop",
					authority: null,
					externalIDs: {
						uprn: "100099900001",
						usrn: "99000421",
						toid: "osgb1000009990001",
					},
					certified: 1,
				},
				{
					source: "os-addressbase:gb",
					sourceRecordID: "100099900002",
					country: "GB",
					subdivision: null,
					number: "43",
					unit: null,
					streetRaw: "Fictional Way",
					streetKey: gbStreetKey,
					routeKey: canonicalizeRouteKey(gbStreetKey),
					postcode: "SW1A 9ZZ",
					names: [
						{
							level: "locality",
							form: AddressNameForm.Written,
							value: "Testminster",
							key: normalizeLocalityForKey("Testminster"),
						},
					],
					adminCode: "E09000998",
					lat: 51.65,
					lon: -0.25,
					placement: "rooftop",
					authority: null,
					externalIDs: {
						uprn: "100099900002",
						usrn: "99000422",
						toid: "osgb1000009990002",
					},
					certified: 0,
				},
			]),
			sources: new Map([["os-addressbase:gb", { license: "LicenseRef-OrdnanceSurvey-Customer", authority: null }]]),
			manifest: {
				name: "os-addressbase-gb",
				version: "2026-12-21",
				tier: LayerTier.Private,
				license: "LicenseRef-OrdnanceSurvey-Customer",
				attribution: null,
				source: "os-addressbase:gb",
				sourceVintage: "2026-12-21",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
			certifiedCoverage: true,
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "GB")

		const certifiedHit = await lookup.find({
			street: "Fictional Way",
			number: "42",
			unit: "Flat 1",
			postcode: "SW1A 9ZZ",
			bbox: null,
		})

		expect(certifiedHit).toMatchObject({
			source: "os-addressbase:gb",
			sourceRecordID: "100099900001",
			externalIDs: {
				uprn: "100099900001",
				usrn: "99000421",
				toid: "osgb1000009990001",
			},
			localityNorm: "testminster",
			unitMatched: true,
			certified: true,
		})

		const uncertifiedHit = await lookup.find({
			street: "Fictional Way",
			number: "43",
			postcode: "SW1A 9ZZ",
			bbox: null,
		})

		expect(uncertifiedHit).toMatchObject({
			sourceRecordID: "100099900002",
			externalIDs: {
				uprn: "100099900002",
				usrn: "99000422",
				toid: "osgb1000009990002",
			},
			certified: false,
		})

		// Verify lookup.db layer_coverage classifies certified commune cells as `designated`
		// and uncertified commune cells as `source_present`.
		using lookupDB = new DatabaseClient<never>(dir.path("lookup.db"), { readOnly: true })
		const certifiedCell = shortCellToInt(latLngToCell(51.50111, -0.14111, ADDRESS_LAYER_COVERAGE_RESOLUTION))
		const uncertifiedCell = shortCellToInt(latLngToCell(51.65, -0.25, ADDRESS_LAYER_COVERAGE_RESOLUTION))

		expect(await readLayerCoverage(lookupDB, certifiedCell)).toMatchObject({ basis: "designated", observedRows: 1 })

		expect(await readLayerCoverage(lookupDB, uncertifiedCell)).toMatchObject({
			basis: "source_present",
			observedRows: 1,
		})
	})

	it("recovers wrong postcodes via key_locality, nearby/edit1 conflict resolution, and corroborated one-edit key_postcode", async () => {
		await using dir = await temporaryDirectory("address-point-wrong-postcode-")

		const mkRow = (
			id: string,
			streetRaw: string,
			number: string,
			postcode: string | null,
			locality: string,
			lat: number,
			lon: number
		): AddressRecord => {
			const streetKey = normalizeStreetForKey(streetRaw)

			return {
				source: "usgov-nad",
				sourceRecordID: id,
				country: "US",
				subdivision: "US-WI",
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode,
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: locality,
						key: normalizeLocalityForKey(locality),
					},
				],
				adminCode: null,
				lat,
				lon,
				placement: "Structure - Rooftop",
				authority: null,
			}
		}

		await buildAddressLayer({
			records: stream([
				mkRow("wauwatosa-6840", "Blanchard St", "6840", "53213", "Wauwatosa", 43.0512, -87.9978),
				// Postcode `53214` (5 km away) conflicts with Wauwatosa in West Allis.
				mkRow("west-allis-6840", "Blanchard St", "6840", "53214", "West Allis", 43.012, -88.015),
				// Distant conflicting postcode `53703` (~110 km away, 2 edits from `53213`) in Madison.
				mkRow("madison-500", "State St", "500", "53703", "Madison", 43.0747, -89.3941),
				mkRow("wauwatosa-500", "State St", "500", "53213", "Wauwatosa", 43.051, -88.005),
				// Unique record for corroborated one-edit postcode recovery (`98O52` -> `98052`).
				mkRow("redmond-15800", "NE One Microsoft Way", "15800", "98052", "Redmond", 47.6409, -122.1297),
				// Ambiguous across two one-edit neighbor postcodes (`53213` and `53214`).
				mkRow("ambig-1", "Oak St", "100", "53213", "Wauwatosa", 43.05, -88),
				mkRow("ambig-2", "Oak St", "100", "53214", "West Allis", 43.01, -88.01),
			]),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: null }]]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-12-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")

		// Wrong ZIP `53299` falls through to `key_locality`, recovers `53213`, and sets `unfollowed`.
		expect(
			await lookup.find({
				street: "Blanchard St",
				number: "6840",
				postcode: "53299",
				locality: "Wauwatosa",
				bbox: null,
			})
		).toMatchObject({
			lat: 43.0512,
			postcode: "53213",
			postcodeMatch: "unfollowed",
		})

		// One-edit conflicting postcode `53214` (5 km away) yields to Wauwatosa (`53213`).
		expect(
			await lookup.find({
				street: "Blanchard St",
				number: "6840",
				postcode: "53214",
				locality: "Wauwatosa",
				near: { lat: 43.0495, lon: -88.0076 },
				bbox: null,
			})
		).toMatchObject({
			lat: 43.0512,
			postcode: "53213",
			postcodeMatch: "unfollowed",
		})

		// Far (> 50 km) 2-edit conflict (`53703` Madison vs `53213` Wauwatosa) doesn't override postcode.
		expect(
			await lookup.find({
				street: "State St",
				number: "500",
				postcode: "53703",
				locality: "Wauwatosa",
				near: { lat: 43.0495, lon: -88.0076 },
				bbox: null,
			})
		).toMatchObject({
			lat: 43.0747,
			postcode: "53703",
		})

		// Corroborated one-edit postcode recovery (`98O52` -> `98052`, `53231` -> `53213`).
		expect(
			await lookup.find({
				street: "NE One Microsoft Way",
				number: "15800",
				postcode: "98O52",
				bbox: null,
			})
		).toMatchObject({
			lat: 47.6409,
			postcode: "98052",
			postcodeMatch: "edit1",
		})

		// Ambiguous one-edit postcode (`53219` -> `53213` and `53214`) abstains.
		expect(
			await lookup.find({
				street: "Oak St",
				number: "100",
				postcode: "53219",
				bbox: null,
			})
		).toBeNull()
	})

	it("recovers bounded adjacent-suburb hits via subregion/region, accepts single-building dual localities, and abstains on collisions or threshold breaches", async () => {
		await using dir = await temporaryDirectory("address-point-neighbor-suburb-")

		const bellevueExtent = { minLat: 47.535, maxLat: 47.661, minLon: -122.223, maxLon: -122.079 }

		const waRow = (
			id: string,
			streetRaw: string,
			number: string,
			postcode: string,
			localities: readonly string[],
			subregion: string | null,
			lat: number,
			lon: number
		): AddressRecord => {
			const streetKey = normalizeStreetForKey(streetRaw)

			return {
				source: "usgov-nad",
				sourceRecordID: id,
				country: "US",
				subdivision: "US-WA",
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode,
				names: [
					...localities.map((value) => ({
						level: "locality" as const,
						form: AddressNameForm.Written,
						value,
						key: normalizeLocalityForKey(value),
					})),
					...(subregion
						? [
								{
									level: "subregion" as const,
									form: AddressNameForm.Written,
									value: subregion,
									key: normalizeLocalityForKey(subregion),
								},
							]
						: []),
				],
				adminCode: null,
				lat,
				lon,
				placement: "Structure - Rooftop",
				authority: null,
			}
		}

		await buildAddressLayer({
			records: stream([
				// Unique adjacent-suburb hit in Redmond (inside Bellevue bbox edge, 0 km from extent edge).
				waRow("ms-15800", "NE One Microsoft Way", "15800", "98052", ["Redmond"], "King", 47.6409, -122.1297),
				// Single building carrying both municipal (`Redmond`) and postal (`Kirkland`) locality names.
				waRow("dual-loc", "133rd Ave NE", "9862", "98033", ["Redmond", "Kirkland"], "King", 47.688, -122.164),
				// Multi-suburb collision: same street + number in Redmond and Kirkland (~5 km apart).
				waRow("collide-redmond", "Main St", "100", "98052", ["Redmond"], "King", 47.674, -122.121),
				waRow("collide-kirkland", "Main St", "100", "98033", ["Kirkland"], "King", 47.676, -122.206),
				// Multi-suburb collision right across a city border (~0.2 km apart, disjoint locality sets).
				waRow("border-a", "Border Rd", "50", "98052", ["Redmond"], "King", 47.67, -122.15),
				waRow("border-b", "Border Rd", "50", "98033", ["Kirkland"], "King", 47.671, -122.151),
				// Cluster spread breach: two hits in Redmond ~0.8 km apart (> 0.5 km).
				waRow("spread-a", "Spread Way", "77", "98052", ["Redmond"], "King", 47.67, -122.11),
				waRow("spread-b", "Spread Way", "77", "98052", ["Redmond"], "King", 47.677, -122.11),
				// Distance boundary: 9.5 km north of Bellevue maxLat (47.661 + 0.085 ≈ 47.746) -> inside 10 km.
				waRow("near-9km", "Edge Rd", "10", "98072", ["Woodinville"], "King", 47.746, -122.15),
				// Distance boundary: 11.5 km north of Bellevue maxLat (47.661 + 0.104 ≈ 47.765) -> past 10 km.
				waRow("far-11km", "Far Rd", "999", "98072", ["Woodinville"], "King", 47.765, -122.15),
			]),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: null }]]),
			manifest: {
				name: "addresses-us-wa",
				version: "2026-12-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")

		expect(NEIGHBOR_SUBURB_MAX_DISTANCE_KM).toBe(10)
		expect(NEIGHBOR_SUBURB_MAX_SPREAD_KM).toBe(0.5)

		const bellevueQuery = {
			locality: "Bellevue",
			subregion: "King",
			near: { lat: 47.61, lon: -122.17 },
			bbox: bellevueExtent,
			extent: bellevueExtent,
		}

		// Unique adjacent-suburb hit in Redmond recovers with `neighborSuburb: true`.
		expect(await lookup.find({ ...bellevueQuery, street: "NE One Microsoft Way", number: "15800" })).toMatchObject({
			lat: 47.6409,
			postcode: "98052",
			localityNorm: "redmond",
			neighborSuburb: true,
		})

		// Single building with both municipal and postal locality names is accepted.
		expect(await lookup.find({ ...bellevueQuery, street: "133rd Ave NE", number: "9862" })).toMatchObject({
			lat: 47.688,
			neighborSuburb: true,
		})

		// Multi-suburb collisions abstain (both far-apart and close disjoint-locality border hits).
		expect(await lookup.find({ ...bellevueQuery, street: "Main St", number: "100" })).toBeNull()
		expect(await lookup.find({ ...bellevueQuery, street: "Border Rd", number: "50" })).toBeNull()

		// Spread > 0.5 km abstains.
		expect(await lookup.find({ ...bellevueQuery, street: "Spread Way", number: "77" })).toBeNull()

		// Inside 10 km extent boundary accepts.
		// Past 10 km extent boundary abstains.
		expect(await lookup.find({ ...bellevueQuery, street: "Edge Rd", number: "10" })).toMatchObject({
			lat: 47.746,
			neighborSuburb: true,
		})

		expect(await lookup.find({ ...bellevueQuery, street: "Far Rd", number: "999" })).toBeNull()
	})

	it("performs zero detail.db opens/queries on default single-hit lookups and populates canonical AddressPointHit.record when includeRecord is true", async () => {
		await using dir = await temporaryDirectory("address-point-include-record-")

		const streetKey = normalizeStreetForKey("Northeast ONE MICROSOFT Way")

		const makeRec = (overrides: Partial<AddressRecord>): AddressRecord => {
			const rawStreet = overrides.streetRaw ?? "Northeast ONE MICROSOFT Way"
			const normalizedStreet = overrides.streetKey ?? normalizeStreetForKey(rawStreet)
			const normalizedRoute = overrides.routeKey ?? canonicalizeRouteKey(normalizedStreet)

			return {
				source: "usgov-nad",
				sourceRecordID: "NAD-1197343",
				country: "US",
				subdivision: "US-WA",
				number: "15860",
				unit: null,
				streetRaw: rawStreet,
				streetKey: normalizedStreet,
				routeKey: normalizedRoute,
				postcode: "98052",
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: "City of Redmond",
						key: normalizeLocalityForKey("City of Redmond"),
					},
					{
						level: "locality",
						form: AddressNameForm.Bare,
						value: "Redmond",
						key: normalizeLocalityForKey("Redmond"),
					},
					{
						level: "locality",
						form: AddressNameForm.Postal,
						value: "REDMOND",
						key: normalizeLocalityForKey("REDMOND"),
					},
					{
						level: "region",
						form: AddressNameForm.Written,
						value: "WA",
						key: normalizeLocalityForKey("WA"),
					},
				],
				adminCode: "5357535",
				lat: 47.640115,
				lon: -122.128886,
				placement: "Structure - Rooftop",
				authority: "co.king.wa.us",
				status: "current",
				...overrides,
			}
		}

		await buildAddressLayer({
			records: stream([
				// Single-hit Redmond record (no external_ids on usgov-nad, matching production US layers).
				makeRec({ streetKey }),
				// Separate source carrying external_ids and superseded lifecycle metadata.
				makeRec({
					source: "os-addressbase:us",
					sourceRecordID: "UPRN-9001",
					number: "900",
					streetRaw: "Legacy Way",
					postcode: "98052",
					status: "retired",
					supersededBy: "Modern Way",
					externalIDs: { uprn: "UPRN-9001" },
				}),
				// Multi-source disagreeing postcode on the same locality key.
				makeRec({
					source: "usgov-nad",
					sourceRecordID: "NAD-DISAGREE-1",
					number: "500",
					streetRaw: "Main St",
					postcode: "98052",
				}),
				makeRec({
					source: "openaddresses:us/wa/king",
					sourceRecordID: "OA-DISAGREE-2",
					number: "500",
					streetRaw: "Main St",
					postcode: "98053",
				}),
				// Multi-source agreeing abbreviation (`Oak St` vs `Oak Street`, same postcode).
				makeRec({
					source: "usgov-nad",
					sourceRecordID: "NAD-AGREE-1",
					number: "600",
					streetRaw: "Oak St",
					postcode: "98052",
				}),
				makeRec({
					source: "openaddresses:us/wa/king",
					sourceRecordID: "OA-AGREE-2",
					number: "600",
					streetRaw: "Oak Street",
					postcode: "98052",
				}),
			]),
			sources: new Map([
				["usgov-nad", { license: "LicenseRef-USGov-Public-Domain", authority: "co.king.wa.us" }],
				["openaddresses:us/wa/king", { license: "CC-BY-4.0", authority: null }],
				["os-addressbase:us", { license: "CC0-1.0", authority: "Test Register" }],
			]),
			manifest: {
				name: "addresses-us-wa",
				version: "2026-12-21",
				tier: LayerTier.Shipped,
				license: "LicenseRef-US-Mixed",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookupDB = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		using detailDB = new DatabaseClient<unknown>(dir.path("detail.db"), { readOnly: true })
		const rawDetailRunner = localAddressStatementRunner(detailDB)
		const detailSQLCalls: string[] = []

		const openDetailSpy = vi.fn(async () => ({
			query: async <Row>(sql: string, parameters: readonly (string | number)[]): Promise<Row[]> => {
				detailSQLCalls.push(sql)

				return rawDetailRunner.query<Row>(sql, parameters)
			},
		}))

		const lookup = new AddressKeyPointLookup(localAddressStatementRunner(lookupDB), {
			country: "US",
			detail: openDetailSpy,
		})

		// Default single-hit lookup (includeRecord omitted and explicit false) makes zero detail.db opens or queries.
		const defaultHit = await lookup.find({
			street: "NE ONE MICROSOFT WAY",
			number: "15860",
			locality: "Redmond",
			bbox: null,
		})

		expect(defaultHit?.lat).toBeCloseTo(47.640115, 5)
		expect(defaultHit?.record).toBeUndefined()
		expect(openDetailSpy).toHaveBeenCalledTimes(0)
		expect(detailSQLCalls).toHaveLength(0)

		const explicitFalseHit = await lookup.find({
			street: "NE ONE MICROSOFT WAY",
			number: "15860",
			locality: "Redmond",
			bbox: null,
			includeRecord: false,
		})

		expect(explicitFalseHit?.record).toBeUndefined()
		expect(openDetailSpy).toHaveBeenCalledTimes(0)
		expect(detailSQLCalls).toHaveLength(0)

		// With includeRecord: true, opens detail.db once and runs a single SELECT query (plus one pragma_table_info check).
		const withRecord = await lookup.find({
			street: "NE ONE MICROSOFT WAY",
			number: "15860",
			locality: "Redmond",
			bbox: null,
			includeRecord: true,
		})

		expect(openDetailSpy).toHaveBeenCalledTimes(1)

		const addressSelects = detailSQLCalls.filter((sql) => sql.includes("FROM address"))

		expect(addressSelects).toHaveLength(1)
		expect(withRecord?.postcode).toBe("98052")
		expect(withRecord?.localityNorm).toBe("redmond")

		// Prefers form: "postal" ("REDMOND") over "bare" ("Redmond") over "written" ("City of Redmond").
		expect(withRecord?.record).toEqual({
			streetRaw: "Northeast ONE MICROSOFT Way",
			number: "15860",
			unit: null,
			postcode: "98052",
			locality: "REDMOND",
			region: "WA",
			names: [
				{ level: "locality", form: "written", value: "City of Redmond" },
				{ level: "locality", form: "bare", value: "Redmond" },
				{ level: "locality", form: "postal", value: "REDMOND" },
				{ level: "region", form: "written", value: "WA" },
			],
			adminCode: "5357535",
			authority: "co.king.wa.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-1197343",
			status: "current",
			sourceTextDisagreement: false,
		})

		// A source with external_ids and lifecycle metadata returns them on includeRecord: true.
		const legacyHit = await lookup.find({
			street: "Legacy Way",
			number: "900",
			locality: "Redmond",
			bbox: null,
			includeRecord: true,
		})

		expect(legacyHit?.record?.externalIDs).toEqual({ uprn: "UPRN-9001" })
		expect(legacyHit?.record?.status).toBe("retired")
		expect(legacyHit?.record?.supersededBy).toBe("Modern Way")

		// Multi-source postcode disagreement sets sourceTextDisagreement: true.
		const disagreeHit = await lookup.find({
			street: "Main St",
			number: "500",
			locality: "Redmond",
			bbox: null,
			includeRecord: true,
		})

		expect(disagreeHit?.record?.sourceTextDisagreement).toBe(true)

		// Multi-source agreeing abbreviation (`Oak St` vs `Oak Street`) keeps sourceTextDisagreement: false.
		const agreeHit = await lookup.find({
			street: "Oak St",
			number: "600",
			locality: "Redmond",
			bbox: null,
			includeRecord: true,
		})

		expect(agreeHit?.record?.sourceTextDisagreement).toBe(false)
	})

	it("reads build-time disputed coordinate provenance and opens legacy databases without the disputed column", async () => {
		await using dir = await temporaryDirectory("point-lookup-disputed-")
		const oa = "openaddresses:us/wi/statewide"

		await buildAddressLayer({
			records: stream([
				record("200", "53211", "Milwaukee", 43.08, null, { lon: -87.88 }),
				record("200", "53211", "Milwaukee", 43.0815, null, { source: oa, lon: -87.88 }),
				record("100", "53211", "Milwaukee", 43.07, null, { lon: -87.88 }),
			]),
			sources: new Map([
				["usgov-nad", { license: "LicenseRef-USGov-Public-Domain", authority: "US DOT" }],
				[oa, { license: null, authority: null }],
			]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-12-22",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-22T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
			duplicates: {
				rank: (source) => (source === "usgov-nad" ? 0 : 1),
				unitIdentifier: () => null,
			},
		})

		using lookupDB = new DatabaseClient<AddressLookupDatabase>(dir.path("lookup.db"), { readOnly: true })
		using detailDB = new DatabaseClient<AddressDetailDatabase>(dir.path("detail.db"), { readOnly: true })

		const pointLookup = new AddressKeyPointLookup(localAddressStatementRunner(lookupDB), {
			country: "US",
			detail: localAddressStatementRunner(detailDB),
		})

		// Single-hit disputed lookup surfaces `disputed: true` even without opening detail.db.
		const disputedHit = await pointLookup.find({
			street: "Main St",
			number: "200",
			postcode: "53211",
			bbox: null,
		})

		expect(disputedHit?.disputed).toBe(true)

		// With includeRecord: true, disputed propagates onto AddressPointRecord as well.
		const disputedWithRecord = await pointLookup.find({
			street: "Main St",
			number: "200",
			postcode: "53211",
			bbox: null,
			includeRecord: true,
		})

		expect(disputedWithRecord?.disputed).toBe(true)
		expect(disputedWithRecord?.record?.disputed).toBe(true)

		const normalHit = await pointLookup.find({
			street: "Main St",
			number: "100",
			postcode: "53211",
			bbox: null,
			includeRecord: true,
		})

		expect(normalHit?.disputed).toBeUndefined()
		expect(normalHit?.record?.disputed).toBeUndefined()

		// Pre-existing schema without `disputed` column opens without error and defaults disputed to false/absent.
		const legacyLookupPath = dir.path("legacy-lookup.db")
		const legacyDetailPath = dir.path("legacy-detail.db")

		{
			using legacyLookup = new DatabaseClient<AddressLookupDatabase>(legacyLookupPath)

			legacyLookup.exec(`
				CREATE TABLE source (source_id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, license TEXT, authority TEXT, records INTEGER NOT NULL);
				INSERT INTO source VALUES (1, 'usgov-nad', 'LicenseRef-USGov-Public-Domain', 'US DOT', 1);
				CREATE TABLE layer_manifest (name TEXT, version TEXT, tier TEXT, license TEXT, attribution TEXT, source TEXT, source_vintage TEXT, build_cmd TEXT, build_sha TEXT, freshness_policy TEXT, created_at TEXT, schema_version INTEGER);
				INSERT INTO layer_manifest VALUES ('legacy', '2026-11-01', 'shipped', 'CC0-1.0', NULL, 'fixture', '2026-11-01', 'test', '0', 'sealed', '2026-11-01T00:00:00Z', 1);
				CREATE TABLE key_postcode (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, source_id INTEGER NOT NULL, PRIMARY KEY (scope, street, number, address_id)) WITHOUT ROWID;
				INSERT INTO key_postcode VALUES ('53211', '${normalizeStreetForKey("N Downer Ave")}', '100', 1, 43.07, -87.88, 1);
				CREATE TABLE key_locality (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, source_id INTEGER NOT NULL, PRIMARY KEY (scope, street, number, address_id)) WITHOUT ROWID;
				CREATE TABLE key_subregion (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, source_id INTEGER NOT NULL, PRIMARY KEY (scope, street, number, address_id)) WITHOUT ROWID;
				CREATE TABLE key_region (street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, source_id INTEGER NOT NULL, PRIMARY KEY (street, number, address_id)) WITHOUT ROWID;
			`)

			using legacyDetail = new DatabaseClient<AddressDetailDatabase>(legacyDetailPath)

			legacyDetail.exec(`
				CREATE TABLE address (address_id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL, source_record_id TEXT NOT NULL, country TEXT NOT NULL, number TEXT NOT NULL, unit TEXT, street_raw TEXT NOT NULL, postcode TEXT, names TEXT NOT NULL, admin_code TEXT, lat REAL NOT NULL, lon REAL NOT NULL, placement TEXT, authority TEXT);
				INSERT INTO address VALUES (1, 1, 'legacy-100', 'US', '100', NULL, 'N Downer Ave', '53211', '[{"level":"locality","form":"bare","value":"Milwaukee"}]', NULL, 43.07, -87.88, 'Rooftop', 'milwaukee.gov');
			`)
		}

		using openedLegacyLookup = new DatabaseClient<AddressLookupDatabase>(legacyLookupPath, { readOnly: true })
		using openedLegacyDetail = new DatabaseClient<AddressDetailDatabase>(legacyDetailPath, { readOnly: true })

		const legacyPointLookup = new AddressKeyPointLookup(localAddressStatementRunner(openedLegacyLookup), {
			country: "US",
			detail: localAddressStatementRunner(openedLegacyDetail),
		})

		const legacyHit = await legacyPointLookup.find({
			street: "N Downer Ave",
			number: "100",
			postcode: "53211",
			bbox: null,
			includeRecord: true,
		})

		expect(legacyHit).not.toBeNull()
		expect(legacyHit?.lat).toBe(43.07)
		expect(Boolean(legacyHit?.disputed)).toBe(false)
		expect(Boolean(legacyHit?.record?.disputed)).toBe(false)
	})
})
