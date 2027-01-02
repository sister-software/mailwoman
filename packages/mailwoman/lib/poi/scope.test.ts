// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ScopeMobility } from "@mailwoman/core/pipeline"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { normalizeScopeConstraints, resolvePOISearchScope } from "#poi/scope"

describe("resolvePOISearchScope and scope-modifier permutation invariance (#1987)", () => {
	it("normalizes equivalent declarative modifier sets identically regardless of ordering", () => {
		const londonBBox = { minLat: 51.28, maxLat: 51.69, minLon: -0.51, maxLon: 0.33 }

		const nearThenIn = normalizeScopeConstraints({
			anchor: { latitude: 51.5074, longitude: -0.1278 },
			containment: { name: "London", country: "gb", bbox: londonBBox },
			mobility: ScopeMobility.Walking,
			categoryIDs: ["pharmacy", "drugstore"],
		})

		const inThenNear = normalizeScopeConstraints({
			containment: { name: "London", country: "GB", bbox: londonBBox },
			anchor: { latitude: 51.5074, longitude: -0.1278 },
			mobility: ScopeMobility.Walking,
			categoryIDs: ["drugstore", "pharmacy", "pharmacy"],
		})

		expect(nearThenIn).toEqual(inThenNear)
	})

	it("preserves contrasting same-category contexts without inventing an implicit mobility default", () => {
		const londonTree: AddressTree = {
			raw: "London",
			roots: [
				{
					tag: "locality",
					value: "London",
					start: 0,
					end: 6,
					confidence: 0.95,
					children: [],
					lat: 51.5074,
					lon: -0.1278,
					metadata: {
						resolver_country: "GB",
						resolver_bbox: { minLat: 51.28, maxLat: 51.69, minLon: -0.51, maxLon: 0.33 },
					},
				},
			],
		}

		const dallasTree: AddressTree = {
			raw: "Dallas TX",
			roots: [
				{
					tag: "locality",
					value: "Dallas",
					start: 0,
					end: 6,
					confidence: 0.95,
					children: [],
					lat: 32.7767,
					lon: -96.797,
					metadata: { resolver_country: "US" },
				},
			],
		}

		const subject = {
			kind: "category" as const,
			categoryIDs: ["pharmacy"],
			matched: "pharmacy",
			countryBinding: null,
		}

		const walkingLondon = resolvePOISearchScope(
			{
				subject,
				relation: "near",
				anchor: { text: "London", tree: londonTree, biasPoint: null, radiusM: null },
				limit: 20,
			},
			{ mobility: ScopeMobility.Walking }
		)

		const drivingDallas = resolvePOISearchScope(
			{
				subject,
				relation: "near",
				anchor: { text: "Dallas TX", tree: dallasTree, biasPoint: null, radiusM: null },
				limit: 20,
			},
			{ mobility: ScopeMobility.Driving }
		)

		const inLondon = resolvePOISearchScope({
			subject,
			relation: "in",
			anchor: { text: "London", tree: londonTree, biasPoint: null, radiusM: null },
			limit: 20,
		})

		const barePharmacy = resolvePOISearchScope({
			subject,
			relation: null,
			anchor: null,
			limit: 20,
		})

		expect(walkingLondon.mode).toBe("radius")
		expect(walkingLondon.constraints.mobility).toBe(ScopeMobility.Walking)
		expect(drivingDallas.mode).toBe("radius")
		expect(drivingDallas.constraints.mobility).toBe(ScopeMobility.Driving)
		expect(inLondon.mode).toBe("bbox")
		expect(inLondon.bbox).toEqual({ minLat: 51.28, maxLat: 51.69, minLon: -0.51, maxLon: 0.33 })
		expect(inLondon.constraints.mobility).toBeNull()
		expect(barePharmacy.center).toBeNull()
		expect(barePharmacy.constraints.mobility).toBeNull()
	})
})
