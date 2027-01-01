// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer anchor-lexicon`: build the gazetteer-anchor lexicon (knowledge-ladder rung 3.2).
 *
 *   One generated artifact, built only from codex, consumed by both the Python trainer
 *   (gazetteer_anchor.py) and the TS inference side, so the two matchers cannot drift
 *   (the PLACETYPE_ORDER lesson: dual implementations silently corrupt).
 *
 *   The lexicon maps normalized surface forms → a candidate-tag bitmask: country=1,
 *   region=2, po_box=4, cedex=8, homograph=16 (set iff country∩region by construction).
 *   Two entry maps with different match rules (encoded as data so both consumers share them):
 *
 *   - `entries`: case-insensitive, keyed lowercase ("georgia", "costa rica", "timor-leste").
 *   - `code_entries`: exact-uppercase only ("CA", "GA", "IN", "USA"), because
 *     "in"/"ca" as common lowercase words would fire everywhere.
 *     Country/region surfaces ≤3 alphabetic chars land here. po_box/cedex designators
 *     stay case-insensitive regardless of length ("Box 17" is titlecase).
 *
 *   The anchor supplies membership clues.
 *   The model decides every tag (model-first, see docs/engineering/reference/closed-vocab-fields-model-first.mdx).
 *
 *   A "Box" hit inside "Box Canyon Rd" is fine: the homograph/contrast training
 *   teaches the model to read context.
 *
 *   Output: data/gazetteer/anchor-lexicon-v1.json (small, committed, provenance-tracked).
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { Box, Text } from "ink"
import { dirname } from "path-ts"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask } from "#cli-kit"

/**
 * Homographs printed before the list is truncated.
 */
const MAX_LISTED_HOMOGRAPHS = 12

/**
 * Letters at or below which a token reads as an abbreviation rather than a word.
 */
const MAX_ABBREVIATION_LETTERS = 3

const BIT = { country: 1, region: 2, po_box: 4, cedex: 8, homograph: 16 }
const SLOTS = ["country", "region", "po_box", "cedex", "homograph"]

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "anchor-lexicon",
	description: "Build the shared anchor lexicon",
	options: {
		out: {
			type: "string",
			description: "Output path. Default <repo>/data/gazetteer/anchor-lexicon-v1.json",
			deprecatedName: "output",
		},
	},
} as const satisfies CommandSpec

/**
 * Short alphabetic code (≤3 letters once punctuation is dropped) → exact-uppercase matching.
 */
const isShortCode = (s: string): boolean => {
	const letters = s.replaceAll(/[^\p{L}]/gu, "")

	return letters.length > 0 && letters.length <= MAX_ABBREVIATION_LETTERS && /^[\p{L}.\s]+$/u.test(s)
}

const GazetteerAnchorLexicon: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			codex: { wordNorm, wordNormLower },
			country: { COUNTRY_LOOKUP },
			us: { US_PO_BOX_DESIGNATORS, US_STATE_ABBREVIATIONS, US_STATE_BY_ABBREVIATION },
			paths: { repoRootPathBuilder },
		} = await allKeyed({
			codex: import("@mailwoman/codex"),
			country: import("@mailwoman/codex/country"),
			us: import("@mailwoman/codex/us"),
			paths: import("@mailwoman/platform-node/paths"),
		})

		const output = options.out ?? repoRootPathBuilder("data", "gazetteer", "anchor-lexicon-v1.json")

		// surface → bits, split across the two match-rule maps.
		const entries = new Map<string, number>() // lowercase key
		const codeEntries = new Map<string, number>() // exact-uppercase key
		let maxNgram = 1

		const add = (surface: string, bit: number): void => {
			const s = surface.trim()

			if (!s) return

			if ((bit === BIT.country || bit === BIT.region) && isShortCode(s)) {
				const key = wordNorm(s).toUpperCase()

				if (key) {
					codeEntries.set(key, (codeEntries.get(key) ?? 0) | bit)
				}

				return
			}

			const key = wordNormLower(s)

			if (!key) return
			maxNgram = Math.max(maxNgram, key.split(" ").length)
			entries.set(key, (entries.get(key) ?? 0) | bit)
		}

		// COUNTRY_LOOKUP already aggregates canonical names + alpha-2 + alpha-3 +
		// curated surface forms (lowercase-keyed).
		// Consume it directly so this builder cannot drift from codex.
		for (const surface of COUNTRY_LOOKUP.keys()) {
			add(surface, BIT.country)
		}

		for (const name of Object.values(US_STATE_BY_ABBREVIATION)) {
			add(name, BIT.region)
		}

		for (const abbrev of US_STATE_ABBREVIATIONS) {
			add(abbrev, BIT.region)
		}

		// po_box designators stay case-insensitive even when short ("Box 17" is titlecase).
		for (const d of US_PO_BOX_DESIGNATORS) {
			const key = wordNormLower(d)
			maxNgram = Math.max(maxNgram, key.split(" ").length)
			entries.set(key, (entries.get(key) ?? 0) | BIT.po_box)
		}

		entries.set("cedex", (entries.get("cedex") ?? 0) | BIT.cedex)

		for (const map of [entries, codeEntries]) {
			for (const [key, bits] of map) {
				if (bits & BIT.country && bits & BIT.region) {
					// oxlint-disable-next-line oxc/bad-bitwise-operator -- an intended bit-set union rather than a mistyped logical or
					map.set(key, bits | BIT.homograph)
				}
			}
		}

		const homographs = [...entries, ...codeEntries].filter(([, b]) => b & BIT.homograph).map(([k]) => k)

		const lexicon = {
			version: 1,
			generated_by: "mailwoman gazetteer anchor-lexicon (source: @mailwoman/codex)",
			feature_dim: SLOTS.length,
			slots: SLOTS,
			bits: BIT,
			max_ngram: maxNgram,
			rules: {
				word_norm:
					"per whitespace-word: strip leading/trailing chars that are not Unicode letters/digits " +
					"(keep internal: 'timor-leste', 'u.s.a'); rejoin single-spaced. Applied to BOTH entry keys " +
					"and scanned tokens.",
				entries: "case-insensitive; key = word_norm lowercased",
				code_entries:
					"case-SENSITIVE exact: word_norm(token) == key (keys uppercase; the surface must already BE uppercase, so 'in' the word ≠ 'IN' the code). n-gram length 1 only.",
				scan: "longest-first n-gram over whitespace words, left to right, non-overlapping",
			},
			entries: Object.fromEntries([...entries].toSorted(([a], [b]) => a.localeCompare(b))),
			code_entries: Object.fromEntries([...codeEntries].toSorted(([a], [b]) => a.localeCompare(b))),
		}

		await makeDirectories(dirname(output))
		await writeLocalJSONFile(lexicon, output)

		return [
			`${output}`,
			`${entries.size} entries + ${codeEntries.size} code_entries, max_ngram=${maxNgram}`,
			`${homographs.length} homographs: ${homographs.slice(0, MAX_LISTED_HOMOGRAPHS).join(", ")}${homographs.length > MAX_LISTED_HOMOGRAPHS ? ", …" : ""}`,
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		return (
			<Box flexDirection="column">
				{state.result.map((line, i) => (
					<Text key={i} {...(i === 0 ? { color: "green" } : {})}>
						{i === 0 ? "✓ wrote " : "  "}
						{line}
					</Text>
				))}
			</Box>
		)
	}

	return null
}

export default GazetteerAnchorLexicon
