// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reports whether the GB postcode-anchor binary fires on the GB golden board and by
 *   which route, replaying the `collectMatches` shaped recognizer that `parse` uses.
 *
 *   Each register is reported separately.
 *   It reports three failure modes: no shaped span, a span whose key the lookup doesn't include.
 *   The third is a hit through the GB outward fallback.
 *
 *   Usage: node packages/mailwoman/tools/dev-tools/gb/anchor-fire.run.ts --bin <postcode-gb.bin>
 */

import { UK_POSTCODE_PATTERN } from "@mailwoman/codex/gb"
import { anchorLookupFromPostcodes } from "@mailwoman/neural/channels/anchor-inference"
import { collectMatches } from "@mailwoman/neural/labels/postcode"
import { normalizeInputCase } from "@mailwoman/normalize/case"
// `@mailwoman/neural` exports no `./postcode-repair` subpath.
// `collectMatches` is the exact span source `buildAnchorFeatures`'s shaped mode reads.
// `normalizeInputCase` transforms the text before the anchor sees it.
// `parse` applies this transformation by default.
// These must not drift from `parse`, so this repo-local diagnostic imports the same modules.
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { PostcodeBinaryLookup } from "@mailwoman/postcode/binary-resolver"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { JSONSpliterator } from "spliterator"

const GB_INWARD_LENGTH = 3

const { values } = parseArguments({
	options: {
		bin: { type: "string" },
		fixtures: { type: "string", default: "packages/mailwoman/tools/eval-harness/fixtures/gb/os-open-golden.jsonl" },
	},
})

if (!values.bin) throw new Error("--bin <postcode-gb.bin> is required")

const lookup = anchorLookupFromPostcodes(
	new PostcodeBinaryLookup(new Uint8Array(await readLocalBuffer(values.bin))).groups()
)

console.log(`anchorLookupPath ${values.bin}`)
console.log(`anchor lookup keys: ${lookup.size.toLocaleString()}`)

const rows = await JSONSpliterator.fromAsync<{ raw: string; components: Record<string, string> }>(
	values.fixtures!
).toArray()

/**
 * `parse` builds anchors from case-normalized text.
 *
 * Normalization restores postcode casing, so lowercase input still matches
 * the uppercase-only shape patterns.
 * Probe normalized text to match production behavior.
 */
const NORMALIZE_CASE = true

for (const register of ["asis", "lower", "upper"] as const) {
	let fired = 0
	let viaUnit = 0
	let viaOutward = 0
	let noSpan = 0
	let spanMiss = 0
	const missed: string[] = []

	for (const row of rows) {
		const raw = register === "lower" ? row.raw.toLowerCase() : register === "upper" ? row.raw.toUpperCase() : row.raw

		const text = NORMALIZE_CASE ? normalizeInputCase(raw) : raw
		const spans = [...collectMatches(text)]

		if (!spans.length) {
			noSpan++

			continue
		}

		let hit = false

		for (const match of spans) {
			const key = text.slice(match.start, match.end).replaceAll(" ", "").toUpperCase()

			if (lookup.get(key)) {
				hit = true

				viaUnit++

				break
			}

			if (UK_POSTCODE_PATTERN.test(key) && lookup.get(key.slice(0, -GB_INWARD_LENGTH))) {
				hit = true

				viaOutward++

				break
			}
		}

		if (hit) {
			fired++
		} else {
			spanMiss++
			missed.push(text)
		}
	}

	console.log(
		`${register.padEnd(6)} fired ${fired}/${rows.length} (unit ${viaUnit} · outward-fallback ${viaOutward}) · ` +
			`no shaped span ${noSpan} · span-but-no-key ${spanMiss}`
	)

	if (missed.length) {
		console.log(`       span-but-no-key: ${stringifyJSON(missed.slice(0, 6))}`)
	}
}
