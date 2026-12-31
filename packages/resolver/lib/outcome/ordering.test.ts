// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EMPTY_PLACE_FIELDS, type ResolvedPlace } from "@mailwoman/core/resolver"
import { OutcomeLayer } from "@mailwoman/core/resolver/outcome"
import { describe, expect, it } from "vitest"

import { partitionByOutcome } from "#outcome/ordering"

function place(overrides: Partial<ResolvedPlace> & { id: string; name: string }): ResolvedPlace {
	return {
		...EMPTY_PLACE_FIELDS,
		placetype: "locality",
		score: 1,
		lat: 0,
		lon: 0,
		...overrides,
	}
}

describe("partitionByOutcome", () => {
	it("retains candidates from layers outside LAYER_ORDER when interleaving by sitelinkProminence", () => {
		const ranked: ResolvedPlace[] = [
			place({
				id: "cand-1",
				name: "Candidate Place",
				layer: OutcomeLayer.Candidate,
				sitelinkProminence: 10,
				outcomes: [{ outcome: "place", sources: ["candidate"], contested: false }],
			}),
			place({
				id: "custom-1",
				name: "Custom Layer Place",
				layer: "custom-layer" as OutcomeLayer,
				sitelinkProminence: 50,
				outcomes: [{ outcome: "place", sources: ["custom"], contested: false }],
			}),
			place({
				id: "lm-1",
				name: "Landmark Place",
				layer: OutcomeLayer.Landmarks,
				sitelinkProminence: 25,
				outcomes: [{ outcome: "place", sources: ["landmarks"], contested: false }],
			}),
		]

		const ordered = partitionByOutcome(ranked, { hint: "place", headOrder: null }, null)

		expect(ordered).toHaveLength(ranked.length)
		expect(ordered.every((entry) => entry != null)).toBe(true)
		expect(ordered.map((entry) => entry.id)).toEqual(["custom-1", "lm-1", "cand-1"])
	})
})
