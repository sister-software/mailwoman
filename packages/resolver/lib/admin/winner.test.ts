// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The two shapes of one ordering must agree.
 *
 *   Result assembly walks a TAG ladder. The eval harnesses sort resolved nodes by placetype. Both order
 *   a postcode the same way. The binding assertions below are the ones a constant cannot satisfy.
 */

import { PLACETYPE_FILTER_GROUPS } from "@mailwoman/codex/labels/placetype-map"
import { PLACETYPE_SPECIFICITY } from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import {
	ADMIN_LADDER_LOCALITY_FIRST,
	ADMIN_LADDER_POSTCODE_FIRST,
	adminLadderFor,
	adminLadderForNodes,
	AREA_GRADE_POSTALCODE_SPECIFICITY,
	ladderWithContainedDependentLocality,
	mostSpecificResolved,
	resolvedSpecificity,
	resolvedUnitPostcodeNode,
} from "#admin"

/**
 * A GB unit postcode the resolver answered with the full code.
 */
const GB_UNIT = { value: "N7 0BT", resolverName: "n70bt" }
/**
 * The same span, coarsened by the resolver to the outward district, so it is area-class.
 */
const GB_OUTWARD = { value: "N7 0BT", resolverName: "n7" }
/**
 * A US ZIP is a full code.
 * The resolver result is never unit-grade.
 */
const US_ZIP = { value: "62701", resolverName: "62701" }
/**
 * An NL PC6.
 */
const NL_PC6 = { value: "1012 LG", resolverName: "1012LG" }
/**
 * A German PLZ is an ordinary 5-digit code.
 *
 * Shape checks classify it as unit-grade.
 * Its system warrants priority.
 */
const DE_PLZ = { value: "12623", resolverName: "12623" }

const rank = (placetype: string, hit?: { value: string; resolverName: string; country?: string }): number =>
	resolvedSpecificity({
		placetype,
		...(hit
			? { value: hit.value, resolverName: hit.resolverName, ...(hit.country ? { country: hit.country } : {}) }
			: {}),
	})

const leads = (ladder: ReadonlyArray<string>, a: string, b: string): boolean => ladder.indexOf(a) < ladder.indexOf(b)

describe("adminLadderFor", () => {
	it("leads with the postcode only on a unit-grade exact hit", () => {
		expect(adminLadderFor(GB_UNIT)).toBe(ADMIN_LADDER_POSTCODE_FIRST)
		expect(adminLadderFor(NL_PC6)).toBe(ADMIN_LADDER_POSTCODE_FIRST)
		expect(adminLadderFor(GB_OUTWARD)).toBe(ADMIN_LADDER_LOCALITY_FIRST)
		expect(adminLadderFor(US_ZIP)).toBe(ADMIN_LADDER_LOCALITY_FIRST)
		expect(adminLadderFor(null)).toBe(ADMIN_LADDER_LOCALITY_FIRST)
	})

	it("carries the same rungs on both arms", () => {
		expect([...ADMIN_LADDER_POSTCODE_FIRST].toSorted()).toEqual([...ADMIN_LADDER_LOCALITY_FIRST].toSorted())
	})

	it("orders the admin rungs identically on both arms — only the postcode moves", () => {
		expect(ADMIN_LADDER_POSTCODE_FIRST.filter((rung) => rung !== "postcode")).toEqual(
			ADMIN_LADDER_LOCALITY_FIRST.filter((rung) => rung !== "postcode")
		)
	})

	// The second route to postcode-first.
	// The code is ordinary and the address system isn't.
	it("leads with an area-grade postcode for a country whose codes outrank its localities", () => {
		expect(adminLadderFor({ ...DE_PLZ, country: "DE" })).toBe(ADMIN_LADDER_POSTCODE_FIRST)
		expect(adminLadderFor({ ...DE_PLZ, country: "de" })).toBe(ADMIN_LADDER_POSTCODE_FIRST)
	})

	it("leaves every other country on the locality-first default", () => {
		for (const country of ["FR", "IT", "ES", "US", "GB", "NL", "AU", "CA", ""]) {
			expect(adminLadderFor({ ...DE_PLZ, country })).toBe(ADMIN_LADDER_LOCALITY_FIRST)
		}

		expect(adminLadderFor({ ...DE_PLZ, country: null })).toBe(ADMIN_LADDER_LOCALITY_FIRST)
		expect(adminLadderFor(DE_PLZ)).toBe(ADMIN_LADDER_LOCALITY_FIRST)
	})
})

