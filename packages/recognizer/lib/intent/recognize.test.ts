// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	extractVenueQualifiers,
	FeasibilityDomain,
	hasPostalAddressGrammar,
	IntentAbstentionReason,
	type IntentActivityLookup,
	type IntentCategoryLookup,
	QualifierDimension,
	QueryIntentKind,
	type QueryIntentRecognition,
	recognizeFeasibilityQuery,
	recognizeQueryIntent,
	recognizeRouteExitQuery,
	recognizeSpatialConjunction,
	SpatialAnchorKind,
	SpatialRelationKind,
} from "#intent"
import { ExitKind } from "#route/exit/match"
import type { TextSpan } from "#types"

import routeExitCases from "../../data/fixtures/route-exit-cases.fixture.json" with { type: "json" }

function assertSpanExact(input: string, span: TextSpan | null | undefined): void {
	if (!span) return

	expect(input.slice(span.start, span.end)).toBe(span.body)
}

function assertAllSpansExact(input: string, intent: QueryIntentRecognition): void {
	assertSpanExact(input, intent.span)

	if (intent.conjunction) {
		assertSpanExact(input, intent.conjunction.subject)
		assertSpanExact(input, intent.conjunction.relationSpan)
		assertSpanExact(input, intent.conjunction.anchor.span)
	}

	switch (intent.kind) {
		case QueryIntentKind.VenueSearch:
			assertSpanExact(input, intent.subject.raw)
			assertSpanExact(input, intent.subject.head)

			for (const qualifier of intent.subject.qualifiers) {
				assertSpanExact(input, qualifier.span)
			}

			break
		case QueryIntentKind.Activity:
			assertSpanExact(input, intent.leadIn)
			assertSpanExact(input, intent.activityPhrase)
			break
		case QueryIntentKind.Feasibility:
			assertSpanExact(input, intent.targetAsset)

			for (const criterion of intent.criteria) {
				assertSpanExact(input, criterion.span)
			}

			break
		case QueryIntentKind.RouteExit:
			expect(input.slice(intent.exit.start, intent.exit.end)).toBe(intent.exit.text)
			assertSpanExact(input, intent.subject)
			break
	}
}

