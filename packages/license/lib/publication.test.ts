// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { assertPublishable, assertTierMatchesLicense, LayerTier, refusalsForPublication } from "#publication"

/**
 * The `candidate` bundle as its manifest recorded it on 2026-09-26.
 * This fixture preserves that case.
 */
const CANDIDATE = {
	name: "candidate",
	tier: "build-local",
	license: "ODbL-1.0 AND CDLA-Permissive-2.0 AND CC-BY-4.0",
	publishedAs: "bundle candidate",
}

/**
 * The `poi` bundle.
 * Its tier and license permit publication.
 */
const POI = {
	name: "poi",
	tier: "shipped",
	license: "CDLA-Permissive-2.0",
	publishedAs: "bundle poi",
}

describe("refusalsForPublication", () => {
	it("refuses a build-local layer, naming the tier as the field that says so", () => {
		const [refusal, ...rest] = refusalsForPublication([CANDIDATE])

		expect(rest).toHaveLength(0)
		expect(refusal!.field).toBe("tier")
		expect(refusal!.layer).toBe("candidate")
		expect(refusal!.reason).toMatch(/only shipped permits publication/)
	})

	it("admits a layer whose tier and license agree", () => {
		expect(refusalsForPublication([POI])).toEqual([])
	})

	it("refuses a shipped layer whose license carries share-alike, because one field is wrong", () => {
		const [refusal] = refusalsForPublication([{ ...CANDIDATE, tier: "shipped" }])

		expect(refusal!.field).toBe("license")
		expect(refusal!.reason).toMatch(/carries share-alike/)
	})

	it("refuses a shipped layer whose license carries data-residency, standalone or in an AND expression", () => {
		const [standalone] = refusalsForPublication([
			{
				name: "kr-juso-coords",
				tier: "shipped",
				license: "LicenseRef-KR-Juso-Coordinates-Domestic-Only",
				publishedAs: "bundle kr-juso-coords",
			},
		])

		expect(standalone!.field).toBe("license")
		expect(standalone!.reason).toMatch(/carries data-residency/)

		const [compound] = refusalsForPublication([
			{
				name: "kr-mixed",
				tier: "shipped",
				license: "CC-BY-4.0 AND LicenseRef-KR-Juso-Coordinates-Domestic-Only",
				publishedAs: "bundle kr-mixed",
			},
		])

		expect(compound!.field).toBe("license")
		expect(compound!.reason).toMatch(/carries data-residency/)
	})

	it("refuses a build-local layer carrying data-residency on the tier field", () => {
		const [refusal, ...rest] = refusalsForPublication([
			{
				name: "kr-juso-coords",
				tier: "build-local",
				license: "LicenseRef-KR-Juso-Coordinates-Domestic-Only",
				publishedAs: "bundle kr-juso-coords",
			},
		])

		expect(rest).toHaveLength(0)
		expect(refusal!.field).toBe("tier")
		expect(refusal!.reason).toMatch(/only shipped permits publication/)
	})

	it("refuses a shipped layer carrying confidentiality, deletion-on-termination, and third-party-software-restriction", () => {
		const refusals = refusalsForPublication([
			{
				name: "upu-postcode",
				tier: "shipped",
				license: "LicenseRef-UPU-POSTCODE-Proprietary",
				publishedAs: "bundle upu-postcode",
			},
		])

		expect(refusals).toHaveLength(3)
		expect(refusals.every((refusal) => refusal.field === "license")).toBe(true)

		expect(refusals.map((refusal) => refusal.reason)).toEqual([
			expect.stringMatching(/carries confidentiality/),
			expect.stringMatching(/carries deletion-on-termination/),
			expect.stringMatching(/carries third-party-software-restriction/),
		])
	})

	it("surfaces third-party-software-restriction and deletion-on-termination even for private and build-local layers", () => {
		for (const tier of ["build-local", "private"] as const) {
			const refusals = refusalsForPublication([
				{
					name: "upu-postcode",
					tier,
					license: "LicenseRef-UPU-POSTCODE-Proprietary",
					publishedAs: "bundle upu-postcode",
				},
			])

			expect(refusals).toHaveLength(2)
			expect(refusals[0]!.field).toBe("tier")
			expect(refusals[1]!.field).toBe("license")
			expect(refusals[1]!.reason).toMatch(/third-party-software-restriction/)
			expect(refusals[1]!.reason).toMatch(/deletion-on-termination/)
		}
	})

	it("refuses an identifier with no recorded obligations rather than reading it as unobliged", () => {
		const [refusal] = refusalsForPublication([
			{ name: "fr", tier: "shipped", license: "Licence Ouverte 2.0", publishedAs: "bundle fr" },
		])

		expect(refusal!.field).toBe("license")
		expect(refusal!.reason).toMatch(/unknown obligations rather than none/)
	})

	it("reports every layer rather than stopping at the first", () => {
		const refusals = refusalsForPublication([CANDIDATE, POI, { ...CANDIDATE, name: "admin" }])

		expect(refusals.map((refusal) => refusal.layer)).toEqual(["candidate", "admin"])
	})
})

