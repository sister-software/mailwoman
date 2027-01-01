// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The check must distinguish a measured two-source trade from an accidental third source:
 *   refusing all A blanket ban on multi-source countries would refuse the trade.
 *   A blanket allowance would miss the accident.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { describe, expect, it } from "vitest"

import { planCountryMove, servingSources } from "#tools/pipeline/country/plan"
import {
	ACCEPTED_TWO_SOURCE_COUNTRIES,
	AdminSource,
	countrySourceMap,
	sourceConflicts,
	sourceSentence,
} from "#tools/pipeline/country/sources"
import {
	DEFAULT_GEONAMES_COUNTRIES,
	DEFAULT_OVERTURE_COUNTRIES,
	DEFAULT_WOF_PRIORITY_COUNTRIES,
} from "#tools/pipeline/recipe/defaults"

const LIVE = {
	wofCountries: DEFAULT_WOF_PRIORITY_COUNTRIES as readonly string[],
	overtureCountries: DEFAULT_OVERTURE_COUNTRIES as readonly string[],
	geonamesCountries: DEFAULT_GEONAMES_COUNTRIES as readonly string[],
}

describe("the shipped recipe", () => {
	it("has no UNRECORDED multi-source country", () => {
		// `verifyAdmin` tests floors, so a country cloned as a WOF repo or moved between lists
		// without being removed ships with every check number moving in the passing direction.
		const conflicts = sourceConflicts(countrySourceMap(LIVE))

		expect(conflicts.map((c) => `${c.country}: ${c.sources.join("+")}`)).toEqual([])
	})

	it("still matches the measured baseline exactly", () => {
		// The baseline is 14 two-source countries, all Overture + GeoNames.
		// If this drifts the baseline is stale rather than the code wrong.
		const multi = countrySourceMap(LIVE).filter((e) => e.sources.length > 1)

		expect(multi.map((e) => e.country).toSorted()).toEqual([...ACCEPTED_TWO_SOURCE_COUNTRIES].toSorted())
		expect(multi.every((e) => e.sources.join("+") === "geonames+overture")).toBe(true)
	})

	it("keeps the WOF leg single-source, which is the case the comments warned about", () => {
		const wofServed = countrySourceMap(LIVE).filter((e) => e.sources.includes(AdminSource.WOF))

		expect(wofServed).not.toHaveLength(0)
		expect(wofServed.every((e) => e.sources.length === 1)).toBe(true)
	})
})

describe("sourceConflicts", () => {
	it("refuses a country that gains a THIRD list entry it did not have", () => {
		const conflicts = sourceConflicts(
			countrySourceMap({ wofCountries: [], overtureCountries: ["ZZ"], geonamesCountries: ["ZZ"] })
		)

		expect(conflicts).toHaveLength(1)
		expect(conflicts[0]!.reason).toContain("baseline does not record")
	})

	it("accepts a baseline country, because that trade was measured", () => {
		// CZ duplicates Overture deliberately.
		// FI in the same set gains names Overture lacks, so dropping its GeoNames places is a coverage decision.
		expect(
			sourceConflicts(countrySourceMap({ wofCountries: [], overtureCountries: ["CZ"], geonamesCountries: ["CZ"] }))
		).toEqual([])
	})

	it("refuses a WOF clone that keeps its old list entry, EVEN for a baseline country", () => {
		// Every accepted entry is Overture + GeoNames, so WOF appearing means a clone landed
		// and the list was never edited.
		const conflicts = sourceConflicts(
			countrySourceMap({ wofCountries: ["CZ"], overtureCountries: ["CZ"], geonamesCountries: [] })
		)

		expect(conflicts).toHaveLength(1)
		expect(conflicts[0]!.reason).toContain("verifyAdmin tests FLOORS")
	})

	it("passes a country that MOVED cleanly — added to one list, removed from the other", () => {
		expect(
			sourceConflicts(countrySourceMap({ wofCountries: ["TR"], overtureCountries: [], geonamesCountries: [] }))
		).toEqual([])
	})

	it("normalizes case, so a lowercase list entry cannot hide a conflict", () => {
		const conflicts = sourceConflicts(
			countrySourceMap({ wofCountries: ["tr"], overtureCountries: ["TR"], geonamesCountries: [] })
		)

		expect(conflicts).toHaveLength(1)
		expect(conflicts[0]!.country).toBe("TR")
	})
})

describe("sourceSentence", () => {
	it("names the unrecorded count, not just the multi-source count", () => {
		const sources = countrySourceMap({ wofCountries: [], overtureCountries: ["ZZ"], geonamesCountries: ["ZZ"] })

		expect(sourceSentence(sources, sourceConflicts(sources))).toContain("1 UNRECORDED")
	})

	it("says 'none unrecorded' rather than going quiet when the recipe is clean", () => {
		const sources = countrySourceMap(LIVE)

		expect(sourceSentence(sources, sourceConflicts(sources))).toContain("none unrecorded")
	})
})