describe("recognizeQueryIntent — spatial conjunctions", () => {
	it("recognizes deictic 'coffee shop near me' with focusPointRequired", () => {
		const input = "coffee shop near me"
		const result = recognizeQueryIntent(input)

		expect(result.abstention).toBeNull()
		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind !== QueryIntentKind.VenueSearch) return

		expect(result.intent.outcomeKind).toBe("venue")
		expect(result.intent.subject.head.body).toBe("coffee shop")
		expect(result.intent.subject.qualifiers).toEqual([])
		expect(result.intent.conjunction?.relation).toBe(SpatialRelationKind.Near)
		expect(result.intent.conjunction?.relationSpan.body).toBe("near")

		expect(result.intent.conjunction?.anchor).toEqual({
			kind: SpatialAnchorKind.Deictic,
			span: { start: 17, end: 19, body: "me" },
			focusPointRequired: true,
		})

		assertAllSpansExact(input, result.intent)
	})

	it("recognizes adverbial deictic tail 'pharmacy nearby' and 'sushi in my area'", () => {
		const nearby = recognizeQueryIntent("pharmacy nearby")
		expect(nearby.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (nearby.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(nearby.intent.subject.head.body).toBe("pharmacy")
			expect(nearby.intent.conjunction?.relation).toBe(SpatialRelationKind.Near)

			expect(nearby.intent.conjunction?.anchor).toEqual({
				kind: SpatialAnchorKind.Deictic,
				span: null,
				focusPointRequired: true,
			})

			assertAllSpansExact("pharmacy nearby", nearby.intent)
		}

		const area = recognizeQueryIntent("sushi in my area")
		expect(area.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (area.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(area.intent.subject.head.body).toBe("sushi")
			expect(area.intent.conjunction?.relation).toBe(SpatialRelationKind.In)
			expect(area.intent.conjunction?.anchor.kind).toBe(SpatialAnchorKind.Deictic)
			expect(area.intent.conjunction?.anchor.focusPointRequired).toBe(true)
			assertAllSpansExact("sushi in my area", area.intent)
		}
	})

	it("recognizes place-anchored 'sushi in london'", () => {
		const input = "sushi in london"
		const result = recognizeQueryIntent(input)

		expect(result.abstention).toBeNull()
		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind !== QueryIntentKind.VenueSearch) return

		expect(result.intent.outcomeKind).toBe("venue")
		expect(result.intent.subjectResolution).toBe("structural")
		expect(result.intent.subject.head.body).toBe("sushi")
		expect(result.intent.conjunction?.relation).toBe(SpatialRelationKind.In)

		expect(result.intent.conjunction?.anchor).toEqual({
			kind: SpatialAnchorKind.Place,
			span: { start: 9, end: 15, body: "london" },
			focusPointRequired: false,
		})

		assertAllSpansExact(input, result.intent)
	})

	it("recognizes address-anchored 'pharmacy near 123 Main St' and 'coffee shop near 123 Main St, Austin, TX'", () => {
		const input = "pharmacy near 123 Main St"
		const result = recognizeQueryIntent(input)

		expect(result.abstention).toBeNull()
		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind !== QueryIntentKind.VenueSearch) return

		expect(result.intent.subject.head.body).toBe("pharmacy")
		expect(result.intent.conjunction?.relation).toBe(SpatialRelationKind.Near)

		expect(result.intent.conjunction?.anchor).toEqual({
			kind: SpatialAnchorKind.Address,
			span: { start: 14, end: 25, body: "123 Main St" },
			focusPointRequired: false,
		})

		assertAllSpansExact(input, result.intent)

		const fullAnchor = "coffee shop near 123 Main St, Austin, TX"
		const fullResult = recognizeQueryIntent(fullAnchor)
		expect(fullResult.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (fullResult.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(fullResult.intent.subject.head.body).toBe("coffee shop")

			expect(fullResult.intent.conjunction?.anchor).toEqual({
				kind: SpatialAnchorKind.Address,
				span: { start: 17, end: 40, body: "123 Main St, Austin, TX" },
				focusPointRequired: false,
			})

			assertAllSpansExact(fullAnchor, fullResult.intent)
		}
	})

	it("requires lexical confirmation for weaker 'at' conjunctions so venue names like 'Inn at the Park' stay safe", () => {
		expect(recognizeQueryIntent("Inn at the Park")).toEqual({
			intent: null,
			abstention: IntentAbstentionReason.NoIntentSignal,
		})

		const categoryLookup: IntentCategoryLookup = (phrase) =>
			phrase.toLowerCase() === "café"
				? [{ categoryID: "cafe", matchedPhrase: "café", kind: "category", confidence: 1 }]
				: []

		const french = recognizeQueryIntent("café à Paris", { categoryLookup })
		expect(french.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (french.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(french.intent.subjectResolution).toBe("lexical")
			expect(french.intent.conjunction?.relation).toBe(SpatialRelationKind.At)
			expect(french.intent.conjunction?.anchor.span?.body).toBe("Paris")
			assertAllSpansExact("café à Paris", french.intent)
		}
	})

	it("preserves lexicalized compounds such as 'walk in clinic near Denver CO'", () => {
		const input = "walk in clinic near Denver CO"
		const result = recognizeQueryIntent(input)

		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind !== QueryIntentKind.VenueSearch) return

		expect(result.intent.subject.head.body).toBe("walk in clinic")
		expect(result.intent.conjunction?.relation).toBe(SpatialRelationKind.Near)
		expect(result.intent.conjunction?.anchor.span?.body).toBe("Denver CO")
		assertAllSpansExact(input, result.intent)
	})

	it("keeps exact UTF-16 spans with leading whitespace and non-ASCII anchors", () => {
		const input = "  café près de moi  "
		const conjunction = recognizeSpatialConjunction(input)

		expect(conjunction).not.toBeNull()
		expect(conjunction?.subject.body).toBe("café")
		expect(conjunction?.relation).toBe(SpatialRelationKind.Near)
		expect(conjunction?.anchor.kind).toBe(SpatialAnchorKind.Deictic)
		assertSpanExact(input, conjunction?.subject)
		assertSpanExact(input, conjunction?.relationSpan)
		assertSpanExact(input, conjunction?.anchor.span)

		const cjk = "  sushi in 東京  "
		const cjkResult = recognizeQueryIntent(cjk)
		expect(cjkResult.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (cjkResult.intent) {
			assertAllSpansExact(cjk, cjkResult.intent)
			expect(cjkResult.intent.conjunction?.anchor.span?.body).toBe("東京")
		}
	})
})

describe("recognizeQueryIntent — venue qualifiers", () => {
	it("extracts tier qualifier from 'luxury hotel'", () => {
		const input = "luxury hotel"
		const result = recognizeQueryIntent(input)

		expect(result.abstention).toBeNull()
		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind !== QueryIntentKind.VenueSearch) return

		expect(result.intent.outcomeKind).toBe("venue")
		expect(result.intent.subjectResolution).toBe("qualified")
		expect(result.intent.subject.head.body).toBe("hotel")

		expect(result.intent.subject.qualifiers).toEqual([
			{
				dimension: QualifierDimension.Tier,
				canonical: "luxury",
				span: { start: 0, end: 6, body: "luxury" },
			},
		])

		expect(result.intent.conjunction).toBeNull()
		assertAllSpansExact(input, result.intent)
	})

	it("extracts price qualifier from 'cheap sushi'", () => {
		const input = "cheap sushi"
		const result = recognizeQueryIntent(input)

		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind !== QueryIntentKind.VenueSearch) return

		expect(result.intent.subject.head.body).toBe("sushi")

		expect(result.intent.subject.qualifiers).toEqual([
			{
				dimension: QualifierDimension.Price,
				canonical: "cheap",
				span: { start: 0, end: 5, body: "cheap" },
			},
		])

		assertAllSpansExact(input, result.intent)
	})

	it("extracts hours qualifier from '24 hour pharmacy' without triggering house-number guard", () => {
		for (const input of ["24 hour pharmacy", "24-hour pharmacy", "24/7 pharmacy", "24hr pharmacy"]) {
			const result = recognizeQueryIntent(input)

			expect(result.abstention, input).toBeNull()
			expect(result.intent?.kind, input).toBe(QueryIntentKind.VenueSearch)

			if (result.intent?.kind !== QueryIntentKind.VenueSearch) continue

			expect(result.intent.subject.head.body, input).toBe("pharmacy")
			expect(result.intent.subject.qualifiers[0]?.dimension, input).toBe(QualifierDimension.Hours)
			expect(result.intent.subject.qualifiers[0]?.canonical, input).toBe("24_hour")
			assertAllSpansExact(input, result.intent)
		}
	})

	it("stacks multiple leading and trailing qualifiers alongside spatial conjunctions", () => {
		const input = "5-star luxury hotel with pool in London"
		const result = recognizeQueryIntent(input)

		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind !== QueryIntentKind.VenueSearch) return

		expect(result.intent.subject.head.body).toBe("hotel")

		expect(result.intent.subject.qualifiers.map((q) => [q.dimension, q.canonical])).toEqual([
			[QualifierDimension.Tier, "5_star"],
			[QualifierDimension.Tier, "luxury"],
			[QualifierDimension.Amenity, "pool"],
		])

		expect(result.intent.conjunction?.relation).toBe(SpatialRelationKind.In)
		expect(result.intent.conjunction?.anchor.span?.body).toBe("London")
		assertAllSpansExact(input, result.intent)
	})

	it("composes venue qualifiers with injected categoryLookup on the stripped head", () => {
		const categoryLookup: IntentCategoryLookup = (phrase) => {
			if (phrase.toLowerCase() === "hotel") {
				return [{ categoryID: "hotel", matchedPhrase: "hotel", kind: "category", confidence: 1 }]
			}

			return []
		}

		const result = recognizeQueryIntent("luxury hotel near 123 Main St", { categoryLookup })

		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind !== QueryIntentKind.VenueSearch) return

		expect(result.intent.subjectResolution).toBe("lexical")

		expect(result.intent.categories).toEqual([
			{ categoryID: "hotel", matchedPhrase: "hotel", kind: "category", confidence: 1 },
		])

		expect(result.intent.subject.head.body).toBe("hotel")
		expect(result.intent.subject.qualifiers[0]?.canonical).toBe("luxury")
		expect(result.intent.conjunction?.anchor.kind).toBe(SpatialAnchorKind.Address)
	})

	it("does not emit a qualifier when no category head remains", () => {
		const qualified = extractVenueQualifiers("luxury")

		expect(qualified?.qualifiers).toEqual([])
		expect(qualified?.head.body).toBe("luxury")

		const result = recognizeQueryIntent("luxury")

		expect(result.intent).toBeNull()
		expect(result.abstention).toBe(IntentAbstentionReason.NoIntentSignal)
	})
})

