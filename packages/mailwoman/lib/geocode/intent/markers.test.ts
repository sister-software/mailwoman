// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Springfield's 0.05 margin across 144 bearers is ambiguous while Paris's 1.9 clears the
 *   winning-margin threshold only once the coincident `locality`/`localadmin` twin collapses,
 *   so a broken collapse fires on every capital while the correctness tests still pass.
 */

import type { QueryKind } from "@mailwoman/core/pipeline"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test } from "vitest"

import { DECISIVE_MARGIN_LOG10 } from "#ablation/expectation"
import { coarserAnswerMarker, declaredAmbiguityMarker } from "#geocode/intent/markers"

interface PlaceFixture {
	name: string
	placetype?: string
	lat: number
	lon: number
	/**
	 * `log10(population + 1)`; bigger means more populous, matching the candidate backend's `prominence`.
	 */
	prominence: number
}

function treeOf(winner: PlaceFixture, alternatives: PlaceFixture[]): AddressTree {
	const node: AddressNode = {
		tag: "locality",
		value: winner.name,
		start: 0,
		end: winner.name.length,
		confidence: 0.9,
		children: [],
		lat: winner.lat,
		lon: winner.lon,
		placeID: "wof:1",
		metadata: {
			resolver_name: winner.name,
			resolver_country: "US",
			resolver_prominence: winner.prominence,
		},
		alternatives: alternatives.map((a, i) => ({
			id: i + 2,
			name: a.name,
			placetype: a.placetype ?? "locality",
			country: "US",
			lat: a.lat,
			lon: a.lon,
			prominence: a.prominence,
			score: a.prominence,
		})),
	}

	return { raw: winner.name, roots: [node] }
}

const BARE: QueryKind[] = ["locality_only", "bare_toponym", "vague"]

/**
 * The 144-bearer namesake class: log10 populations 5.10 / 5.05 give a 0.05 margin,
 * an order of magnitude under the threshold.
 */
const SPRINGFIELD = treeOf({ name: "Springfield", lat: 37.2153, lon: -93.2982, prominence: 5.1 }, [
	{ name: "Springfield", lat: 42.1015, lon: -72.5898, prominence: 5.05 },
	{ name: "Springfield", lat: 39.7817, lon: -89.6501, prominence: 5.02 },
])

describe("declaredAmbiguityMarker", () => {
	test("fires on a thin margin, and reports the measurement that tripped it", () => {
		const marker = declaredAmbiguityMarker({ kinds: BARE, tree: SPRINGFIELD, lat: 37.2153, lon: -93.2982 })

		expect(marker).not.toBeNull()
		expect(marker!.code).toBe("declared_ambiguity")
		expect(marker!.kind).toBe("bare_toponym")
		expect(marker!.mechanism).toBe("resolver:dominance_margin")
		expect(marker!.evidence?.["margin"]).toBeCloseTo(0.05, 4)
		expect(marker!.evidence?.["decisiveMarginLog10"]).toBe(DECISIVE_MARGIN_LOG10)
		expect(marker!.evidence?.["distinctPlaces"]).toBe(3)
		expect(marker!.evidence?.["runnerUp"]).toMatchObject({ name: "Springfield" })
	})

	test("stays silent on a decisive margin", () => {
		// Paris FR (2.1M) against Paris TX (25k): a 1.9 log10 margin, well clear of the threshold.
		const tree = treeOf({ name: "Paris", lat: 48.8566, lon: 2.3522, prominence: 6.32 }, [
			{ name: "Paris", lat: 33.6609, lon: -95.5555, prominence: 4.4 },
		])

		expect(declaredAmbiguityMarker({ kinds: BARE, tree, lat: 48.8566, lon: 2.3522 })).toBeNull()
	})

	test("collapses the coincident WOF twin before measuring — the trap that would fire on every capital", () => {
		// Paris the `locality` and Paris the `localadmin` are ~0.3 km apart, so only the 10
		// km collapse keeps a raw 0.01 top-2 margin from marking every capital ambiguous.
		const tree = treeOf({ name: "Paris", lat: 48.8566, lon: 2.3522, prominence: 6.32 }, [
			{ name: "Paris", placetype: "localadmin", lat: 48.8589, lon: 2.347, prominence: 6.31 },
			{ name: "Paris", lat: 33.6609, lon: -95.5555, prominence: 4.4 },
		])

		expect(declaredAmbiguityMarker({ kinds: BARE, tree, lat: 48.8566, lon: 2.3522 })).toBeNull()
	})

	test("declines when the query was not a bare toponym", () => {
		expect(
			declaredAmbiguityMarker({ kinds: ["structured_address"], tree: SPRINGFIELD, lat: 37.2153, lon: -93.2982 })
		).toBeNull()
	})

	test("declines — rather than declaring decisive — when there is nothing to rank", () => {
		const tree = treeOf({ name: "Ouagadougou", lat: 12.3714, lon: -1.5197, prominence: 6.3 }, [])

		expect(declaredAmbiguityMarker({ kinds: BARE, tree, lat: 12.3714, lon: -1.5197 })).toBeNull()
	})

	test("declines when the backend stamped no prominence — unmeasured is not decisive", () => {
		const tree = treeOf({ name: "Springfield", lat: 37.2153, lon: -93.2982, prominence: 5.1 }, [
			{ name: "Springfield", lat: 42.1015, lon: -72.5898, prominence: 5.05 },
		])

		const node = tree.roots[0]!
		node.metadata = { resolver_name: "Springfield" }

		node.alternatives = (node.alternatives as Array<Record<string, unknown>>).map(({ prominence, score, ...rest }) => {
			void prominence
			void score

			return rest
		})

		expect(declaredAmbiguityMarker({ kinds: BARE, tree, lat: 37.2153, lon: -93.2982 })).toBeNull()
	})
})

