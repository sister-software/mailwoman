// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Regenerate the fixture that the ModelVisualizer Storybook entry and its test read: one real
 *   `NeuralParseTrace` from the locally-resolved en-us weights (`@mailwoman/neural-weights-en-us`).
 *
 *   Committed so docs CI never needs a model download.
 *   Re-run after any trace-schema change or weights bump:
 *
 *       mailwoman dev generate trace-fixture ["custom address"]
 *
 *   note: on machines without the anchor lookup ($MAILWOMAN_DATA_ROOT), loadFromWeights warns
 *   and the trace's `anchor` channel is absent — the component's "channel not fed" state.
 *   The deployed demo feeds anchor from postcode-<cc>.bin, so regenerate on a lab
 *   box for a fully-fed fixture when that state matters.
 */

import { NeuralAddressClassifier } from "@mailwoman/neural"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPathBuilder } from "@mailwoman/platform-node/paths"
import { PathBuilder, dirname } from "path-ts"

const DEFAULT_OUT = repoRootPathBuilder(
	"docs",
	"src",
	"components",
	"ModelVisualizer",
	"fixtures",
	"white-house.trace.json"
)

const DEFAULT_TEXT = "1600 Pennsylvania Ave NW, Washington, DC 20500"

/**
 * Options for {@linkcode generateTraceFixture}.
 */
export interface GenerateTraceFixtureOptions {
	/**
	 * Address to trace.
	 *
	 * @defaultValue the White House.
	 */
	text?: string
	/**
	 * Output path override.
	 *
	 * @defaultValue the committed ModelVisualizer fixture.
	 */
	out?: string
}

/**
 * Summary returned by {@linkcode generateTraceFixture}.
 */
export interface GenerateTraceFixtureSummary {
	outPath: PathBuilder
	pieces: number
	labels: number
}

/**
 * Trace one address through the en-us weights and write the committed fixture JSON.
 */
export async function generateTraceFixture(
	options: GenerateTraceFixtureOptions = {},
	report?: (line: string) => void
): Promise<GenerateTraceFixtureSummary> {
	const outPath = PathBuilder.from(options.out ?? DEFAULT_OUT)
	const text = options.text ?? DEFAULT_TEXT
	const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-us" })
	const trace = await classifier.traceParse(text, { addressSystemConventions: "auto" })

	await makeDirectories(dirname(outPath))

	await writeLocalJSONFile(trace, outPath)

	report?.(`wrote ${outPath} (${trace.pieces.length} pieces, ${trace.labels.length} labels)`)

	return { outPath, pieces: trace.pieces.length, labels: trace.labels.length }
}