describe("adminLadderForNodes", () => {
	const pcNode = (
		value: string,
		resolverName: string,
		over: { country?: string; lat?: number; lon?: number } = {}
	): AddressNode => ({
		tag: "postcode",
		value,
		start: 0,
		end: value.length,
		confidence: 1,
		children: [],
		metadata: { resolver_name: resolverName, ...(over.country ? { resolver_country: over.country } : {}) },
		...(over.lat == null ? {} : { lat: over.lat, lon: over.lon }),
	})

	it("finds the postcode node and reads both routes off it", () => {
		expect(adminLadderForNodes([pcNode("N7 0BT", "n70bt", { lat: 51.55, lon: -0.13 })])).toBe(
			ADMIN_LADDER_POSTCODE_FIRST
		)

		expect(adminLadderForNodes([pcNode("12623", "12623", { country: "DE", lat: 52.5, lon: 13.5 })])).toBe(
			ADMIN_LADDER_POSTCODE_FIRST
		)

		expect(adminLadderForNodes([pcNode("62701", "62701", { country: "US", lat: 39.8, lon: -89.6 })])).toBe(
			ADMIN_LADDER_LOCALITY_FIRST
		)
	})

	it("ignores a postcode node with no coordinate — the ladder picks among placed nodes", () => {
		expect(adminLadderForNodes([pcNode("12623", "12623", { country: "DE" })])).toBe(ADMIN_LADDER_LOCALITY_FIRST)
	})

	it("falls back to locality-first when no postcode node is present", () => {
		expect(adminLadderForNodes([])).toBe(ADMIN_LADDER_LOCALITY_FIRST)
	})
})

describe("ladderWithContainedDependentLocality", () => {
	it("moves the dependent locality ahead of the locality and keeps every other rung in place", () => {
		const ladder = ladderWithContainedDependentLocality(ADMIN_LADDER_LOCALITY_FIRST)

		expect(leads(ladder, "dependent_locality", "locality")).toBe(true)
		expect(leads(ladder, "locality", "municipality")).toBe(true)
		expect([...ladder].toSorted()).toEqual([...ADMIN_LADDER_LOCALITY_FIRST].toSorted())
	})

	it("keeps a unit-grade postcode first on the postcode-first ladder", () => {
		const ladder = ladderWithContainedDependentLocality(ADMIN_LADDER_POSTCODE_FIRST)

		expect(ladder[0]).toBe("postcode")
		expect(leads(ladder, "dependent_locality", "locality")).toBe(true)
	})

	it("returns a ladder without both rungs as it is", () => {
		const ladder = ["postcode", "region", "country"]

		expect(ladderWithContainedDependentLocality(ladder)).toBe(ladder)
	})
})

describe("resolvedSpecificity", () => {
	it("ranks a unit-grade postcode above every locality tier", () => {
		expect(rank("postalcode", GB_UNIT)).toBeGreaterThan(rank("locality"))
		expect(rank("postalcode", NL_PC6)).toBeGreaterThan(rank("locality"))
	})

	// The tier is the resolver's own `locality` group rather than the `locality` placetype:
	// a New England civil town resolves as `localadmin`, and ranking a ZIP above it
	// puts the postcode point back on exactly those rows.
	it("ranks an AREA-grade postcode below every member of the locality tier", () => {
		const tier = PLACETYPE_FILTER_GROUPS["locality"] ?? []

		expect(tier.length).toBeGreaterThan(1)

		for (const hit of [US_ZIP, GB_OUTWARD]) {
			for (const placetype of tier) {
				expect(rank("postalcode", hit)).toBeLessThan(rank(placetype))
			}
		}
	})

	it("ranks an AREA-grade postcode above the county tiers and region", () => {
		for (const hit of [US_ZIP, GB_OUTWARD]) {
			for (const placetype of [...(PLACETYPE_FILTER_GROUPS["county"] ?? []), "region", "country"]) {
				expect(rank("postalcode", hit)).toBeGreaterThan(rank(placetype))
			}
		}
	})

	it("leaves every other placetype on the shared scale", () => {
		for (const [placetype, specificity] of Object.entries(PLACETYPE_SPECIFICITY)) {
			if (placetype === "postalcode") continue

			expect(rank(placetype)).toBe(specificity)
		}
	})

	it("sorts an unranked placetype below everything, including planet", () => {
		expect(rank("wormhole")).toBe(Number.NEGATIVE_INFINITY)
		expect(rank("wormhole")).toBeLessThan(rank("planet"))
	})

	it("treats a postcode with no parsed span as area-grade", () => {
		expect(resolvedSpecificity({ placetype: "postalcode" })).toBe(AREA_GRADE_POSTALCODE_SPECIFICITY)
	})
})

