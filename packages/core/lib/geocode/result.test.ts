// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { RESOLUTION_TIERS, type ResolutionTier } from "@mailwoman/annotations/geo"
import { describe, expect, it } from "vitest"

import {
	GeocodeProfile,
	GeocodeProfileSchema,
	GeocodeResultKind,
	GeocodeResultKindSchema,
	resultKindForTier,
} from "#geocode/result"

describe("resultKindForTier", () => {
	const GRID_TIERS: readonly ResolutionTier[] = ["plus_code", "digipin", "spatial_id", "h3", "geohash", "coordinate"]

	const ADDRESS_TIERS: readonly ResolutionTier[] = [
		"address_point",
		"interpolated",
		"intersection",
		"street",
		"postcode",
		"admin",
		"venue",
	]

	it("classifies every grid and coordinate tier as grid_reference", () => {
		for (const tier of GRID_TIERS) {
			expect(resultKindForTier(tier), tier).toBe(GeocodeResultKind.GridReference)
		}
	})

	it("classifies every addressable tier as address", () => {
		for (const tier of ADDRESS_TIERS) {
			expect(resultKindForTier(tier), tier).toBe(GeocodeResultKind.Address)
		}
	})

	it("partitions all declared RESOLUTION_TIERS without omission", () => {
		expect([...GRID_TIERS, ...ADDRESS_TIERS].toSorted()).toEqual([...RESOLUTION_TIERS].toSorted())
	})
})

describe("GeocodeResultKindSchema and GeocodeProfileSchema", () => {
	it("accepts declared values and rejects unknown values", () => {
		expect(GeocodeResultKindSchema.parse("address")).toBe(GeocodeResultKind.Address)
		expect(GeocodeResultKindSchema.parse("grid_reference")).toBe(GeocodeResultKind.GridReference)
		expect(() => GeocodeResultKindSchema.parse("parcel")).toThrow(/Invalid option/u)

		expect(GeocodeProfileSchema.parse("legal")).toBe(GeocodeProfile.Legal)
		expect(GeocodeProfileSchema.parse("functional")).toBe(GeocodeProfile.Functional)
		expect(() => GeocodeProfileSchema.parse("strict")).toThrow(/Invalid option/u)
	})
})
