// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	FeasibilityDomain,
	IntentAbstentionReason,
	QualifierDimension,
	QueryIntentKind,
	SpatialAnchorKind,
	SpatialRelationKind,
} from "@mailwoman/recognizer/intent"
import { describe, expect, it } from "vitest"

import { createQueryIntentRoute, createSemanticObservationRoute } from "#observations"

const semanticRoute = await createSemanticObservationRoute()

describe("createQueryIntentRoute (opt-in)", () => {
	it("resolves spatial conjunctions and venue qualifiers against the shipped POI taxonomy", () => {
		const route = createQueryIntentRoute()

		expect(route.semanticRouteIdentity).toBeNull()

		const coffee = route.recognize("coffee shop near me", "en-US")
		expect(coffee.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (coffee.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(coffee.intent.outcomeKind).toBe("venue")
			expect(coffee.intent.subjectResolution).toBe("lexical")
			expect(coffee.intent.categories.some((c) => c.categoryID === "cafe")).toBe(true)
			expect(coffee.intent.conjunction?.anchor.kind).toBe(SpatialAnchorKind.Deictic)
			expect(coffee.intent.conjunction?.anchor.focusPointRequired).toBe(true)
		}

		const sushi = route.recognize("sushi in london", "en-GB")
		expect(sushi.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (sushi.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(sushi.intent.subjectResolution).toBe("lexical")
			expect(sushi.intent.categories.some((c) => c.categoryID === "sushi_restaurant")).toBe(true)
			expect(sushi.intent.conjunction?.relation).toBe(SpatialRelationKind.In)
			expect(sushi.intent.conjunction?.anchor.span?.body).toBe("london")
		}

		const luxury = route.recognize("luxury hotel", "en-US")
		expect(luxury.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (luxury.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(luxury.intent.subject.head.body).toBe("hotel")

			expect(luxury.intent.subject.qualifiers[0]).toMatchObject({
				dimension: QualifierDimension.Tier,
				canonical: "luxury",
			})

			expect(luxury.intent.categories.some((c) => c.categoryID === "hotel")).toBe(true)
		}

		const pharmacy = route.recognize("24 hour pharmacy near 123 Main St", "en-US")
		expect(pharmacy.intent?.kind).toBe(QueryIntentKind.VenueSearch)

		if (pharmacy.intent?.kind === QueryIntentKind.VenueSearch) {
			expect(pharmacy.intent.subject.head.body).toBe("pharmacy")
			expect(pharmacy.intent.subject.qualifiers[0]?.canonical).toBe("24_hour")
			expect(pharmacy.intent.categories.some((c) => c.categoryID === "pharmacy")).toBe(true)
			expect(pharmacy.intent.conjunction?.relation).toBe(SpatialRelationKind.Near)
			expect(pharmacy.intent.conjunction?.anchor.kind).toBe(SpatialAnchorKind.Address)
		}
	})

	it("keeps activity intent opt-in and resolves the four #1997 activity board queries when semanticRoute is supplied", () => {
		const route = createQueryIntentRoute({ semanticRoute })

		expect(route.semanticRouteIdentity).toEqual(semanticRoute.identity)

		for (const query of [
			"where can i pick up a prescription near Denver CO",
			"prescription near Denver CO",
			"i need my prescription refilled near Tijuana",
			"where can i pick up a prescription near Coalinga CA",
		]) {
			const result = route.recognize(query, "en-US")

			expect(result.abstention, query).toBeNull()
			expect(result.intent?.kind, query).toBe(QueryIntentKind.Activity)

			if (result.intent?.kind !== QueryIntentKind.Activity) continue

			expect(result.intent.outcomeKind, query).toBeNull()
			expect(result.intent.activities.length, query).toBeGreaterThan(0)
			expect(result.intent.activities[0]?.categoryIDs, query).toContain("pharmacy")
		}

		// Drain observations to verify the underlying semantic route recorded the firings.
		expect(semanticRoute.takeObservations().length).toBeGreaterThan(0)
	})

	it("routes feasibility queries and rejects postal address negative controls", () => {
		const route = createQueryIntentRoute({ semanticRoute })

		const feasibility = route.recognize("potential data center location", "en-US")
		expect(feasibility.intent?.kind).toBe(QueryIntentKind.Feasibility)

		if (feasibility.intent?.kind === QueryIntentKind.Feasibility) {
			expect(feasibility.intent.targetAssetKey).toBe("data_center")

			expect(feasibility.intent.impliedDomains).toEqual([
				FeasibilityDomain.SiteSelection,
				FeasibilityDomain.Zoning,
				FeasibilityDomain.Electrical,
			])
		}

		for (const address of [
			"123 Coffee Shop Ln, London",
			"Luxury Hotel Way, Las Vegas, NV",
			"450 Data Center Blvd, Ashburn, VA 20147",
		]) {
			expect(route.recognize(address, "en-US")).toEqual({
				intent: null,
				abstention: IntentAbstentionReason.PostalAddressGuard,
			})
		}
	})
})
