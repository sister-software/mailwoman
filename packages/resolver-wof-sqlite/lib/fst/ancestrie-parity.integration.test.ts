// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Parity pin for the ancestrie migration.
 *
 * `legacyAutocomplete` below is the frozen pre-migration implementation,
 * kept verbatim as the reference the shipped adapter is measured against.
 * A deliberate behavior change in ancestrie's `autocomplete` fails this suite
 * and must be re-ratified by updating the frozen copy in the same commit.
 */

import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, it } from "vitest"

import type { AutocompleteOpts, AutocompleteResult, AutocompleteSuggestion, PlaceEntry, PlacetypeID } from "#fst"
import { autocomplete, peekFSTStampFields, FSTMatcher, normalizeTokens, deserializeFST, serializeFST } from "#fst"
import { FST_FORMAT_VERSION, VERSION_ID_TABLE } from "#fst/format"
import { wofDatabasePath } from "#paths"

interface BfsItem {
	stateID: number
	depth: number
	tokens: string[]
	base: number
}

const PER_BRANCH = 4

function topByReferential(entries: readonly PlaceEntry[], k: number): PlaceEntry[] {
	if (entries.length <= k) return [...entries]

	return [...entries].toSorted((a, b) => b.referential - a.referential).slice(0, k)
}

function legacyAutocomplete(fst: FSTMatcher, query: string, opts: AutocompleteOpts = {}): AutocompleteResult {
	const maxSuggestions = opts.maxSuggestions ?? 10
	const maxExpansionDepth = opts.maxExpansionDepth ?? 2
	const normalizedTokens = normalizeTokens(query)

	if (!normalizedTokens.length) {
		return { query, normalizedTokens: [], depth: 0, suggestions: [] }
	}

	const seen = new Map<number, AutocompleteSuggestion>()
	const queue: BfsItem[] = []

	const match = fst.walk(normalizedTokens)
	const complete = normalizedTokens.slice(0, -1)
	const partial = normalizedTokens.at(-1)!
	const prefixState = !complete.length ? 0 : (fst.walk(complete)?.stateID ?? undefined)

	if (!match && typeof prefixState !== "number") {
		return { query, normalizedTokens, depth: 0, suggestions: [] }
	}

	const depth = match?.depth ?? complete.length

	if (match) {
		for (const entry of fst.accepting(match.stateID)) {
			addSuggestion(seen, entry, match.depth, [])
		}

		for (const cont of fst.continuations(match.stateID)) {
			queue.push({ stateID: cont.targetState, depth: 1, tokens: [cont.token], base: match.depth })
		}
	}

	if (typeof prefixState === "number") {
		for (const cont of fst.continuations(prefixState)) {
			if (cont.token === partial || !cont.token.startsWith(partial)) continue

			for (const entry of topByReferential(fst.accepting(cont.targetState), PER_BRANCH)) {
				addSuggestion(seen, entry, complete.length + 1, [cont.token])
			}

			queue.push({ stateID: cont.targetState, depth: 1, tokens: [cont.token], base: complete.length })
		}
	}

	while (queue.length && seen.size < maxSuggestions * 4) {
		const item = queue.shift()!

		if (item.depth > maxExpansionDepth) continue

		for (const entry of topByReferential(fst.accepting(item.stateID), PER_BRANCH)) {
			addSuggestion(seen, entry, item.base + item.depth, item.tokens)
		}

		if (item.depth < maxExpansionDepth) {
			for (const cont of fst.continuations(item.stateID)) {
				queue.push({
					stateID: cont.targetState,
					depth: item.depth + 1,
					tokens: [...item.tokens, cont.token],
					base: item.base,
				})
			}
		}
	}

	let suggestions = [...seen.values()].toSorted((a, b) => b.referential - a.referential)

	if (opts.dedupeByName) {
		suggestions = legacyDedupeByName(suggestions)
	}

	return { query, normalizedTokens, depth, suggestions: suggestions.slice(0, maxSuggestions) }
}

function addSuggestion(
	seen: Map<number, AutocompleteSuggestion>,
	entry: PlaceEntry,
	matchDepth: number,
	completionTokens: string[]
): void {
	const existing = seen.get(entry.wofID)

	if (existing && existing.matchDepth <= matchDepth) return

	seen.set(entry.wofID, {
		name: entry.name,
		placetype: entry.placetype,
		referential: entry.referential,
		encyclopedic: entry.encyclopedic,
		wofID: entry.wofID,
		parentChain: entry.parentChain,
		matchDepth,
		completionTokens: [...completionTokens],
	})
}

function legacyDedupeByName(suggestions: AutocompleteSuggestion[]): AutocompleteSuggestion[] {
	const seenNames = new Set<string>()
	const out: AutocompleteSuggestion[] = []

	for (const s of suggestions) {
		const key = s.name.toLowerCase()

		if (seenNames.has(key)) continue
		seenNames.add(key)
		out.push(s)
	}

	return out
}

/**
 * Option sets every query runs under.
 */
const OPTION_SETS: readonly AutocompleteOpts[] = [
	{},
	{ dedupeByName: true },
	{ maxSuggestions: 3 },
	{ maxExpansionDepth: 1 },
	{ maxSuggestions: 25, dedupeByName: true },
]

function expectParity(matcher: FSTMatcher, queries: readonly string[]): void {
	for (const query of queries) {
		for (const opts of OPTION_SETS) {
			const legacy = legacyAutocomplete(matcher, query, opts)
			const migrated = autocomplete(matcher, query, opts)

			expect(migrated, `query ${stringifyJSON(query)} opts ${stringifyJSON(opts)}`).toStrictEqual(legacy)
		}
	}
}

