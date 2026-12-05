// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The scope a runtime pipeline reads its bundled defaults from.
 *
 *   The defaults were module-level caches, shared by every pipeline in a process and closed by none.
 *   A pipeline now builds them on its own scope, or reads them from a parent scope.
 */

import type { AddressTree } from "@mailwoman/core/decoder"
import { MaskProfile, queryShapeMask } from "@mailwoman/core/pipeline"
import type { ResolveOpts, Resolver } from "@mailwoman/core/resolver"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import { QueryShapeGeneration } from "@mailwoman/postcode/recognizer/rule-generation"
import { ServiceRegistry } from "async-init"
import { describe, expect, it, vi } from "vitest"

import { type PlaceCountryFn, PlaceCountryService } from "#default/placer"
import { createRuntimePipeline, registerRuntimePipelineServices } from "#engine/runtime-pipeline"

const ADDRESS = "12 rue de la Paix, 75002 Paris"

/**
 * A classifier that returns one street node, so the pipeline takes its full path and reaches the resolver.
 */
const classifier = {
	parse: async (text: string): Promise<AddressTree> => ({
		raw: text,
		roots: [{ tag: "street", value: "rue de la Paix", start: 3, end: 17, confidence: 0.9, children: [] }],
	}),
}

function capturingResolver(): { resolver: Resolver; seen: ResolveOpts[] } {
	const seen: ResolveOpts[] = []

	return {
		seen,
		resolver: {
			resolveTree: async (tree, opts) => {
				seen.push(opts ?? {})

				return tree
			},
			artifactCoverage: null,
		},
	}
}

describe("createRuntimePipeline: the scope of its bundled defaults", () => {
	it("reads the place-country function its parent scope provides, built once for two pipelines", async () => {
		await using scope = new ServiceRegistry()
		const placeCountry: PlaceCountryFn = () => ({ country: "FR", confidence: 0.99, posterior: { FR: 0.99, BE: 0.01 } })
		const build = vi.fn(async () => placeCountry)

		scope.define(PlaceCountryService, { build })

		const first = capturingResolver()
		const second = capturingResolver()

		await using one = createRuntimePipeline({ classifier, resolver: first.resolver }, { parent: scope })
		await using two = createRuntimePipeline({ classifier, resolver: second.resolver }, { parent: scope })

		await one(ADDRESS)
		await two(ADDRESS)

		expect(build).toHaveBeenCalledTimes(1)
		expect(first.seen[0]?.anchorPosterior).toEqual({ FR: 0.99, BE: 0.01 })
		expect(second.seen[0]?.anchorPosterior).toEqual({ FR: 0.99, BE: 0.01 })
	})

	it("leaves a parent's service loaded when the pipeline is disposed", async () => {
		await using scope = new ServiceRegistry()
		const release = vi.fn()

		scope.define(PlaceCountryService, { build: async () => null, release })

		{
			await using pipeline = createRuntimePipeline({ classifier }, { parent: scope })

			await pipeline(ADDRESS)
		}

		expect(release).not.toHaveBeenCalled()
	})

	it("registers each default once on a shared scope, and skips the ones the scope already has", async () => {
		await using scope = new ServiceRegistry()

		registerRuntimePipelineServices(scope)

		const registered = scope.graph().map((service) => service.token.description)

		expect(registered).toEqual(
			expect.arrayContaining(["place-country", "street-evidence", "reverse-geocoder", "resolver-module"])
		)

		registerRuntimePipelineServices(scope)

		expect(scope.graph()).toHaveLength(registered.length)
	})
})

describe("queryShapeMask with computeQueryShape", () => {
	const fixedCases: ReadonlyArray<readonly [string, string]> = [
		["18 Route du Pendedis, 48160 Saint-Martin-de-Boubaux", "99 A+ , 99999 A+"],
		["Konrad-Zuse-Straße 10, 02977 Hoyerswerda", "A+ 99 , 99999 A+"],
		["Kārklu iela 17, Rīga, LV-1029", "A+ 99 , A+ , X+"],
		["3004 SCOTT ROAD, OXFORD, OH 45056", "9999 A+ , A+ , A+ 99999"],
	]

	it.each([QueryShapeGeneration.Legacy, QueryShapeGeneration.Postal] as const)(
		"produces the expected masks for fixed inputs under %s generation",
		(generation) => {
			for (const [input, expected] of fixedCases) {
				expect(queryShapeMask(computeQueryShape(input, generation)), input).toBe(expected)
			}
		}
	)
})

describe("createRuntimePipeline: runtime mask profile", () => {
	it("records parsed masks without altering pipeline output", async () => {
		const profile = new MaskProfile()

		await using withoutProfile = createRuntimePipeline({
			classifier,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
		})

		await using withProfile = createRuntimePipeline({
			classifier,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			profile,
		})

		const baseline = await withoutProfile(ADDRESS)
		const profiled = await withProfile(ADDRESS)

		expect(profiled.tree).toEqual(baseline.tree)
		expect(profiled.queryShape).toEqual(baseline.queryShape)
		expect(profiled.kind).toEqual(baseline.kind)
		expect(profiled.path).toBe(baseline.path)

		const snap = profile.snapshot()

		expect(snap.rows).toBe(1)
		expect(snap.evictedRows).toBe(0)
		expect(snap.entries[0]?.mask).toBe("99 A+ , 99999 A+")
		expect(snap.entries[0]?.labelSequences).toEqual([{ sequence: "street", rows: 1 }])
	})
})
