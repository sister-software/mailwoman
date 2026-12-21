// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { RESOLUTION_TIERS, type ResolutionTier } from "@mailwoman/annotations/geo"
import { LicenseObligation } from "@mailwoman/license/obligations"
import { describe, expect, it } from "vitest"

import {
	FieldCorrectionSchema,
	GeocodeEntitySchema,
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

describe("GeocodeEntitySchema and FieldCorrectionSchema provenance stamps", () => {
	it("accepts GeocodeEntity with and without provenance metadata", () => {
		const minimal = GeocodeEntitySchema.parse({
			name: "Tate Modern",
			categoryID: "museum",
			confidence: 0.99,
			country: "GB",
		})

		expect(minimal.name).toBe("Tate Modern")

		const stamped = GeocodeEntitySchema.parse({
			name: "Chevron",
			categoryID: "gas_station",
			confidence: 0.98,
			country: "US",
			source: "overture:places",
			license: "CDLA-Permissive-2.0",
			obligations: [LicenseObligation.Attribution],
			brand_wikidata: "Q319642",
			source_record_id: "gers-123",
		})

		expect(stamped.source).toBe("overture:places")
		expect(stamped.license).toBe("CDLA-Permissive-2.0")
		expect(stamped.obligations).toEqual([LicenseObligation.Attribution])
		expect(stamped.brand_wikidata).toBe("Q319642")
		expect(stamped.source_record_id).toBe("gers-123")
	})

	it("validates FieldCorrection records with required source, license, and obligations", () => {
		const correction = FieldCorrectionSchema.parse({
			field: "street",
			from: "NE One Microwsoft",
			to: "NE ONE MICROSOFT WAY",
			kind: "semantic",
			reason: "fuzzy-edit1",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			obligations: [],
			brand_wikidata: null,
			source_record_id: "NAD-42",
		})

		expect(correction.field).toBe("street")
		expect(correction.obligations).toEqual([])
		expect(correction.source_record_id).toBe("NAD-42")

		expect(() =>
			FieldCorrectionSchema.parse({
				field: "street",
				from: "Main",
				to: "Main St",
				source: "openstreetmap:us",
				license: "ODbL-1.0",
				obligations: ["not-a-valid-obligation"],
			})
		).toThrow(/not-a-valid-obligation|Invalid option/iu)
	})
})
