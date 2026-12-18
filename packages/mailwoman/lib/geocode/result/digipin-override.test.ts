// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unit tests for embedded display-form DIGIPIN handling inside postal addresses.
 */

import type { BIOLabel } from "@mailwoman/codex/component"
import { buildAddressTree, type DecoderToken } from "@mailwoman/core/decoder"
import { GeocodeProfile, type GeocodeResult, GeocodeResultKind } from "@mailwoman/core/geocode"
import { QueryIntentCode } from "@mailwoman/core/pipeline"
import { describe, expect, it } from "vitest"

import { applyDIGIPINOverride } from "#geocode/result/digipin-override"

function tok(piece: string, start: number, end: number, label: BIOLabel): DecoderToken {
	return { piece, start, end, label, confidence: 0.9 }
}

function baseResult(overrides: Partial<GeocodeResult> = {}): GeocodeResult {
	return {
		input: "",
		components: {},
		dropped_components: null,
		unfollowed_components: null,
		lat: 13.06541,
		lon: 77.59335,
		resolution_tier: "street",
		kind: GeocodeResultKind.Address,
		epistemic_status: "derived",
		uncertainty_m: 1430,
		locality: "Bengaluru",
		region: "Karnataka",
		postcode: "560092",
		house_number: null,
		street: "Bellary Rd",
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: "IN",
		hierarchy: [],
		candidates: [],
		rooftop: null,
		coordinate_source: { source: "openstreetmap:in", release: "2026-10-01" },
		admin_coherence: null,
		admin_choice: null,
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		derivation: null,
		entity: null,
		authoritative: null,
		...overrides,
	} as GeocodeResult
}