describe("the id-band literals in country-plan.ts", () => {
	it("agree with the source steps that mint them", async () => {
		// `censusForCountry` spells the boundaries as SQL literals because a query cannot
		// import a constant, so a source step that moves its base must move this test.
		const { GEONAMES_ID_BASE, OVERTURE_ID_BASE } = await import("@mailwoman/core/resolver/synthetic-id-ranges")

		const source = await readLocalTextFile(
			resolvePackagePath("@mailwoman/gazetteer", "tools", "pipeline", "country", "plan.ts")
		)

		expect(source).toContain(
			`const OVERTURE_BAND_START = ${OVERTURE_ID_BASE.toLocaleString("en-US").replaceAll(",", "_")}`
		)

		expect(source).toContain(
			`const GEONAMES_BAND_START = ${GEONAMES_ID_BASE.toLocaleString("en-US").replaceAll(",", "_")}`
		)
	})
})

describe("planCountryMove", () => {
	const census = (over: number, geo: number, wof = 0) => ({ country: "TR", wof, overture: over, geonames: geo })

	it("writes BOTH halves of a move — add to the target, remove from the source", () => {
		// The plan removes the country from whichever list serves it today, the half
		// no check enforced, because the build ships either way.
		const plan = planCountryMove({
			country: "tr",
			target: AdminSource.WOF,
			census: census(46_986, 0),
			repos: [{ name: "whosonfirst-data-admin-tr", packedKB: 83_400, exists: true }],
		})

		expect(plan.edits.map((e) => `${e.action} ${e.list}`)).toEqual([
			"add DEFAULT_WOF_PRIORITY_COUNTRIES",
			"remove DEFAULT_OVERTURE_COUNTRIES",
		])

		expect(plan.blockers).toEqual([])
	})

	it("removes from EVERY current source, not just the largest", () => {
		const plan = planCountryMove({
			country: "PL",
			target: AdminSource.WOF,
			census: { country: "PL", wof: 0, overture: 106_849, geonames: 47_882 },
			repos: [{ name: "whosonfirst-data-admin-pl", exists: true }],
		})

		expect(plan.edits.filter((e) => e.action === "remove").map((e) => e.list)).toEqual([
			"DEFAULT_OVERTURE_COUNTRIES",
			"DEFAULT_GEONAMES_COUNTRIES",
		])
	})

	it("multiplies the packed size out to the checkout cost", () => {
		// GitHub reports packed size.
		// It understates the checkout cost a sync writes.
		const plan = planCountryMove({
			country: "TR",
			target: AdminSource.WOF,
			census: census(46_986, 0),
			repos: [{ name: "whosonfirst-data-admin-tr", packedKB: 83_400, exists: true }],
		})

		expect(plan.repos[0]!.checkoutKB).toBe(83_400 * 7)
	})

	it("blocks when no WOF repository exists — the country has no WOF path", () => {
		const plan = planCountryMove({
			country: "ZZ",
			target: AdminSource.WOF,
			census: census(10, 0),
			repos: [{ name: "whosonfirst-data-admin-zz", exists: false }],
		})

		expect(plan.blockers[0]).toContain("No WOF repository exists")
	})

	it("blocks a country with no rows at all, because that is a coverage change not a source change", () => {
		const plan = planCountryMove({
			country: "ZZ",
			target: AdminSource.WOF,
			census: census(0, 0),
			repos: [{ name: "whosonfirst-data-admin-zz", exists: true }],
		})

		expect(plan.blockers[0]).toContain("nothing to move FROM")
		expect(plan.blockers[0]).toContain("verify-baseline")
	})

	it("orders the current sources by size, so the move names what it is moving away from", () => {
		expect(servingSources({ country: "FI", wof: 0, overture: 11_709, geonames: 29_235 })).toEqual([
			AdminSource.GeoNames,
			AdminSource.Overture,
		])
	})
})

describe("planCountryMove — a move that is already done", () => {
	it("plans nothing for a country the target already serves", () => {
		// US is already WOF-served, so an add edit would have a reader touch a list
		// the country is on and describe work that's done.
		const plan = planCountryMove({
			country: "US",
			target: AdminSource.WOF,
			census: { country: "US", wof: 259_485, overture: 0, geonames: 0 },
			repos: [{ name: "whosonfirst-data-admin-us", exists: true }],
		})

		expect(plan.edits).toEqual([])
		expect(plan.blockers).toEqual([])
	})
})