describe("fst-autocomplete ↔ ancestrie parity — synthetic", () => {
	const place = (
		wofID: number,
		name: string,
		placetype: PlacetypeID,
		referential: number,
		extra: Partial<PlaceEntry> = {}
	): PlaceEntry => ({
		wofID,
		name,
		placetype,
		referential,
		parentChain: [],
		lat: referential * 10,
		lon: -referential * 10,
		encyclopedic: null,
		crossCountryBranches: null,
		...extra,
	})

	// Synthetic trie: new, san, chic, chicago, springfield.
	// The behavior matrix covers a referential tie and a state denser than PER_BRANCH.
	// It covers an encyclopedic score that's present or absent, crossCountryBranches,
	// a deep parent chain and one wofID reachable at several depths.
	// It also covers an edge that's both complete and a prefix.
	const nodesMatcher = deserializeThroughBytes([
		{
			edges: new Map([
				["new", 1],
				["san", 4],
				["chic", 6],
				["chicago", 7],
				["springfield", 9],
			]),
			places: [],
		},
		{
			edges: new Map([
				["york", 2],
				["london", 3],
			]),
			places: [],
		},
		{
			edges: new Map(),
			places: [
				place(1, "New York", "locality", 0.9, {
					encyclopedic: 0.75,
					crossCountryBranches: 3,
					parentChain: [11, 12, 13, 14],
				}),
				place(2, "New York", "region", 0.9, { crossCountryBranches: 3, parentChain: [13, 14] }),
			],
		},
		{
			edges: new Map(),
			places: [place(5, "New London", "locality", 0.5), place(6, "New London", "county", 0.5)],
		},
		{ edges: new Map([["francisco", 5]]), places: [] },
		{ edges: new Map(), places: [place(4, "San Francisco", "locality", 0.8, { encyclopedic: 0.6 })] },
		{ edges: new Map([["chi", 8]]), places: [place(10, "Chic", "locality", 0.1)] },
		{ edges: new Map(), places: [place(11, "Chicago", "locality", 0.85, { parentChain: [21, 22] })] },
		{ edges: new Map(), places: [place(4, "San Francisco", "locality", 0.8, { encyclopedic: 0.6 })] },
		{
			edges: new Map(),
			places: [
				place(30, "Springfield", "locality", 0.31),
				place(31, "Springfield", "locality", 0.37),
				place(32, "Springfield", "locality", 0.33),
				place(33, "Springfield", "locality", 0.37),
				place(34, "Springfield", "locality", 0.3),
				place(35, "Springfield", "county", 0.35),
			],
		},
	])

	const QUERIES = [
		"",
		"new",
		"new york",
		"new yor",
		"new london",
		"ne",
		"san",
		"san fr",
		"san francisco",
		"chic",
		"chicago",
		"chic chi",
		"springfield",
		"springfiel",
		"xyzzy",
		"new xyzzy",
		"NEW  YORK.",
	] as const

	it("every query × option set answers identically", () => {
		expectParity(nodesMatcher, QUERIES)
	})
})

/**
 * Round the synthetic trie through the real serializer so parity is measured on the entries
 * the bytes deliver (f32 referential, flag-restricted encyclopedic and ambiguity reads).
 */
function deserializeThroughBytes(nodes: ConstructorParameters<typeof FSTMatcher>[0]): FSTMatcher {
	return deserializeFST(serializeFST(new FSTMatcher(nodes)))
}

/**
 * Locale surfaces the test pins by name beyond the derived battery.
 *
 * They include high-traffic capitals and multi-token or partial shapes.
 * For Spanish, they include the Portopetro pair from the promotion battery.
 */
const CURATED_QUERIES: Record<string, readonly string[]> = {
	"en-gb": ["london", "birming", "st margarets hope", "manchester", "newcastle upon", "isle of"],
	"es-es": ["madrid", "barcel", "illes balears", "portopetro", "san sebastian", "donostia"],
	"it-it": ["roma", "milano", "napo", "reggio di", "citta di"],
}

for (const locale of ["en-gb", "es-es", "it-it"]) {
	const artifactPath = wofDatabasePath("fst-per-locale", `fst-${locale}.bin`)
	const present = await pathExists(artifactPath)

	describe.skipIf(!present)(`fst-autocomplete ↔ ancestrie parity — shipped ${locale}`, () => {
		it("answers identically across the derived + curated battery", async () => {
			const stamp = await peekFSTStampFields(artifactPath)

			// Full-layout artifacts from v6 (id table) through the current format version store the exact place schema.
			expect(stamp?.formatVersion).toBeGreaterThanOrEqual(VERSION_ID_TABLE)
			expect(stamp?.formatVersion).toBeLessThanOrEqual(FST_FORMAT_VERSION)

			const matcher = deserializeFST(await readLocalBuffer(artifactPath))

			// The deterministic derived battery takes the artifact's first dozen sorted root tokens.
			// For each token it tests a bare query and a two-token walk through the first continuation.
			// It also tests a partial prefix.
			const rootTokens = matcher
				.continuations(0)
				.map((c) => c.token)
				.toSorted()
				.slice(0, 12)

			const derived: string[] = []

			for (const token of rootTokens) {
				derived.push(token, token.slice(0, Math.max(1, token.length - 2)))
				const state = matcher.walk([token])

				if (state) {
					const [first] = matcher.continuations(state.stateID)

					if (first) {
						derived.push(`${token} ${first.token}`, `${token} ${first.token.slice(0, 1)}`)
					}
				}
			}

			expectParity(matcher, [...derived, ...(CURATED_QUERIES[locale] ?? [])])
		})
	})
}