describe("applyDIGIPINOverride", () => {
	it("decodes an embedded display-form DIGIPIN and evicts it from dependent_locality", () => {
		const input = "89/1, Bellary Rd, 4P3-JK8-52C9, Bengaluru, Karnataka 560092"

		const tree = buildAddressTree(input, [
			tok("89/1", 0, 4, "B-house_number"),
			tok("Bellary Rd", 6, 16, "B-street"),
			tok("4P3-JK8-52C9", 18, 30, "B-dependent_locality"),
			tok("Bengaluru", 32, 41, "B-locality"),
			tok("Karnataka", 43, 52, "B-region"),
			tok("560092", 53, 59, "B-postcode"),
		])

		const result = baseResult({
			input,
			components: {
				house_number: "89/1",
				street: "Bellary Rd",
				dependent_locality: "4P3-JK8-52C9",
				locality: "Bengaluru",
				region: "Karnataka",
				postcode: "560092",
			},
			house_number: "89/1",
			dependent_locality: "4P3-JK8-52C9",
		})

		applyDIGIPINOverride(result, input, tree)

		expect(result.resolution_tier).toBe("digipin")
		expect(result.kind).toBe(GeocodeResultKind.GridReference)
		expect(result.epistemic_status).toBe("derived")
		expect(result.lat).toBeCloseTo(12.971601, 5)
		expect(result.lon).toBeCloseTo(77.594599, 4)
		expect(result.uncertainty_m).toBeGreaterThanOrEqual(2)
		expect(result.uncertainty_m).toBeLessThanOrEqual(5)
		expect(result.coordinate_source).toBeNull()
		expect(result.dependent_locality).toBeNull()
		expect(result.components.dependent_locality).toBeUndefined()
		expect(result.street).toBe("Bellary Rd")
		expect(result.locality).toBe("Bengaluru")
	})

	it("strips a DIGIPIN merged into a component span while preserving the remaining text", () => {
		const input = "4P3-JK8-52C9 Indiranagar, Bengaluru, Karnataka 560038"

		const tree = buildAddressTree(input, [
			tok("4P3-JK8-52C9 Indiranagar", 0, 24, "B-dependent_locality"),
			tok("Bengaluru", 26, 35, "B-locality"),
			tok("Karnataka", 37, 46, "B-region"),
			tok("560038", 47, 53, "B-postcode"),
		])

		const result = baseResult({
			input,
			components: {
				dependent_locality: "4P3-JK8-52C9 Indiranagar",
				locality: "Bengaluru",
				region: "Karnataka",
				postcode: "560038",
			},
			dependent_locality: "4P3-JK8-52C9 Indiranagar",
			postcode: "560038",
		})

		applyDIGIPINOverride(result, input, tree)

		expect(result.resolution_tier).toBe("digipin")
		expect(result.dependent_locality).toBe("Indiranagar")
		expect(result.components.dependent_locality).toBe("Indiranagar")
	})

	it("skips all-digit 3-3-4 phone-number lookalikes without decoding or stripping components", () => {
		const input = "Call 234-567-8932, Main St, Boston, MA 02108"

		const tree = buildAddressTree(input, [
			tok("Call 234-567-8932", 0, 17, "B-venue"),
			tok("Main St", 19, 26, "B-street"),
			tok("Boston", 28, 34, "B-locality"),
			tok("MA", 36, 38, "B-region"),
			tok("02108", 39, 44, "B-postcode"),
		])

		const result = baseResult({
			input,
			lat: 42.3601,
			lon: -71.0589,
			resolution_tier: "street",
			uncertainty_m: 120,
			countryCode: "US",
			locality: "Boston",
			region: "MA",
			postcode: "02108",
			street: "Main St",
			venue: "Call 234-567-8932",
			components: {
				venue: "Call 234-567-8932",
				street: "Main St",
				locality: "Boston",
				region: "MA",
				postcode: "02108",
			},
		})

		applyDIGIPINOverride(result, input, tree)

		expect(result.resolution_tier).toBe("street")
		expect(result.lat).toBe(42.3601)
		expect(result.lon).toBe(-71.0589)
		expect(result.venue).toBe("Call 234-567-8932")
		expect(result.components.venue).toBe("Call 234-567-8932")
	})

	it("ignores compact non-hyphenated DIGIPIN strings embedded in an address", () => {
		const input = "89/1, Bellary Rd, 4P3JK852C9, Bengaluru, Karnataka 560092"

		const tree = buildAddressTree(input, [
			tok("89/1", 0, 4, "B-house_number"),
			tok("Bellary Rd", 6, 16, "B-street"),
			tok("4P3JK852C9", 18, 28, "B-dependent_locality"),
			tok("Bengaluru", 30, 39, "B-locality"),
		])

		const result = baseResult({
			input,
			dependent_locality: "4P3JK852C9",
			components: { dependent_locality: "4P3JK852C9", street: "Bellary Rd", locality: "Bengaluru" },
		})

		applyDIGIPINOverride(result, input, tree)

		expect(result.resolution_tier).toBe("street")
		expect(result.dependent_locality).toBe("4P3JK852C9")
	})

	it("preserves address_point and plus_code coordinates while still evicting the DIGIPIN token", () => {
		const input = "12, MG Road, 4P3-JK8-52C9, Bengaluru, Karnataka 560001"

		for (const tier of ["address_point", "plus_code"] as const) {
			const tree = buildAddressTree(input, [
				tok("12", 0, 2, "B-house_number"),
				tok("MG Road", 4, 11, "B-street"),
				tok("4P3-JK8-52C9", 13, 25, "B-dependent_locality"),
				tok("Bengaluru", 27, 36, "B-locality"),
			])

			const result = baseResult({
				input,
				lat: 12.9755,
				lon: 77.6066,
				resolution_tier: tier,
				uncertainty_m: 1,
				dependent_locality: "4P3-JK8-52C9",
				components: {
					house_number: "12",
					street: "MG Road",
					dependent_locality: "4P3-JK8-52C9",
					locality: "Bengaluru",
				},
			})

			applyDIGIPINOverride(result, input, tree)

			expect(result.resolution_tier).toBe(tier)
			expect(result.lat).toBe(12.9755)
			expect(result.lon).toBe(77.6066)
			expect(result.dependent_locality).toBeNull()
			expect(result.components.dependent_locality).toBeUndefined()
		}
	})

	it("withholds coordinates under the legal profile and emits grid_reference_withheld when unresolved", () => {
		const input = "Unit 4, 4P3-JK8-52C9"

		const tree = buildAddressTree(input, [
			tok("Unit 4", 0, 6, "B-unit"),
			tok("4P3-JK8-52C9", 8, 20, "B-dependent_locality"),
		])

		const unresolved = baseResult({
			input,
			lat: null,
			lon: null,
			resolution_tier: "admin",
			uncertainty_m: null,
			unit: "Unit 4",
			dependent_locality: "4P3-JK8-52C9",
			components: { unit: "Unit 4", dependent_locality: "4P3-JK8-52C9" },
		})

		applyDIGIPINOverride(unresolved, input, tree, { profile: GeocodeProfile.Legal })

		expect(unresolved.lat).toBeNull()
		expect(unresolved.lon).toBeNull()
		expect(unresolved.kind).toBe(GeocodeResultKind.GridReference)
		expect(unresolved.dependent_locality).toBeNull()

		expect(unresolved.intent_markers).toContainEqual(
			expect.objectContaining({
				code: QueryIntentCode.GridReferenceWithheld,
				mechanism: "profile:legal",
				evidence: { profile: GeocodeProfile.Legal, suppressed_tier: "digipin" },
			})
		)

		const resolved = baseResult({
			input,
			lat: 12.9716,
			lon: 77.5946,
			resolution_tier: "admin",
			dependent_locality: "4P3-JK8-52C9",
			components: { unit: "Unit 4", dependent_locality: "4P3-JK8-52C9" },
		})

		applyDIGIPINOverride(resolved, input, tree, { profile: GeocodeProfile.Legal })

		expect(resolved.resolution_tier).toBe("admin")
		expect(resolved.dependent_locality).toBeNull()
		expect(resolved.intent_markers).toHaveLength(0)
	})
})
