// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Per-parse selections of the span proposer, placetype census and address-system
 *   conventions, asserted through the parse trace with a stub runner.
 */

import { describe, expect, it } from "vitest"

import { NeuralAddressClassifier, type NeuralAddressClassifierConfig, type NeuralRunner } from "#classifier"
import { DEFAULT_BYTE_WINDOW } from "#input/byte-units"
import { STAGE2_BIO_LABELS } from "#labels"

const TEXT = "Apt 4B, 12 Main Street, Springfield"
const byteStem = { byteWindow: DEFAULT_BYTE_WINDOW, maxLength: 128 }

const runner: NeuralRunner = {
	async inferByteStem(units) {
		return {
			logits: units.map(() => STAGE2_BIO_LABELS.map(() => 0)),
			numLabels: STAGE2_BIO_LABELS.length,
			localeLogits: null,
			addressSystemLogits: null,
			spanScores: null,
			maxSpan: null,
		}
	},
}

function classifierWith(config: Partial<NeuralAddressClassifierConfig> = {}): NeuralAddressClassifier {
	return new NeuralAddressClassifier({ byteStem, runner, ...config })
}

async function proposerApplied(
	classifier: NeuralAddressClassifier,
	spanProposer?: NonNullable<Parameters<NeuralAddressClassifier["traceParse"]>[1]>["spanProposer"]
): Promise<boolean> {
	const trace = await classifier.traceParse(TEXT, spanProposer ? { spanProposer } : {})

	return trace.priors.find((prior) => prior.kind === "spanProposer")?.applied ?? false
}

describe("span proposer selection", () => {
	it("runs the default proposer when neither the config nor the parse chooses", async () => {
		await expect(proposerApplied(classifierWith())).resolves.toBe(true)
	})

	it("inherits a config that disabled the proposer", async () => {
		const classifier = classifierWith({ spanProposer: "none" })

		await expect(proposerApplied(classifier)).resolves.toBe(false)
		await expect(proposerApplied(classifier, "inherit")).resolves.toBe(false)
	})

	it('re-enables the default proposer per parse with "auto"', async () => {
		await expect(proposerApplied(classifierWith({ spanProposer: "none" }), "auto")).resolves.toBe(true)
	})

	it('disables the proposer per parse with "none"', async () => {
		await expect(proposerApplied(classifierWith(), "none")).resolves.toBe(false)
	})
})

describe("address-system conventions selection", () => {
	it("defaults to off and inherits the config", async () => {
		expect((await classifierWith().traceParse(TEXT)).systemSource).toBe("off")
		expect((await classifierWith({ addressSystemConventions: "us" }).traceParse(TEXT)).systemSource).toBe("pinned")
	})

	it("lets a parse turn configured conventions off", async () => {
		const classifier = classifierWith({ addressSystemConventions: "us" })

		expect((await classifier.traceParse(TEXT, { addressSystemConventions: "off" })).systemSource).toBe("off")
	})
})
