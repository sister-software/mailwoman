// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Geographic Rule Engine convention model: the pure `mergeConventions` and `resolveConvention` engine.
 */
import { describe, expect, it } from "vitest"

import { type Convention, mergeConventions, resolveConvention, SeedConventionSource, WORLD_DEFAULT } from "#convention"

describe("convention engine — merge + resolve", () => {
	it("replaces candidateStrategies wholesale (a convention names its full list, never appends)", () => {
		const out = mergeConventions(WORLD_DEFAULT, {
			candidateStrategies: ["digital_code_lookup", "postcode_area_resolution"],
		})

		expect(out.candidateStrategies).toEqual(["digital_code_lookup", "postcode_area_resolution"])
	})

	it("merges scoringWeights key-by-key so a layer can nudge one weight and inherit the rest", () => {
		const merged = resolveConvention(new SeedConventionSource({ 1: { scoringWeights: { pc: 0.8 } } }), [1])
		expect(merged.scoringWeights).toEqual({ pc: 0.8, name: 0.3, pop: 0.1 })
	})

	it("ignores undefined layers (an ancestor with no override row)", () => {
		const out = mergeConventions(WORLD_DEFAULT, undefined, { scoringWeights: { name: 0.5 } }, undefined)
		expect(out.candidateStrategies).toEqual(WORLD_DEFAULT.candidateStrategies)
		expect(out.scoringWeights).toEqual({ pc: 0.6, name: 0.5, pop: 0.1 })
	})

	it("an empty ancestor chain resolves to WORLD_DEFAULT (the EU locales' path)", () => {
		const out = resolveConvention(new SeedConventionSource(), [])
		expect(out).toEqual(WORLD_DEFAULT)
	})

	it("deep-merges country → region → locality with most-specific winning", () => {
		const source = new SeedConventionSource({
			100: { candidateStrategies: ["postcode_area_resolution"], scoringWeights: { pc: 0.7 } }, // country (JP)
			200: { candidateStrategies: ["grid_interpolation", "postcode_area_resolution"] }, // region (Hokkaido)
			300: { scoringWeights: { name: 0.4 } }, // locality (Sapporo)
		} satisfies Record<number, Convention>)

		// chain ordered most-general → most-specific
		const out = resolveConvention(source, [100, 200, 300])
		expect(out.candidateStrategies).toEqual(["grid_interpolation", "postcode_area_resolution"])
		expect(out.scoringWeights).toEqual({ pc: 0.7, name: 0.4, pop: 0.1 })
	})

	it("SeedConventionSource returns rows by id and undefined for misses", () => {
		const src = new SeedConventionSource({ 42: { candidateStrategies: ["x"] } })
		expect(src.get(42)).toEqual({ candidateStrategies: ["x"] })
		expect(src.get(99)).toBeNull()
	})
})
