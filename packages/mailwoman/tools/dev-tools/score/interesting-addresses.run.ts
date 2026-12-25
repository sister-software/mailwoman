// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Operator interesting-address board (2026-08-09): a focused projection of the
 * permanent gauntlet cases rather than a second answer key.
 *
 * Exact component-span recall for venue-heavy GB addresses and a bilingual JP pair.
 * Reviewed Google normalization lives on each gauntlet row's source/coordinate/note
 * and isn't treated as parser gold.
 *
 * Usage: node packages/mailwoman/tools/dev-tools/score/interesting-addresses.run.ts --country
 * GB --label shipped node packages/mailwoman/tools/dev-tools/score/interesting-addresses.run.ts
 * --country GB --cache-root <candidate> --label candidate
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import { STREET_FAMILY_TAGS } from "@mailwoman/codex/component"
import { groupTuplesByTag } from "@mailwoman/core"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { NeuralAddressClassifier } from "@mailwoman/neural"
import { foldNFKCWhitespace } from "@mailwoman/normalize/fold"

import { createRuntimePipeline } from "#engine/runtime-pipeline"
import { loadRegressionCases } from "#tools/eval-harness/gauntlet/cases/load"
import { evalLocaleForCountry } from "#tools/eval-harness/invariance/parser"

const { values } = parseArguments({
	options: {
		country: { type: "string" },
		"cache-root": { type: "string" },
		label: { type: "string", default: "candidate" },
	},
})

const fixtures = (await loadRegressionCases()).filter(
	(row) => row.id.includes("-interesting-") && (!values.country || row.country === values.country.toUpperCase())
)

if (!fixtures.length) throw new Error(`No fixtures selected${values.country ? ` for country ${values.country}` : ""}.`)

const perTag = new Map<ComponentTag, { hit: number; total: number }>()
let caseHit = 0
const failures: string[] = []

for (const locale of new Set(fixtures.map((row) => evalLocaleForCountry(row.country)))) {
	const classifier = await NeuralAddressClassifier.loadFromWeights({
		locale,
		...(values["cache-root"] ? { cacheRoot: values["cache-root"] } : {}),
	})

	await using pipeline = createRuntimePipeline({ classifier })

	for (const row of fixtures.filter((fixture) => evalLocaleForCountry(fixture.country) === locale)) {
		const result = await pipeline(row.input, { locale })
		const emitted = groupTuplesByTag(result.tree)

		let allHit = true

		for (const [tag, expected] of Object.entries(row.expectComponents ?? {}) as [ComponentTag, string][]) {
			const bucket = perTag.get(tag) ?? { hit: 0, total: 0 }

			bucket.total++
			perTag.set(tag, bucket)

			const actualValues =
				tag === "street" ? STREET_FAMILY_TAGS.flatMap((part) => emitted.get(part) ?? []) : (emitted.get(tag) ?? [])

			const actual = actualValues.join(" ")

			if (foldNFKCWhitespace(actual) === foldNFKCWhitespace(expected)) {
				bucket.hit++
			} else {
				allHit = false
				failures.push(`${row.id}\t${tag}\texpect=${stringifyJSON(expected)}\tgot=${stringifyJSON(actual)}`)
			}
		}

		if (allHit) {
			caseHit++
		}
	}
}

console.log(`\n=== operator interesting addresses · ${values.label} ===`)
console.log(`cases exact: ${caseHit}/${fixtures.length}`)

for (const [tag, score] of [...perTag].toSorted(([a], [b]) => a.localeCompare(b))) {
	console.log(`${tag.padEnd(22)} ${score.hit}/${score.total}`)
}

if (failures.length) {
	console.log("\nfailures:")

	for (const failure of failures) {
		console.log(failure)
	}
}