/**
 * `coarserAnswerMarker` reports answers coarser than the question asked:
 * an interpolated answer locates a house number and no layer here locates a unit,
 * so a floor for either would fire on correct answers.
 */
describe("coarserAnswerMarker", () => {
	const STRUCTURED: QueryKind[] = ["structured_address"]

	test("reports the components an admin answer did not use", () => {
		const marker = coarserAnswerMarker({
			kinds: STRUCTURED,
			components: { house_number: "301", street: "College Ave #101", postcode: "30601", unit: null },
			reachedTier: "admin",
		})

		expect(marker?.code).toBe("declared_coarser_answer")
		expect(marker?.evidence?.["unusedComponents"]).toEqual(["house_number", "street", "postcode"])
		expect(marker?.evidence?.["requiredTier"]).toBe("interpolated")
		expect(marker?.mechanism).toBe("resolver:tier_shortfall")
	})

	test("stays silent when the answer is as fine as the question", () => {
		expect(
			coarserAnswerMarker({
				kinds: STRUCTURED,
				components: { house_number: "301", street: "College Ave", postcode: "30601" },
				reachedTier: "address_point",
			})
		).toBeNull()
	})

	test("an INTERPOLATED answer locates a house number, so it raises nothing", () => {
		expect(
			coarserAnswerMarker({
				kinds: STRUCTURED,
				components: { house_number: "129", street: "E Burr Oak St" },
				reachedTier: "interpolated",
			})
		).toBeNull()
	})

	test("a unit raises nothing on its own, because no layer here locates one", () => {
		expect(coarserAnswerMarker({ kinds: STRUCTURED, components: { unit: "Apt 101" }, reachedTier: "admin" })).toBeNull()
	})

	test("a venue answer satisfies every floor, so an entity query raises nothing", () => {
		// `tierRank` ranks `venue` house-grade: a resolved venue is the place the query asked about.
		expect(
			coarserAnswerMarker({
				kinds: ["landmark"],
				components: { house_number: "301", street: "College Ave" },
				reachedTier: "venue",
			})
		).toBeNull()
	})

	test("a postcode alone is met by a street-grade answer", () => {
		// A postcode centroid is street-grade in most address systems, so a finer floor
		// would report a shortfall on every correct Dutch result.
		expect(
			coarserAnswerMarker({ kinds: STRUCTURED, components: { postcode: "30601" }, reachedTier: "street" })
		).toBeNull()

		expect(
			coarserAnswerMarker({ kinds: STRUCTURED, components: { postcode: "30601" }, reachedTier: "admin" })?.evidence?.[
				"unusedComponents"
			]
		).toEqual(["postcode"])
	})

	test("a postcode answer uses the postcode and still reports the street it did not locate", () => {
		expect(
			coarserAnswerMarker({ kinds: STRUCTURED, components: { postcode: "SY23 3DT" }, reachedTier: "postcode" })
		).toBeNull()

		const marker = coarserAnswerMarker({
			kinds: STRUCTURED,
			components: { street: "Nant llan industrial estate", postcode: "SY23 3DT" },
			reachedTier: "postcode",
		})

		expect(marker?.evidence?.["unusedComponents"]).toEqual(["street"])
		expect(marker?.evidence?.["requiredTier"]).toBe("street")
	})
})