describe("assertPublishable", () => {
	it("throws naming each refusal", () => {
		expect(() => assertPublishable([CANDIDATE])).toThrow(/1 layer\(s\) may not be published/)
		expect(() => assertPublishable([CANDIDATE])).toThrow(/bundle candidate \(layer candidate, tier\)/)
	})

	it("returns for a set every member of which may be published", () => {
		expect(() => assertPublishable([POI])).not.toThrow()
	})
})

describe("assertTierMatchesLicense", () => {
	it("accepts a shipped tier on an attribution-only grant", () => {
		expect(() => assertTierMatchesLicense({ tier: LayerTier.Shipped, license: "etalab-2.0" }, "t")).not.toThrow()
	})

	it("refuses a shipped tier on a share-alike grant, including inside an AND expression", () => {
		expect(() => assertTierMatchesLicense({ tier: LayerTier.Shipped, license: "ODbL-1.0" }, "t")).toThrow(
			/cannot be tier "shipped"/u
		)

		expect(() => assertTierMatchesLicense({ tier: LayerTier.Shipped, license: "ODbL-1.0 AND CC-BY-4.0" }, "t")).toThrow(
			/cannot be tier "shipped"/u
		)
	})

	it("refuses a shipped tier on a data-residency grant, including inside an AND expression", () => {
		expect(() =>
			assertTierMatchesLicense(
				{ tier: LayerTier.Shipped, license: "LicenseRef-KR-Juso-Coordinates-Domestic-Only" },
				"t"
			)
		).toThrow(/carries data-residency.*cannot be tier "shipped"/u)

		expect(() =>
			assertTierMatchesLicense(
				{ tier: LayerTier.Shipped, license: "CC-BY-4.0 AND LicenseRef-KR-Juso-Coordinates-Domestic-Only" },
				"t"
			)
		).toThrow(/carries data-residency.*cannot be tier "shipped"/u)
	})

	it("refuses shipped, build-local, and private tiers for LicenseRef-UPU-POSTCODE-Proprietary", () => {
		expect(() =>
			assertTierMatchesLicense({ tier: LayerTier.Shipped, license: "LicenseRef-UPU-POSTCODE-Proprietary" }, "t")
		).toThrow(/confidentiality.*deletion-on-termination.*third-party-software-restriction.*cannot be tier "shipped"/u)

		expect(() =>
			assertTierMatchesLicense(
				{ tier: LayerTier.Shipped, license: "CC-BY-4.0 AND LicenseRef-UPU-POSTCODE-Proprietary" },
				"t"
			)
		).toThrow(/third-party-software-restriction.*cannot be tier "shipped"/u)

		expect(() =>
			assertTierMatchesLicense({ tier: LayerTier.BuildLocal, license: "LicenseRef-UPU-POSTCODE-Proprietary" }, "t")
		).toThrow(/third-party-software-restriction.*deletion-on-termination.*cannot be tier "build-local"/u)

		expect(() =>
			assertTierMatchesLicense({ tier: LayerTier.Private, license: "LicenseRef-UPU-POSTCODE-Proprietary" }, "t")
		).toThrow(/third-party-software-restriction.*deletion-on-termination.*cannot be tier "private"/u)
	})

	it("refuses a shipped tier on an unresolved license and appends the caller's detail", () => {
		expect(() =>
			assertTierMatchesLicense({ tier: LayerTier.Shipped, license: "NOASSERTION" }, "t", "Three statements disagree.")
		).toThrow(/obligations are not recorded.*Three statements disagree\./u)
	})

	it("accepts a build-local tier on a share-alike, data-residency, or unresolved license", () => {
		expect(() => assertTierMatchesLicense({ tier: LayerTier.BuildLocal, license: "ODbL-1.0" }, "t")).not.toThrow()

		expect(() =>
			assertTierMatchesLicense(
				{ tier: LayerTier.BuildLocal, license: "LicenseRef-KR-Juso-Coordinates-Domestic-Only" },
				"t"
			)
		).not.toThrow()

		expect(() => assertTierMatchesLicense({ tier: LayerTier.BuildLocal, license: "NOASSERTION" }, "t")).not.toThrow()
	})

	it("refuses a build-local tier on an attribution-only grant", () => {
		expect(() => assertTierMatchesLicense({ tier: LayerTier.BuildLocal, license: "etalab-2.0" }, "t")).toThrow(
			/carries no share-alike, data-residency, confidentiality, or deletion-on-termination obligation/u
		)
	})

	it("makes no claim about the private tier", () => {
		expect(() => assertTierMatchesLicense({ tier: LayerTier.Private, license: "" }, "t")).not.toThrow()

		expect(() =>
			assertTierMatchesLicense(
				{ tier: LayerTier.Private, license: "LicenseRef-KR-Juso-Coordinates-Domestic-Only" },
				"t"
			)
		).not.toThrow()
	})
})
