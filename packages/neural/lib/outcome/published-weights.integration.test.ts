// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Verifies the published en-US weights under the outcome runtime
 *   (`docs/engineering/reference/outcome-kinds.mdx`, Compatibility of the graph).
 *
 *   When the card declares an `outcomes` block (12.0.0+), `parse` returns a normalized
 *   distribution over the declared outcome classes and accepts outcome hints without error.
 *   When the card declares no `outcomes` block (pre-12.0.0), the runtime packs no feed,
 *   the tree holds no outcome distribution, and a parse with a hint equals the parse without one.
 */

import { describe, expect, test, vi } from "vitest"

import { NeuralAddressClassifier } from "#classifier"
import { resolveWeights } from "#weights"
import { readOutcomesFromModelCard } from "#weights/channels"

import { MODEL_LOAD_TEST_TIMEOUT_MS, testModelAssets } from "../../test/model-assets.ts"

const haveModel = (await testModelAssets()) !== null
const resolved = haveModel ? await resolveWeights({ locale: "en-US" }) : null
const cardOutcomes = resolved ? await readOutcomesFromModelCard(resolved.modelCardPath ?? null) : null

vi.setConfig({ testTimeout: MODEL_LOAD_TEST_TIMEOUT_MS })

const INPUTS = [
	"Mt. Tabor",
	"Mt. Tabor Park",
	"Mt. Tabor, Portland, Oregon",
	"1600 Amphitheatre Parkway, Mountain View, CA",
]

describe.skipIf(!haveModel)("the published en-US weights under the outcome runtime", () => {
	test.each(INPUTS)("%s obeys the card's declared outcome contract", async (text) => {
		const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
		const plain = await classifier.parse(text)

		if (cardOutcomes) {
			const dist = plain.outcomeDistribution

			expect(dist).toBeDefined()
			expect(dist!.map((entry) => entry.outcome)).toEqual([...cardOutcomes.headClasses])

			const total = dist!.reduce((sum, entry) => sum + entry.probability, 0)

			expect(total).toBeCloseTo(1, 4)

			for (const outcomeHint of ["natural.mountain", "place", "venue", "landmark"]) {
				const hinted = await classifier.parse(text, { outcomeHint })

				expect(hinted.outcomeDistribution).toHaveLength(cardOutcomes.headClasses.length)
			}
		} else {
			expect(plain.outcomeDistribution ?? null).toBeNull()

			for (const outcomeHint of ["natural.mountain", "place", "venue", "landmark"]) {
				expect(await classifier.parse(text, { outcomeHint })).toEqual(plain)
			}
		}
	})
})
