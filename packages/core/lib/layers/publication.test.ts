// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { assertPublishable, refusalsForPublication } from "#layers"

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
		// `Licence Ouverte 2.0` is the free-text spelling in 145,193,536 corpus rows,
		// where `KNOWN_OBLIGATIONS` keys the SPDX identifier `etalab-2.0`.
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
