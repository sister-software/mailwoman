// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { buildVenueStreetHypothesis, shouldAdoptVenueStreetHypothesis } from "#geocode/hypothesis-arbitration"

const node = (
	tag: AddressNode["tag"],
	value: string,
	start: number,
	extra: Partial<AddressNode> = {}
): AddressNode => ({
	tag,
	value,
	start,
	end: start + value.length,
	confidence: 0.85,
	children: [],
	...extra,
})

describe("buildVenueStreetHypothesis", () => {
	it("splits a numbered venue ending in a street type into house_number + street when the primary pass fell to admin", () => {
		const raw = "30 Rockefeller Plaza, New York, NY 10112"

		const tree: AddressTree = {
			raw,
			roots: [
				node("venue", "30 Rockefeller Plaza", 0),
				node("locality", "New York", 22),
				node("region", "NY", 32),
				node("postcode", "10112", 35),
			],
		}

		const hyp = buildVenueStreetHypothesis(tree, { resolution_tier: "admin", lat: 40.71 })

		expect(hyp?.kind).toBe("venue_to_street")

		expect(hyp?.tree.roots.map((r) => `${r.tag}:${r.value}`)).toEqual([
			"house_number:30",
			"street:Rockefeller Plaza",
			"locality:New York",
			"region:NY",
			"postcode:10112",
		])
	})

	it("splits a spelled-cardinal venue ending in a street type into house_number + street", () => {
		const raw = "One World Trade Center, New York, NY 10007"

		const tree: AddressTree = {
			raw,
			roots: [
				node("venue", "One World Trade Center", 0),
				node("locality", "New York", 24),
				node("region", "NY", 34),
				node("postcode", "10007", 37),
			],
		}

		const hyp = buildVenueStreetHypothesis(tree, { resolution_tier: "admin", lat: 40.71 })

		expect(hyp?.kind).toBe("venue_to_street")

		expect(hyp?.tree.roots.slice(0, 2).map((r) => `${r.tag}:${r.value}`)).toEqual([
			"house_number:1",
			"street:World Trade Center",
		])
	})

	it("retags venue to street when a separate house_number already sits beside it", () => {
		const raw = "30 Rockefeller Plaza, New York, NY 10112"

		const tree: AddressTree = {
			raw,
			roots: [
				node("house_number", "30", 0),
				node("venue", "Rockefeller Plaza", 3),
				node("locality", "New York", 22),
				node("region", "NY", 32),
				node("postcode", "10112", 35),
			],
		}

		const hyp = buildVenueStreetHypothesis(tree, { resolution_tier: "admin", lat: 40.71 })

		expect(hyp?.kind).toBe("venue_to_street")

		expect(hyp?.tree.roots.slice(0, 2).map((r) => `${r.tag}:${r.value}`)).toEqual([
			"house_number:30",
			"street:Rockefeller Plaza",
		])
	})

	it("does not split an ordinal-led venue or an already-verified venue hit", () => {
		const ordinalRaw = "5th Avenue Bakery, New York, NY"

		const ordinalTree: AddressTree = {
			raw: ordinalRaw,
			roots: [node("venue", "5th Avenue Bakery", 0), node("locality", "New York", 19), node("region", "NY", 29)],
		}

		expect(buildVenueStreetHypothesis(ordinalTree, { resolution_tier: "admin", lat: 40.71 })).toBeNull()

		const verifiedRaw = "30 Rockefeller Plaza, New York, NY 10112"

		const verifiedTree: AddressTree = {
			raw: verifiedRaw,
			roots: [node("venue", "30 Rockefeller Plaza", 0), node("locality", "New York", 22)],
		}

		expect(buildVenueStreetHypothesis(verifiedTree, { resolution_tier: "venue", lat: 40.7588 })).toBeNull()
		expect(buildVenueStreetHypothesis(verifiedTree, { resolution_tier: "address_point", lat: 40.7588 })).toBeNull()
	})

	it("merges an unresolved street span into a venue hypothesis for a venue-named street phrase", () => {
		const raw = "Number One Church Street"

		const tree: AddressTree = {
			raw,
			roots: [node("street", "Number One Church", 0), node("street_suffix", "Street", 18)],
		}

		const hyp = buildVenueStreetHypothesis(tree, { resolution_tier: "admin", lat: null })

		expect(hyp?.kind).toBe("street_to_venue")
		expect(hyp?.tree.roots.map((r) => `${r.tag}:${r.value}`)).toEqual(["venue:Number One Church Street"])
	})

	it("builds a street_to_venue hypothesis when runner-up interpretations offer venue", () => {
		const raw = "2 Veneti, London"

		const tree: AddressTree = {
			raw,
			roots: [
				node("house_number", "2", 0),
				node("street", "Veneti", 2, { interpretations: [{ tag: "venue" }] }),
				node("locality", "London", 10),
			],
		}

		const hyp = buildVenueStreetHypothesis(tree, { resolution_tier: "admin", lat: 51.5 })

		expect(hyp?.kind).toBe("street_to_venue")
		expect(hyp?.tree.roots.map((r) => `${r.tag}:${r.value}`)).toEqual(["venue:2 Veneti", "locality:London"])
	})

	it("stays quiet when the primary pass already resolved at street or address_point tier", () => {
		const raw = "100 Main Street, Boston, MA"

		const tree: AddressTree = {
			raw,
			roots: [
				node("house_number", "100", 0),
				node("street", "Main", 4),
				node("street_suffix", "Street", 9),
				node("locality", "Boston", 17),
			],
		}

		expect(buildVenueStreetHypothesis(tree, { resolution_tier: "address_point", lat: 42.36 })).toBeNull()
		expect(buildVenueStreetHypothesis(tree, { resolution_tier: "street", lat: 42.36 })).toBeNull()
	})

	it("does not turn unnumbered bare streets or postcode-scoped unnumbered streets into venues", () => {
		const bareStreet: AddressTree = {
			raw: "Abbey Road",
			roots: [node("street", "Abbey", 0), node("street_suffix", "Road", 6)],
		}

		expect(buildVenueStreetHypothesis(bareStreet, { resolution_tier: "admin", lat: null })).toBeNull()

		const postcodeStreet: AddressTree = {
			raw: "Clarach Bay Holiday Village Near, Aberystwyth SY23 3DT",
			roots: [
				node("street", "Clarach Bay Holiday Village", 0),
				node("locality", "Aberystwyth", 34),
				node("postcode", "SY23 3DT", 46),
			],
		}

		expect(buildVenueStreetHypothesis(postcodeStreet, { resolution_tier: "postcode", lat: 52.43 })).toBeNull()
	})

	it("merges a bare two-node house_number + locality parse into a venue hypothesis", () => {
		const tree: AddressTree = {
			raw: "2 Veneti",
			roots: [node("house_number", "2", 0), node("locality", "Veneti", 2)],
		}

		const hyp = buildVenueStreetHypothesis(tree, { resolution_tier: "admin", lat: 55.96 })

		expect(hyp?.kind).toBe("street_to_venue")
		expect(hyp?.tree.roots.map((r) => `${r.tag}:${r.value}`)).toEqual(["venue:2 Veneti"])
	})

	it("splits a comma-joined street span into locality and street when locality is absent", () => {
		const tree: AddressTree = {
			raw: "Olomouc, Libušina 96/11",
			roots: [node("street", "Olomouc, Libušina", 0), node("house_number", "96/11", 18)],
		}

		const hyp = buildVenueStreetHypothesis(tree, { resolution_tier: "admin", lat: null })

		expect(hyp?.kind).toBe("comma_street_split")

		expect(hyp?.tree.roots.map((r) => `${r.tag}:${r.value}`)).toEqual([
			"locality:Olomouc",
			"street:Libušina",
			"house_number:96/11",
		])
	})

	it("strips a duplicated locality prefix from a comma-joined street span", () => {
		const tree: AddressTree = {
			raw: "Kostelec, Popov 4",
			roots: [node("locality", "Kostelec", 0), node("street", "Kostelec, Popov", 0), node("house_number", "4", 16)],
		}

		const hyp = buildVenueStreetHypothesis(tree, { resolution_tier: "admin", lat: 49.36 })

		expect(hyp?.kind).toBe("comma_street_split")

		expect(hyp?.tree.roots.map((r) => `${r.tag}:${r.value}`)).toEqual([
			"locality:Kostelec",
			"street:Popov",
			"house_number:4",
		])
	})

	it("ignores multi-comma unparsed street blobs", () => {
		const raw = "Carroll Township Municipal Building, 130Baird Street, Monongahela, PA 15063"
		const tree: AddressTree = { raw, roots: [node("street", raw, 0)] }

		expect(buildVenueStreetHypothesis(tree, { resolution_tier: "admin", lat: 40.2 })).toBeNull()
	})
})

