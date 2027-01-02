// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LicenseObligation } from "@mailwoman/license/obligations"
import { RESOLUTION_TIERS, type ResolutionTier } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import {
	ComponentMatchGrade,
	ComponentMatchGradeSchema,
	FieldCorrectionSchema,
	GeocodeEntitySchema,
	GeocodeProfile,
	GeocodeProfileSchema,
	GeocodeResultKind,
	GeocodeResultKindSchema,
	resultKindForTier,
	RooftopSchema,
	StandardizedAddressProjectionSchema,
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

describe("ComponentMatchGradeSchema and disputed provenance fields", () => {
	it("accepts all five ComponentMatchGrade values and rejects unknown grades", () => {
		expect(ComponentMatchGradeSchema.parse("verified")).toBe(ComponentMatchGrade.Verified)
		expect(ComponentMatchGradeSchema.parse("corrected")).toBe(ComponentMatchGrade.Corrected)
		expect(ComponentMatchGradeSchema.parse("appended")).toBe(ComponentMatchGrade.Appended)
		expect(ComponentMatchGradeSchema.parse("unmatched")).toBe(ComponentMatchGrade.Unmatched)
		expect(ComponentMatchGradeSchema.parse("absent")).toBe(ComponentMatchGrade.Absent)
		expect(() => ComponentMatchGradeSchema.parse("partial")).toThrow(/Invalid option/u)
	})

	it("validates componentMatchGrades and disputed on StandardizedAddressProjection and Rooftop", () => {
		const projection = StandardizedAddressProjectionSchema.parse({
			action: "CONFIRM",
			basis: "address_point",
			components: { house_number: "100", street: "MAIN ST", locality: "REDMOND", postcode: "98052" },
			formatted: "100 MAIN ST\nREDMOND WA  98052",
			single_line: "100 MAIN ST REDMOND WA  98052",
			lines: ["100 MAIN ST", "REDMOND WA  98052"],
			standard: "usps-pub28",
			field_provenance: { house_number: "verified", street: "corrected", postcode: "enriched", unit: "unverified" },
			componentMatchGrades: {
				house_number: ComponentMatchGrade.Verified,
				street: ComponentMatchGrade.Corrected,
				postcode: ComponentMatchGrade.Appended,
				unit: ComponentMatchGrade.Unmatched,
				building_name: ComponentMatchGrade.Absent,
			},
			corrections: [],
			formatting_changes: [],
			issues: [{ code: "disputed_source_coordinates", message: "Disputed coordinates" }],
			source_text_disagreement: false,
			disputed: true,
			record_source: null,
		})

		expect(projection.disputed).toBe(true)
		expect(projection.componentMatchGrades?.building_name).toBe(ComponentMatchGrade.Absent)

		const rooftop = RooftopSchema.parse({ localityNorm: "redmond", postcode: "98052", disputed: true })

		expect(rooftop.disputed).toBe(true)
	})
})