describe("recognizeQueryIntent — activity vs outcome intent separation", () => {
	const activityLookup: IntentActivityLookup = (phrase) => {
		const folded = phrase.toLowerCase()

		if (
			folded === "prescription" ||
			folded.endsWith("pick up a prescription") ||
			folded.endsWith("fill a prescription") ||
			folded.endsWith("prescription refilled")
		) {
			return [
				{
					activityID: "obtain_medication",
					matchedPhrase: folded,
					categoryIDs: ["drugstore", "pharmacy"],
					confidence: 1,
				},
			]
		}

		return []
	}

	it("classifies grammatical activity queries as activity intent with outcomeKind null", () => {
		const cases = [
			{
				input: "where can i pick up a prescription near Denver CO",
				leadIn: "where can i",
				phrase: "pick up a prescription",
				anchor: "Denver CO",
			},
			{
				input: "somewhere to fill a prescription near Toulouse",
				leadIn: "somewhere to",
				phrase: "fill a prescription",
				anchor: "Toulouse",
			},
			{
				input: "i need my prescription refilled near Tijuana",
				leadIn: "i need my",
				phrase: "prescription refilled",
				anchor: "Tijuana",
			},
			{
				input: "a place to get coffee near me",
				leadIn: "a place to",
				phrase: "get coffee",
				anchor: "me",
			},
			{
				input: "where to charge my car in Austin",
				leadIn: "where to",
				phrase: "charge my car",
				anchor: "Austin",
			},
		]

		for (const testCase of cases) {
			const result = recognizeQueryIntent(testCase.input, { activityLookup })

			expect(result.abstention, testCase.input).toBeNull()
			expect(result.intent?.kind, testCase.input).toBe(QueryIntentKind.Activity)

			if (result.intent?.kind !== QueryIntentKind.Activity) continue

			expect(result.intent.outcomeKind, testCase.input).toBeNull()
			expect(result.intent.leadIn?.body, testCase.input).toBe(testCase.leadIn)
			expect(result.intent.activityPhrase.body, testCase.input).toBe(testCase.phrase)
			expect(result.intent.conjunction?.anchor.span?.body, testCase.input).toBe(testCase.anchor)
			assertAllSpansExact(testCase.input, result.intent)
		}
	})

	it("separates bare activity noun 'prescription near Denver CO' from venue search 'pharmacy near Denver CO'", () => {
		const categoryLookup: IntentCategoryLookup = (phrase) =>
			phrase.toLowerCase() === "pharmacy"
				? [{ categoryID: "pharmacy", matchedPhrase: "pharmacy", kind: "category", confidence: 1 }]
				: []

		const activityResult = recognizeQueryIntent("prescription near Denver CO", {
			categoryLookup,
			activityLookup,
		})

		const venueResult = recognizeQueryIntent("pharmacy near Denver CO", {
			categoryLookup,
			activityLookup,
		})

		expect(activityResult.intent?.kind).toBe(QueryIntentKind.Activity)

		if (activityResult.intent?.kind === QueryIntentKind.Activity) {
			expect(activityResult.intent.outcomeKind).toBeNull()
			expect(activityResult.intent.leadIn).toBeNull()
			expect(activityResult.intent.activityPhrase.body).toBe("prescription")
			expect(activityResult.intent.activities[0]?.activityID).toBe("obtain_medication")
			expect(activityResult.intent.activities[0]?.categoryIDs).toEqual(["drugstore", "pharmacy"])
		}

		expect(venueResult.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (venueResult.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(venueResult.intent.outcomeKind).toBe("venue")
			expect(venueResult.intent.subject.head.body).toBe("pharmacy")
			expect(venueResult.intent.categories[0]?.categoryID).toBe("pharmacy")
		}
	})
})

describe("recognizeQueryIntent — feasibility and site-selection queries", () => {
	it("recognizes 'potential data center location' with site-selection, zoning, and electrical domains", () => {
		const input = "potential data center location"
		const result = recognizeQueryIntent(input)

		expect(result.abstention).toBeNull()
		expect(result.intent?.kind).toBe(QueryIntentKind.Feasibility)

		if (result.intent?.kind !== QueryIntentKind.Feasibility) return

		expect(result.intent.outcomeKind).toBeNull()
		expect(result.intent.targetAsset?.body).toBe("data center")
		expect(result.intent.targetAssetKey).toBe("data_center")

		expect(result.intent.criteria).toEqual([
			{
				domain: FeasibilityDomain.SiteSelection,
				canonical: "candidate_location",
				span: { start: 0, end: 9, body: "potential" },
			},
		])

		expect(result.intent.impliedDomains).toEqual([
			FeasibilityDomain.SiteSelection,
			FeasibilityDomain.Zoning,
			FeasibilityDomain.Electrical,
		])

		expect(result.intent.conjunction).toBeNull()
		assertAllSpansExact(input, result.intent)
	})

	it("recognizes location-anchored and multi-criterion feasibility queries", () => {
		const va = recognizeQueryIntent("potential data center location in Northern Virginia")
		expect(va.intent?.kind).toBe(QueryIntentKind.Feasibility)

		if (va.intent?.kind === QueryIntentKind.Feasibility) {
			expect(va.intent.targetAssetKey).toBe("data_center")
			expect(va.intent.conjunction?.relation).toBe(SpatialRelationKind.In)
			expect(va.intent.conjunction?.anchor.span?.body).toBe("Northern Virginia")
			assertAllSpansExact("potential data center location in Northern Virginia", va.intent)
		}

		const multi = recognizeQueryIntent("industrial zoning with electrical capacity near Columbus OH")
		expect(multi.intent?.kind).toBe(QueryIntentKind.Feasibility)

		if (multi.intent?.kind === QueryIntentKind.Feasibility) {
			expect(multi.intent.criteria.map((c) => c.domain)).toContain(FeasibilityDomain.Zoning)
			expect(multi.intent.criteria.map((c) => c.domain)).toContain(FeasibilityDomain.Electrical)
			expect(multi.intent.conjunction?.anchor.span?.body).toBe("Columbus OH")
			assertAllSpansExact("industrial zoning with electrical capacity near Columbus OH", multi.intent)
		}

		const addressAnchored = recognizeQueryIntent("broadband feasibility for 100 Main St, Austin, TX")
		expect(addressAnchored.intent?.kind).toBe(QueryIntentKind.Feasibility)

		if (addressAnchored.intent?.kind === QueryIntentKind.Feasibility) {
			expect(addressAnchored.intent.criteria.map((c) => c.domain)).toContain(FeasibilityDomain.Broadband)
			expect(addressAnchored.intent.conjunction?.anchor.kind).toBe(SpatialAnchorKind.Address)
			expect(addressAnchored.intent.conjunction?.anchor.span?.body).toBe("100 Main St, Austin, TX")
			assertAllSpansExact("broadband feasibility for 100 Main St, Austin, TX", addressAnchored.intent)
		}

		const infraOnly = recognizeQueryIntent("industrial zoning near substation")
		expect(infraOnly.intent?.kind).toBe(QueryIntentKind.Feasibility)

		if (infraOnly.intent?.kind === QueryIntentKind.Feasibility) {
			expect(infraOnly.intent.conjunction).toBeNull()

			expect(infraOnly.intent.criteria.map((c) => c.domain)).toEqual([
				FeasibilityDomain.Zoning,
				FeasibilityDomain.Electrical,
			])

			assertAllSpansExact("industrial zoning near substation", infraOnly.intent)
		}
	})

	it("keeps bare facility lookup 'data center near Ashburn' as venue_search rather than feasibility", () => {
		expect(recognizeFeasibilityQuery("data center near Ashburn")).toBeNull()

		const result = recognizeQueryIntent("data center near Ashburn")

		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(result.intent.subject.head.body).toBe("data center")
			expect(result.intent.conjunction?.anchor.span?.body).toBe("Ashburn")
		}
	})
})