describe("the ladder and the scale agree", () => {
	it("orders postcode against locality the same way, on both arms", () => {
		for (const hit of [
			GB_UNIT,
			NL_PC6,
			US_ZIP,
			GB_OUTWARD,
			{ ...DE_PLZ, country: "DE" },
			{ ...DE_PLZ, country: "FR" },
			DE_PLZ,
		]) {
			const ladderLeadsWithPostcode = leads(adminLadderFor(hit), "postcode", "locality")
			const scaleLeadsWithPostcode = rank("postalcode", hit) > rank("locality")

			expect(scaleLeadsWithPostcode).toBe(ladderLeadsWithPostcode)
		}
	})

	it("orders postcode against region the same way, on both arms", () => {
		for (const hit of [GB_UNIT, US_ZIP]) {
			expect(rank("postalcode", hit) > rank("region")).toBe(leads(adminLadderFor(hit), "postcode", "region"))
		}
	})
})

describe("mostSpecificResolved", () => {
	const place = (placetype: string, value = "", resolverName = "") => ({ placetype, value, resolverName })

	const pick = <T extends { placetype: string; value: string; resolverName: string }>(candidates: T[]) =>
		mostSpecificResolved(candidates, (c) => ({
			placetype: c.placetype,
			value: c.value,
			resolverName: c.resolverName,
		}))

	it("returns null on an empty set", () => {
		expect(pick([])).toBeNull()
	})

	it("prefers the locality over an area-grade postcode", () => {
		const locality = place("locality")
		expect(pick([place("postalcode", US_ZIP.value, US_ZIP.resolverName), locality])).toBe(locality)
	})

	it("prefers a unit-grade postcode over the locality", () => {
		const postcode = place("postalcode", GB_UNIT.value, GB_UNIT.resolverName)
		expect(pick([place("locality"), postcode])).toBe(postcode)
	})

	it("keeps the first of a tie, which is document order", () => {
		const first = place("locality")
		expect(pick([first, place("locality")])).toBe(first)
	})

	it("returns the candidate object itself, not a projection", () => {
		const only = { ...place("locality"), id: 42 }
		expect(pick([only])).toBe(only)
	})
})

describe("resolvedUnitPostcodeNode", () => {
	const postcodeNode = (
		value: string,
		resolverName: string,
		country: string,
		coords: { lat?: number; lon?: number } = { lat: 51.5, lon: -0.1 }
	): AddressNode => ({
		tag: "postcode",
		value,
		start: 0,
		end: value.length,
		confidence: 1,
		children: [],
		metadata: { resolver_name: resolverName, resolver_country: country },
		...coords,
	})

	it("returns exact located unit postcodes for GB, SG, and NL", () => {
		const gb = postcodeNode("W12 8PY", "W128PY", "GB")
		const sg = postcodeNode("217988", "217988", "SG", { lat: 1.3067, lon: 103.8518 })
		const nl = postcodeNode("1012 LG", "1012LG", "NL", { lat: 52.37, lon: 4.89 })

		expect(resolvedUnitPostcodeNode([gb])).toBe(gb)
		expect(resolvedUnitPostcodeNode([sg])).toBe(sg)
		expect(resolvedUnitPostcodeNode([nl])).toBe(nl)
	})

	it("returns null for GB outward-only, coarsened, unlocated, or coarse-country postcodes", () => {
		expect(resolvedUnitPostcodeNode([postcodeNode("SW1A", "SW1A", "GB")])).toBeNull()
		expect(resolvedUnitPostcodeNode([postcodeNode("SW1A 1AA", "SW1A", "GB")])).toBeNull()
		expect(resolvedUnitPostcodeNode([postcodeNode("217988", "217988", "SG", {})])).toBeNull()
		expect(resolvedUnitPostcodeNode([postcodeNode("217988", "217988", "CN", { lat: 39.9, lon: 116.4 })])).toBeNull()
		expect(resolvedUnitPostcodeNode([postcodeNode("90210", "90210", "US", { lat: 34.09, lon: -118.41 })])).toBeNull()
		expect(resolvedUnitPostcodeNode([postcodeNode("12623", "12623", "DE", { lat: 52.5, lon: 13.5 })])).toBeNull()
		expect(resolvedUnitPostcodeNode([postcodeNode("75008", "75008", "FR", { lat: 48.87, lon: 2.31 })])).toBeNull()
	})
})
