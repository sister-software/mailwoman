// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Verifies that the TypeScript `NeuralAddressClassifier` in pinned core-neural mode
 *   matches the frozen multi-script parity fixture shared with `mailwoman-parse`.
 */

import { decodeAsJSON, walkNodes } from "@mailwoman/core/decoder"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { describe, expect, it, vi } from "vitest"

import { NeuralAddressClassifier, type ParseOpts } from "#classifier"

import { MODEL_LOAD_TEST_TIMEOUT_MS, testModelAssets } from "../test/model-assets.ts"

interface ParityFixture {
	model_version: string
	cases: Array<{
		id: string
		input: string
		locale: string | null
		outcome_hint: string | null
		normalized_text: string
		tokens: Array<{ text: string; label: string }>
		spans: Array<{ tag: string; value: string }>
		components: Record<string, string>
		locale_country: string | null
	}>
}

const PINNED_PARITY_OPTS: ParseOpts = {
	caseNormalization: "title-case",
	spanProposer: "none",
	addressSystemConventions: "off",
	postcodeRepair: false,
	fst: null,
	placetypePair: "off",
}

const fixturePath = resolvePackagePath(
	"@mailwoman/neural",
	"crates",
	"mailwoman-parse",
	"tests",
	"fixtures",
	"parity-v1010.json"
)

const fixture = await readLocalJSONFile<ParityFixture>(fixturePath)
const assets = await testModelAssets()

vi.setConfig({ testTimeout: MODEL_LOAD_TEST_TIMEOUT_MS })

let load: Promise<NeuralAddressClassifier> | null = null

function classifier(): Promise<NeuralAddressClassifier> {
	load ??= NeuralAddressClassifier.loadFromWeights({ locale: "en-us" })

	return load
}

describe("mailwoman-parse cross-runtime parity fixture", () => {
	it("covers at least 20 multi-script reference addresses", () => {
		expect(fixture.cases.length).toBeGreaterThanOrEqual(20)
		expect(fixture.model_version).toBe("14.0.0")
	})

	describe.skipIf(!assets)("pinned TypeScript NeuralAddressClassifier parity against v10.1.0 fixture", () => {
		it.each(fixture.cases)("matches frozen token tags and spans on $id", async (entry) => {
			const cls = await classifier()

			if (cls.unfedChannels.length) {
				throw new Error(`Unexpected unfed channels: ${cls.unfedChannels.map((u) => u.channel).join(", ")}`)
			}

			const opts: ParseOpts = {
				...PINNED_PARITY_OPTS,
				...(entry.locale ? { localeHint: entry.locale } : {}),
				...(entry.outcome_hint ? { outcomeHint: entry.outcome_hint } : {}),
			}

			const trace = await cls.traceParse(entry.input, opts)
			const tree = await cls.parse(entry.input, opts)

			const spans = [...walkNodes(tree.roots)]
				.toSorted((a, b) => a.start - b.start)
				.map((n) => ({ tag: n.tag, value: n.value }))

			expect(trace.text).toBe(entry.normalized_text)
			expect(trace.tokens.map((t) => ({ text: t.piece, label: t.label }))).toEqual(entry.tokens)
			expect(spans).toEqual(entry.spans)
			expect(decodeAsJSON(tree)).toEqual(entry.components)
			expect(tree.localeCountry?.country ?? null).toBe(entry.locale_country)
		})
	})
})
