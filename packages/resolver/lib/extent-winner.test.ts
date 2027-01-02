// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EMPTY_PLACE_FIELDS, type ResolvedPlace, type ResolverBackend } from "@mailwoman/core/resolver"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { ADMIN_LADDER_LOCALITY_FIRST, ADMIN_LADDER_POSTCODE_FIRST, adminLadderForNodes } from "#admin/winner"
import { applyExtentAdminWinner, readExtentWinner } from "#extent-winner"
import { createWOFResolver } from "#resolve"

const NY_LOCALITY_BBOX = { minLat: 40.496134, maxLat: 40.915533, minLon: -74.255591, maxLon: -73.700009 }
const ZIP_10112_BBOX = { minLat: 40.758436, maxLat: 40.759899, minLon: -73.980886, maxLon: -73.97845 }

const TONOPAH_BBOX = { minLat: 38.047894, maxLat: 38.15232, minLon: -117.315655, maxLon: -117.186046 }
const ZIP_89049_BBOX = { minLat: 37.863911, maxLat: 39.161793, minLon: -117.625891, maxLon: -115.421581 }

const PARIS_BBOX = { minLat: 48.815607, maxLat: 48.902008, minLon: 2.224225, maxLon: 2.469769 }
const ZIP_75005_BBOX = { minLat: 48.836836, maxLat: 48.853993, minLon: 2.336591, maxLon: 2.365944 }

function makeNode(tag: AddressNode["tag"], value: string, over: Partial<AddressNode> = {}): AddressNode {
	return {
		tag,
		value,
		start: 0,
		end: value.length,
		confidence: 1,
		children: [],
		...over,
	}
}

function makeResolvedPlace(
	over: Partial<ResolvedPlace> & Pick<ResolvedPlace, "id" | "name" | "placetype" | "lat" | "lon">
): ResolvedPlace {
	return {
		...EMPTY_PLACE_FIELDS,
		score: 5,
		...over,
	}
}

function makeBackend(places: readonly ResolvedPlace[]): ResolverBackend {
	return {
		async findPlace(query) {
			const needle = query.text.trim().toLowerCase()
			const types = Array.isArray(query.placetype) ? query.placetype : query.placetype ? [query.placetype] : null

			return places.filter((p) => {
				if (p.name.toLowerCase() !== needle) return false

				if (types && !types.includes(p.placetype)) return false

				if (query.country && p.country && p.country.toUpperCase() !== query.country.toUpperCase()) return false

				return true
			})
		},
	}
}