describe("recognizeQueryIntent — compound transit exits, terminal departures, and motorway junctions", () => {
	it.each([
		["Exit B, Shinjuku Station", ExitKind.StationExit, "B", "Exit B", "Shinjuku Station", ","],
		...routeExitCases.terminalEgressIntents.map(
			({ input, ref, exitText, subject, separator }) =>
				[input, ExitKind.TerminalEgress, ref, exitText, subject, separator] as const
		),
		["Denny's, Exit 123 off I-95", ExitKind.HighwayExit, "123", "Exit 123 off I-95", "Denny's", ","],
		["Starbucks, Exit 42 off I-90", ExitKind.HighwayExit, "42", "Exit 42 off I-90", "Starbucks", ","],
		["Grand Central, Exit B", ExitKind.StationExit, "B", "Exit B", "Grand Central", ","],
		["Exit 3, Shinjuku Station", ExitKind.StationExit, "3", "Exit 3", "Shinjuku Station", ","],
	] as const)(
		"recognizes %j as route_exit (%s, ref=%s, subject=%j)",
		(input, exitKind, ref, exitText, subject, separator) => {
			const result = recognizeQueryIntent(input)

			expect(result.abstention, input).toBeNull()
			expect(result.intent?.kind, input).toBe(QueryIntentKind.RouteExit)

			if (result.intent?.kind !== QueryIntentKind.RouteExit) return

			expect(result.intent.outcomeKind).toBeNull()
			expect(result.intent.exit).toMatchObject({ kind: exitKind, ref, text: exitText })
			expect(result.intent.subject?.body).toBe(subject)
			expect(result.intent.separator).toBe(separator)
			assertAllSpansExact(input, result.intent)
		}
	)

	it("keeps proximity venue searches anchored on an exit on the venue_search path", () => {
		const input = "gas station near Exit 123 off I-95"
		const result = recognizeQueryIntent(input)

		expect(result.abstention).toBeNull()
		expect(result.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (result.intent?.kind !== QueryIntentKind.VenueSearch) return

		expect(result.intent.subject.head.body).toBe("gas station")
		expect(result.intent.conjunction?.relation).toBe(SpatialRelationKind.Near)
		expect(result.intent.conjunction?.anchor.span?.body).toBe("Exit 123 off I-95")
		assertAllSpansExact(input, result.intent)
	})

	it("recognizes standalone terminal boarding points and rejects street addresses in recognizeRouteExitQuery", () => {
		const departure = recognizeRouteExitQuery(routeExitCases.standaloneTerminalEgress)

		expect(departure?.kind).toBe(QueryIntentKind.RouteExit)
		expect(departure?.exit.kind).toBe(ExitKind.TerminalEgress)
		expect(departure?.subject).toBeNull()

		expect(recognizeRouteExitQuery("45 Station Rd, Oxford")).toBeNull()

		for (const postal of routeExitCases.postalControls) {
			expect(recognizeRouteExitQuery(postal), postal).toBeNull()
		}
	})
})

describe("recognizeQueryIntent — postal address and toponym negative controls", () => {
	const postalAddresses = [
		"123 Coffee Shop Ln, London",
		"45 Station Rd, Oxford",
		"Station Rd, Oxford",
		...routeExitCases.postalControls,
		"Luxury Hotel Way, Las Vegas, NV",
		"Luxury Hotel Place, Las Vegas, NV",
		"Starbucks, 123 Main St, Boston, MA",
		"450 Data Center Blvd, Ashburn, VA 20147",
		"100 Near Me Rd, Austin, TX",
		"24 Hour Fitness, 500 Market St, San Francisco, CA 94105",
		"5 Star Hotel, 100 Strip Blvd, Las Vegas, NV",
		"123 Main St in London",
		"PO Box 123, London",
		"P.O. Box 45, Denver, CO 80202",
		"Postfach 10 01 65, 40002 Düsseldorf",
		"Packstation 123, 10115 Berlin",
		"Postfiliale 502, 80331 München",
		"Boîte Postale 42, 69001 Lyon",
		"CS 80015, 31000 Toulouse",
		"TSA 90001, 92000 Nanterre",
		"Postbus 1234, 1000 BE Amsterdam",
		"Postboks 456, 0104 Oslo",
		"Casella Postale 78, 00187 Roma",
		"SW1A 1AA",
		"10118",
		"51.5074, -0.1278",
		"Rue du Café, Paris",
		"Calle del Hotel, Madrid",
		"Bahnhofstraße 5, Berlin",
		"350 5th Ave, New York, NY 10118",
		"1600 Pennsylvania Ave NW, Washington, DC 20500",
	]

	for (const address of postalAddresses) {
		it(`abstains with postal_address_guard on "${address}"`, () => {
			expect(hasPostalAddressGrammar(address)).toBe(true)

			const result = recognizeQueryIntent(address)

			expect(result.intent).toBeNull()
			expect(result.abstention).toBe(IntentAbstentionReason.PostalAddressGuard)
		})
	}

	const bareToponyms = [
		"Paris",
		"London",
		"Mt. Tabor",
		"New York, NY",
		"Cheapside",
		"Stratford-upon-Avon",
		...routeExitCases.bareToponymControls,
	]

	for (const place of bareToponyms) {
		it(`abstains with no_intent_signal on bare toponym "${place}"`, () => {
			const result = recognizeQueryIntent(place)

			expect(result.intent).toBeNull()
			expect(result.abstention).toBe(IntentAbstentionReason.NoIntentSignal)
		})
	}

	it("abstains with empty_input on blank strings", () => {
		expect(recognizeQueryIntent("   ")).toEqual({
			intent: null,
			abstention: IntentAbstentionReason.EmptyInput,
		})
	})
})
