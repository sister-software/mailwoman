// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { LayerTier } from "@mailwoman/license/publication"
import { describe, expect, it } from "vitest"

import {
	assertSovereignBuildTier,
	formatKAddressBuildingNumber,
	K_ADDRESS_DEFAULT_TIER,
	KR_DOMESTIC_COORDINATES_LICENSE,
	mapISO19160LifecycleStatus,
	normalizeKAddressGridCode,
	normalizeKAddressPostcode,
} from "#sdk/k-address/normalize"

describe("K-Address / ISO 19160-1 normalization primitives", () => {
	it("formats primary and secondary building numbers cleanly", () => {
		expect(formatKAddressBuildingNumber("0094", "0000")).toBe("94")
		expect(formatKAddressBuildingNumber("0094", "0002")).toBe("94-2")
		expect(formatKAddressBuildingNumber("0000", "")).toBe("0")
		expect(formatKAddressBuildingNumber("12A", "3")).toBe("12A-3")
		expect(formatKAddressBuildingNumber("  ", "")).toBe("")
	})

	it("normalizes national grid codes and Plus Codes while rejecting short noise", () => {
		expect(normalizeKAddressGridCode(" 5g77 8wr5+q3 ")).toBe("5G778WR5+Q3")
		expect(normalizeKAddressGridCode("mn-14200-0102")).toBe("MN-14200-0102")
		expect(normalizeKAddressGridCode("ab")).toBeNull()
		expect(normalizeKAddressGridCode("")).toBeNull()
	})

	it("validates postcodes per K-Address partner country convention", () => {
		// Botswana has no postcode system.
		expect(normalizeKAddressPostcode("00000", "BW")).toBeNull()
		expect(normalizeKAddressPostcode("1000", "ET")).toBe("1000")
		expect(normalizeKAddressPostcode("100000", "ET")).toBeNull()
		expect(normalizeKAddressPostcode("720001", "KG")).toBe("720001")
		expect(normalizeKAddressPostcode("14560", "MN")).toBe("14560")
		expect(normalizeKAddressPostcode("14190-0007", "MN")).toBe("14190-0007")
		expect(normalizeKAddressPostcode("11101", "TZ")).toBe("11101")
		expect(normalizeKAddressPostcode("100047", "UZ")).toBe("100047")
	})

	it("maps ISO 19160-1 lifecycle statuses", () => {
		expect(mapISO19160LifecycleStatus(null)).toBe(AddressLifecycleStatus.Current)
		expect(mapISO19160LifecycleStatus("official")).toBe(AddressLifecycleStatus.Current)
		expect(mapISO19160LifecycleStatus("proposed")).toBe(AddressLifecycleStatus.Reserved)
		expect(mapISO19160LifecycleStatus("legacy")).toBe(AddressLifecycleStatus.Historical)
		expect(mapISO19160LifecycleStatus("abolished")).toBe(AddressLifecycleStatus.Retired)
		expect(mapISO19160LifecycleStatus("unmapped-status")).toBe(AddressLifecycleStatus.Unknown)
	})

	it("enforces sovereign build-local defaults and separates partner countries from KR domestic residency", () => {
		expect(K_ADDRESS_DEFAULT_TIER).toBe(LayerTier.BuildLocal)

		for (const country of ["BW", "ET", "KG", "MN", "TZ", "UZ"]) {
			expect(() => assertSovereignBuildTier({ country, tier: LayerTier.BuildLocal })).not.toThrow()
			expect(() => assertSovereignBuildTier({ country, tier: LayerTier.Private })).not.toThrow()

			expect(() =>
				assertSovereignBuildTier({
					country,
					tier: LayerTier.BuildLocal,
					licenseExpression: KR_DOMESTIC_COORDINATES_LICENSE,
				})
			).toThrow(/not South Korea's/u)

			expect(() => assertSovereignBuildTier({ country, tier: LayerTier.Shipped })).toThrow(
				/no elected shipped license/u
			)

			expect(() =>
				assertSovereignBuildTier({
					country,
					tier: LayerTier.Shipped,
					hasElectedShippedLicense: true,
				})
			).not.toThrow()
		}
	})
})
