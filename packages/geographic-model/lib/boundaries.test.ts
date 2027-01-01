// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The two constraints the boundary record (`docs/superpowers/specs/2026-08-26-geographic-model-boundaries.md`)
 *   hands this package that are checkable before any ontology record exists.
 *
 *   Both are written to keep failing on a violation as the package grows, rather than
 *   to describe today's empty state: the first reads `@mailwoman/core`'s manifest,
 *   so it answers the same question after the schema and the compiler land.
 *   The second reads whatever the public entry point exports, so a later ordering
 *   API trips it on the commit that adds it.
 */

import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { describe, expect, it } from "vitest"

import * as geographicModel from "#index"

/**
 * Name fragments that would announce ranking policy on the public surface.
 *
 * Matched case-insensitively against every exported binding, so `rankBy`, `categoryWeight`,
 * and `POI_BOOSTS` all read as violations of the same rule.
 */
const RANKING_POLICY_FRAGMENTS = ["boost", "penalt", "weight", "rank", "score", "prioriti", "ordering"]

describe("the geographic model's recorded dependency direction", () => {
	it("keeps @mailwoman/core free of a dependency on @mailwoman/geographic-model", async () => {
		const core = await readPackageJSON(import.meta.url, "@mailwoman/core")

		// Name the manifest that the test read.
		// Without this, a specifier that resolved somewhere else would report zero declarations —
		// the absence this test exists to distinguish from a real one.
		expect(core.name).toBe("@mailwoman/core")

		const declaring = (
			[
				["dependencies", core.dependencies],
				["devDependencies", core.devDependencies],
				["optionalDependencies", core.optionalDependencies],
				["peerDependencies", core.peerDependencies],
			] as const
		)
			.filter(([, field]) => field && "@mailwoman/geographic-model" in field)
			.map(([name]) => name)

		// Core ships the pipeline interface and its reference data to every consumer,
		// so a world-semantics dependency there's one every drop-in API inherits.
		// A reversed direction amends the boundary record.
		// It isn't a convenience during implementation.
		expect(declaring).toEqual([])
	})
})

describe("the geographic model's public surface", () => {
	it("exposes no ranking, boost, penalty, or candidate-ordering binding", () => {
		const offenders = Object.keys(geographicModel).filter((name) =>
			RANKING_POLICY_FRAGMENTS.some((fragment) => name.toLowerCase().includes(fragment))
		)

		expect(offenders).toEqual([])
	})
})