describe("applyExtentAdminWinner", () => {
	it("picks a small postcode contained inside a large city and flips the admin ladder to postcode-first", () => {
		const locality = makeNode("locality", "New York", {
			placeID: "wof:85977539",
			lat: 40.68295,
			lon: -73.9708,
			metadata: { resolver_country: "US", resolver_name: "New York", resolver_bbox: NY_LOCALITY_BBOX },
		})

		const postcode = makeNode("postcode", "10112", {
			placeID: "wof:554785745",
			lat: 40.759167,
			lon: -73.979668,
			metadata: { resolver_country: "US", resolver_name: "10112", resolver_bbox: ZIP_10112_BBOX },
		})

		const winner = applyExtentAdminWinner([locality, postcode])

		expect(winner).not.toBeNull()
		expect(winner?.chosenTier).toBe("postcode")
		expect(winner?.overTier).toBe("locality")
		expect(winner?.containment).toBe("point_in_bbox")
		expect(winner?.chosenAreaKm2).toBeGreaterThan(0.01)
		expect(winner?.chosenAreaKm2).toBeLessThan(0.1)
		expect(winner?.overAreaKm2).toBeGreaterThan(1500)
		expect(readExtentWinner(postcode)).toEqual(winner)
		expect(readExtentWinner(locality)).toBeNull()
		expect(adminLadderForNodes([locality, postcode])).toBe(ADMIN_LADDER_POSTCODE_FIRST)
	})

	it("picks a small town contained inside a wide rural postcode, even in a postcode-first country", () => {
		const locality = makeNode("locality", "Tonopah", {
			placeID: "wof:85974973",
			lat: 38.082202,
			lon: -117.227635,
			metadata: { resolver_country: "DE", resolver_name: "Tonopah", resolver_bbox: TONOPAH_BBOX },
		})

		const postcode = makeNode("postcode", "89049", {
			placeID: "wof:554751569",
			lat: 38.364434,
			lon: -116.261483,
			metadata: { resolver_country: "DE", resolver_name: "89049", resolver_bbox: ZIP_89049_BBOX },
		})

		// Without extent_winner, DE defaults to postcode-first.
		expect(adminLadderForNodes([locality, postcode])).toBe(ADMIN_LADDER_POSTCODE_FIRST)

		const winner = applyExtentAdminWinner([locality, postcode])

		expect(winner).not.toBeNull()
		expect(winner?.chosenTier).toBe("locality")
		expect(winner?.overTier).toBe("postcode")
		expect(winner?.chosenAreaKm2).toBeLessThan(200)
		expect(winner?.overAreaKm2).toBeGreaterThan(20_000)
		expect(readExtentWinner(locality)).toEqual(winner)
		expect(readExtentWinner(postcode)).toBeNull()
		expect(adminLadderForNodes([locality, postcode])).toBe(ADMIN_LADDER_LOCALITY_FIRST)
	})

	it("picks a street centroid contained inside postcode and locality bboxes and records the finest containing place", () => {
		const street = makeNode("street", "Rue des Lyonnais", {
			metadata: {
				resolution_tier: "street",
				street_centroid: { lat: 48.83836125, lon: 2.34668021875, source: "ban:fr", release: "2026-05-18" },
				uncertainty_m: 75,
			},
		})

		const postcode = makeNode("postcode", "75005", {
			placeID: "wof:554000001",
			lat: 48.844509,
			lon: 2.349859,
			metadata: { resolver_country: "FR", resolver_name: "75005", resolver_bbox: ZIP_75005_BBOX },
		})

		const locality = makeNode("locality", "Paris", {
			placeID: "wof:101751119",
			lat: 48.858705,
			lon: 2.342865,
			metadata: { resolver_country: "FR", resolver_name: "Paris", resolver_bbox: PARIS_BBOX },
		})

		const winner = applyExtentAdminWinner([street, postcode, locality])

		expect(winner).not.toBeNull()
		expect(winner?.chosenTier).toBe("street")
		expect(winner?.overTier).toBe("postcode")
		expect(winner?.chosenAreaKm2).toBeCloseTo(Math.PI * 0.075 ** 2, 6)
		expect(winner?.overAreaKm2).toBeGreaterThan(3)
		expect(winner?.overAreaKm2).toBeLessThan(6)
		expect(readExtentWinner(street)).toEqual(winner)
		expect(street.metadata?.["resolution_tier"]).toBe("street")
	})

	it("demotes a street centroid outside every resolved coarser bbox and falls back to the coherent admin winner", () => {
		const street = makeNode("street", "Rue des Lyonnais", {
			metadata: {
				resolution_tier: "street",
				// Point in Marseille, far outside both 75005 and Paris bboxes.
				street_centroid: { lat: 43.2965, lon: 5.3698, source: "ban:fr", release: "2026-05-18" },
				uncertainty_m: 75,
			},
		})

		const postcode = makeNode("postcode", "75005", {
			placeID: "wof:554000001",
			lat: 48.844509,
			lon: 2.349859,
			metadata: { resolver_country: "FR", resolver_name: "75005", resolver_bbox: ZIP_75005_BBOX },
		})

		const locality = makeNode("locality", "Paris", {
			placeID: "wof:101751119",
			lat: 48.858705,
			lon: 2.342865,
			metadata: { resolver_country: "FR", resolver_name: "Paris", resolver_bbox: PARIS_BBOX },
		})

		const winner = applyExtentAdminWinner([street, postcode, locality])

		expect(street.metadata?.["resolution_tier"]).toBeUndefined()
		expect(street.metadata?.["extent_street_rejected"]).toBe(true)
		expect(winner?.chosenTier).toBe("postcode")
		expect(winner?.overTier).toBe("locality")
	})

	it("refuses a smaller postcode outside the locality bbox and keeps the locality-first ladder", () => {
		const locality = makeNode("locality", "New York", {
			placeID: "wof:85977539",
			lat: 40.68295,
			lon: -73.9708,
			metadata: { resolver_country: "US", resolver_name: "New York", resolver_bbox: NY_LOCALITY_BBOX },
		})

		// A tiny postcode in Los Angeles, strictly outside New York's bbox.
		const distantPostcode = makeNode("postcode", "90210", {
			placeID: "wof:554785999",
			lat: 34.101056,
			lon: -118.414734,
			metadata: {
				resolver_country: "US",
				resolver_name: "90210",
				resolver_bbox: { minLat: 34.067, maxLat: 34.135, minLon: -118.442, maxLon: -118.39 },
			},
		})

		const winner = applyExtentAdminWinner([locality, distantPostcode])

		expect(winner).toBeNull()
		expect(readExtentWinner(distantPostcode)).toBeNull()
		expect(readExtentWinner(locality)).toBeNull()
		expect(adminLadderForNodes([locality, distantPostcode])).toBe(ADMIN_LADDER_LOCALITY_FIRST)
	})

	it("refuses cross-country candidates even when one point falls inside the other bbox", () => {
		const locality = makeNode("locality", "New York", {
			placeID: "wof:85977539",
			lat: 40.68295,
			lon: -73.9708,
			metadata: { resolver_country: "US", resolver_name: "New York", resolver_bbox: NY_LOCALITY_BBOX },
		})

		const foreignPostcode = makeNode("postcode", "10112", {
			placeID: "wof:999",
			lat: 40.759167,
			lon: -73.979668,
			metadata: { resolver_country: "CA", resolver_name: "10112", resolver_bbox: ZIP_10112_BBOX },
		})

		expect(applyExtentAdminWinner([locality, foreignPostcode])).toBeNull()
	})

	it("never treats a missing or degenerate bbox as zero area and falls back safely", () => {
		const localityWithBox = makeNode("locality", "New York", {
			placeID: "wof:85977539",
			lat: 40.68295,
			lon: -73.9708,
			metadata: { resolver_country: "US", resolver_name: "New York", resolver_bbox: NY_LOCALITY_BBOX },
		})

		const postcodeNoBox = makeNode("postcode", "10112", {
			placeID: "wof:554785745",
			lat: 40.759167,
			lon: -73.979668,
			metadata: { resolver_country: "US", resolver_name: "10112" },
		})

		expect(applyExtentAdminWinner([localityWithBox, postcodeNoBox])).toBeNull()
		expect(adminLadderForNodes([localityWithBox, postcodeNoBox])).toBe(ADMIN_LADDER_LOCALITY_FIRST)

		const postcodeDegenerateBox = makeNode("postcode", "10112", {
			placeID: "wof:554785745",
			lat: 40.759167,
			lon: -73.979668,
			metadata: {
				resolver_country: "US",
				resolver_name: "10112",
				resolver_bbox: { minLat: 40.759, maxLat: 40.759, minLon: -73.979, maxLon: -73.979 },
			},
		})

		expect(applyExtentAdminWinner([localityWithBox, postcodeDegenerateBox])).toBeNull()

		const localityNoBox = makeNode("locality", "New York", {
			placeID: "wof:85977539",
			lat: 40.68295,
			lon: -73.9708,
			metadata: { resolver_country: "US", resolver_name: "New York" },
		})

		const postcodeWithBox = makeNode("postcode", "10112", {
			placeID: "wof:554785745",
			lat: 40.759167,
			lon: -73.979668,
			metadata: { resolver_country: "US", resolver_name: "10112", resolver_bbox: ZIP_10112_BBOX },
		})

		expect(applyExtentAdminWinner([localityNoBox, postcodeWithBox])).toBeNull()
	})

	it("stands down when address_point, interpolated, or landmark answers already exist", () => {
		const locality = makeNode("locality", "New York", {
			placeID: "wof:85977539",
			lat: 40.68295,
			lon: -73.9708,
			metadata: { resolver_country: "US", resolver_name: "New York", resolver_bbox: NY_LOCALITY_BBOX },
		})

		const postcode = makeNode("postcode", "10112", {
			placeID: "wof:554785745",
			lat: 40.759167,
			lon: -73.979668,
			metadata: { resolver_country: "US", resolver_name: "10112", resolver_bbox: ZIP_10112_BBOX },
		})

		const rooftopStreet = makeNode("street", "Rockefeller Plaza", {
			metadata: { resolution_tier: "address_point" },
		})

		expect(applyExtentAdminWinner([rooftopStreet, locality, postcode])).toBeNull()

		const interpolatedStreet = makeNode("street", "Rockefeller Plaza", {
			metadata: { resolution_tier: "interpolated" },
		})

		expect(applyExtentAdminWinner([interpolatedStreet, locality, postcode])).toBeNull()

		const landmark = makeNode("venue", "Rockefeller Center", {
			lat: 40.7587,
			lon: -73.9787,
			metadata: { landmark_sitelinks: 42 },
		})

		expect(applyExtentAdminWinner([landmark, locality, postcode])).toBeNull()
	})
})