describe("shouldAdoptVenueStreetHypothesis", () => {
	it("adopts venue_to_street only on a located address_point rooftop hit", () => {
		expect(shouldAdoptVenueStreetHypothesis("venue_to_street", { resolution_tier: "address_point", lat: 40.75 })).toBe(
			true
		)

		expect(shouldAdoptVenueStreetHypothesis("venue_to_street", { resolution_tier: "street", lat: 40.75 })).toBe(false)
		expect(shouldAdoptVenueStreetHypothesis("venue_to_street", { resolution_tier: "admin", lat: 40.75 })).toBe(false)

		expect(shouldAdoptVenueStreetHypothesis("venue_to_street", { resolution_tier: "address_point", lat: null })).toBe(
			false
		)
	})

	it("adopts street_to_venue only on a located venue hit", () => {
		expect(shouldAdoptVenueStreetHypothesis("street_to_venue", { resolution_tier: "venue", lat: 51.52 })).toBe(true)
		expect(shouldAdoptVenueStreetHypothesis("street_to_venue", { resolution_tier: "admin", lat: 51.52 })).toBe(false)
		expect(shouldAdoptVenueStreetHypothesis("street_to_venue", { resolution_tier: "venue", lat: null })).toBe(false)
	})

	it("adopts comma_street_split on any located result when the primary pass was empty, or on a street tier", () => {
		expect(
			shouldAdoptVenueStreetHypothesis(
				"comma_street_split",
				{ resolution_tier: "admin", lat: 49.6 },
				{ resolution_tier: "admin", lat: null }
			)
		).toBe(true)

		expect(
			shouldAdoptVenueStreetHypothesis(
				"comma_street_split",
				{ resolution_tier: "address_point", lat: 49.6 },
				{ resolution_tier: "admin", lat: 49.3 }
			)
		).toBe(true)

		expect(
			shouldAdoptVenueStreetHypothesis(
				"comma_street_split",
				{ resolution_tier: "admin", lat: 49.6 },
				{ resolution_tier: "admin", lat: 49.3 }
			)
		).toBe(false)
	})
})
