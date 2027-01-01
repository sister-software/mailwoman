// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Locale-parity drift guard: `publish.yml` copies en-us's `model.onnx`
 *   into the fr-fr weights package ("one multi-locale model serves both"),
 *   so fr-fr's model-card must declare the same label geometry and ship-config
 *   or the card mis-describes its own weights and `createScorer` throws at load.
 *
 *   This guard fails the moment en-us's labels / components / requires change without fr-fr following.
 *   It is pure JSON with no weights, so it is CI-safe.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { resolveModulePath } from "@mailwoman/platform-node/module/resolvers"
import { describe, expect, test } from "vitest"

/**
 * The subset of the model card this parity guard reads.
 *
 * Deliberately partial — a field is added here only when an assertion below needs it.
 */
interface ModelCard {
	labels: string[]
	components_supported: string[]
	requires?: {
		anchor?: { required?: boolean }
		gazetteer?: { required?: boolean }
		conventions?: { mode?: string }
		suppress_gazetteer_near_postcode?: boolean
		locality_surface?: EvidenceChannel
		street_type?: EvidenceChannel
	}
}

/**
 * One evidence-lexicon channel as a card declares it; `lexicon` names the generation
 * the model trained against and is what arms the mismatch guard, so an undeclared
 * channel silently falls back to a legacy filename with no guard at all.
 */
interface EvidenceChannel {
	required?: boolean
	feature_dim?: number
	slots?: string[]
	lexicon?: string
}

const readCard = async (locale: string) =>
	readLocalJSONFile<ModelCard>(resolveModulePath(`@mailwoman/neural-weights-${locale}/model-card.json`))

const enUs = await readCard("en-us")
const frFr = await readCard("fr-fr")

describe("fr-fr ↔ en-us model-card parity (#721 — fr-fr ships en-us's model via publish.yml cp)", () => {
	test("labels are identical (fr-fr must decode the en-us binary's 33 logits)", () => {
		expect(frFr.labels).toEqual(enUs.labels)
	})

	test("components_supported are identical", () => {
		expect(frFr.components_supported).toEqual(enUs.components_supported)
	})

	test("fr-fr declares the same required channels as en-us (the full ship-config)", () => {
		expect(frFr.requires).toBeDefined()
		expect(frFr.requires!.anchor?.required).toBe(enUs.requires!.anchor?.required)
		expect(frFr.requires!.gazetteer?.required).toBe(enUs.requires!.gazetteer?.required)
		expect(frFr.requires!.conventions?.mode).toBe(enUs.requires!.conventions?.mode)
		expect(frFr.requires!.suppress_gazetteer_near_postcode).toBe(enUs.requires!.suppress_gazetteer_near_postcode)
	})
})

/**
 * Every overlay shares the base `model.onnx` byte-for-byte, so an overlay that declares
 * a `requires` block at all must declare the base's evidence channels within it:
 * a declared block suppresses the graph-inference back-compat path, so a missing channel
 * isn't inferred and `required` defaulting to false means no check fails closed.
 *
 * An overlay with no block is deliberately exempt, because `ProductionScorer`
 * then infers the channels from the ONNX graph and the base supplies the right set.
 */
const OVERLAYS_WITH_CARDS = ["fr-fr", "en-gb", "en-au", "en-nz", "de-de", "es-es", "it-it", "en-in"] as const

/**
 * The channels whose declaration also identifies an artifact generation.
 */
const EVIDENCE_CHANNELS = ["locality_surface", "street_type"] as const

/**
 * Drop the `$`-prefixed annotation keys before comparing, since they contain per-card history
 * and the declaration they annotate is what has to match.
 */
function semanticFields(channel: EvidenceChannel | null): Record<string, unknown> | null {
	if (!channel) return null

	return Object.fromEntries(Object.entries(channel).filter(([k]) => !k.startsWith("$")))
}

describe("overlay ↔ base evidence-channel parity (#1511 class — a declared block must not be a subset)", () => {
	for (const overlay of OVERLAYS_WITH_CARDS) {
		for (const channel of EVIDENCE_CHANNELS) {
			test(`${overlay} declares ${channel} as the base does, or declares no block at all`, async () => {
				const card = await readCard(overlay)
				// A card with no block is exempt by design, so the expected value is the base's
				// declaration only when this weights overlay's card declares a block.
				const expected = card.requires ? semanticFields(enUs.requires![channel] ?? null) : null

				expect(semanticFields(card.requires?.[channel] ?? null)).toEqual(expected)
			})
		}
	}
})