describe("resolveTree with extentAdminWinner switch", () => {
	const backend = makeBackend([
		makeResolvedPlace({
			id: 85_977_539,
			name: "New York",
			placetype: "locality",
			country: "US",
			lat: 40.68295,
			lon: -73.9708,
			bbox: NY_LOCALITY_BBOX,
		}),
		makeResolvedPlace({
			id: 554_785_745,
			name: "10112",
			placetype: "postalcode",
			country: "US",
			lat: 40.759167,
			lon: -73.979668,
			bbox: ZIP_10112_BBOX,
		}),
		makeResolvedPlace({
			id: 85_974_973,
			name: "Tonopah",
			placetype: "locality",
			country: "US",
			lat: 38.082202,
			lon: -117.227635,
			bbox: TONOPAH_BBOX,
		}),
		makeResolvedPlace({
			id: 554_751_569,
			name: "89049",
			placetype: "postalcode",
			country: "US",
			lat: 38.364434,
			lon: -116.261483,
			bbox: ZIP_89049_BBOX,
		}),
	])

	const resolver = createWOFResolver(backend)

	const nyTree: AddressTree = {
		raw: "30 Rockefeller Plaza, New York, NY 10112",
		roots: [
			makeNode("house_number", "30"),
			makeNode("street", "Rockefeller Plaza"),
			makeNode("locality", "New York"),
			makeNode("postcode", "10112"),
		],
	}

	const tonopahTree: AddressTree = {
		raw: "Clown Motel, 521 N Main St, Tonopah, NV 89049",
		roots: [
			makeNode("venue", "Clown Motel"),
			makeNode("house_number", "521"),
			makeNode("street", "N Main St"),
			makeNode("locality", "Tonopah"),
			makeNode("postcode", "89049"),
		],
	}

	it("keeps default behavior identical to baseline when extentAdminWinner is unset or false", async () => {
		const nyDefault = await resolver.resolveTree(nyTree, { defaultCountry: { country: "US", source: "caller" } })

		const nyFalse = await resolver.resolveTree(nyTree, {
			defaultCountry: { country: "US", source: "caller" },
			extentAdminWinner: false,
		})

		expect(nyDefault).toEqual(nyFalse)
		expect(adminLadderForNodes(nyDefault.roots)).toBe(ADMIN_LADDER_LOCALITY_FIRST)
		expect(nyDefault.roots.some((n) => readExtentWinner(n) != null)).toBe(false)

		const tonopahDefault = await resolver.resolveTree(tonopahTree, {
			defaultCountry: { country: "US", source: "caller" },
		})

		const tonopahLoc = tonopahDefault.roots.find((n) => n.tag === "locality")!

		// Under baseline, applyPostcodeConsistency overwrites Tonopah's point with 89049's centroid (90 km away).
		expect(tonopahLoc.lat).toBe(38.364434)
		expect(tonopahLoc.lon).toBe(-116.261483)
		expect(tonopahLoc.metadata?.["coordinate_source"]).toBe("postcode_fallback")
		expect(readExtentWinner(tonopahLoc)).toBeNull()
	})

	it("picks 10112 over New York and preserves Tonopah over 89049 when extentAdminWinner is true", async () => {
		const nyOn = await resolver.resolveTree(nyTree, {
			defaultCountry: { country: "US", source: "caller" },
			extentAdminWinner: true,
		})

		const nyPostcode = nyOn.roots.find((n) => n.tag === "postcode")!

		expect(readExtentWinner(nyPostcode)?.chosenTier).toBe("postcode")
		expect(readExtentWinner(nyPostcode)?.overTier).toBe("locality")
		expect(adminLadderForNodes(nyOn.roots)).toBe(ADMIN_LADDER_POSTCODE_FIRST)

		const tonopahOn = await resolver.resolveTree(tonopahTree, {
			defaultCountry: { country: "US", source: "caller" },
			extentAdminWinner: true,
		})

		const tonopahLoc = tonopahOn.roots.find((n) => n.tag === "locality")!

		// Tonopah lies inside 89049's bbox, so its own centroid is preserved and wins by extent.
		expect(tonopahLoc.lat).toBe(38.082202)
		expect(tonopahLoc.lon).toBe(-117.227635)
		expect(tonopahLoc.metadata?.["coordinate_source"]).toBeUndefined()
		expect(tonopahLoc.metadata?.["postcode_city_mismatch"]).toBeUndefined()
		expect(readExtentWinner(tonopahLoc)?.chosenTier).toBe("locality")
		expect(readExtentWinner(tonopahLoc)?.overTier).toBe("postcode")
		expect(adminLadderForNodes(tonopahOn.roots)).toBe(ADMIN_LADDER_LOCALITY_FIRST)
	})
})
