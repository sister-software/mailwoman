// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests partial last-token completion, complete-token shadowing, per-branch caps,
 *   deduplication and containment chains.
 *   It also tests the robustness interface.
 */

import { describe, expect, it } from "vitest"

import { autocomplete } from "#autocomplete"
import { AncestrieBuilder } from "#builder"
import { Ancestrie } from "#reader"
import type { AncestrieEntry, AncestrieReaderLike } from "#types"

function seal(entries: readonly AncestrieEntry[]): Ancestrie {
	const builder = new AncestrieBuilder()

	for (const entry of entries) {
		builder.add(entry)
	}

	return Ancestrie.from(builder.seal())
}

const CITIES = seal([
	{ tokens: ["new", "york"], id: 1, parentIDs: [], rank: 0.9, payload: { name: "New York" } },
	{ tokens: ["new", "london"], id: 2, parentIDs: [], rank: 0.5, payload: { name: "New London" } },
	{ tokens: ["new", "london"], id: 3, parentIDs: [], rank: 0.4, payload: { name: "New London" } },
	{ tokens: ["san", "francisco"], id: 4, parentIDs: [], rank: 0.8, payload: { name: "San Francisco" } },
	{ tokens: ["chicago"], id: 5, parentIDs: [], rank: 0.85, payload: { name: "Chicago" } },
])

describe("char-level partial completion + BFS (#587 ports)", () => {
	it("completes a PARTIAL last token: 'new yor' → New York", () => {
		const r = autocomplete(CITIES, ["new", "yor"])

		expect(r.suggestions.map((s) => s.id)).toContain(1)
		expect(r.suggestions.find((s) => s.id === 1)!.completionTokens).toEqual(["york"])
		expect(r.suggestions.find((s) => s.id === 1)!.tokens).toEqual(["new", "york"])
	})

	it("completes a single partial token from the root: 'chic' → Chicago", () => {
		const r = autocomplete(CITIES, ["chic"])

		expect(r.suggestions[0]?.id).toBe(5)
	})

	it("a complete-token walk must not SHADOW the partial interpretation", () => {
		// The typed prefix is both a complete edge and a partial of "chicago".
		// The walk must continue past the exact match to keep every longer completion.
		const shadowed = seal([
			{ tokens: ["chic"], id: 10, parentIDs: [], rank: 0.1 },
			{ tokens: ["chicago"], id: 11, parentIDs: [], rank: 0.85 },
			{ tokens: ["chicago", "heights"], id: 12, parentIDs: [], rank: 0.4 },
		])

		const r = autocomplete(shadowed, ["chic"])
		const ids = r.suggestions.map((s) => s.id)

		expect(ids).toContain(10)
		expect(ids).toContain(11)
		expect(r.suggestions[0]?.id).toBe(11)
	})

	it("does not mis-complete: 'san fr' → San Francisco only", () => {
		const r = autocomplete(CITIES, ["san", "fr"])

		expect(r.suggestions.map((s) => s.id)).toEqual([4])
	})

	it("complete-token path is unchanged: 'new york' resolves exactly", () => {
		const r = autocomplete(CITIES, ["new", "york"])

		expect(r.suggestions[0]?.id).toBe(1)
		expect(r.suggestions[0]?.completionTokens).toEqual([])
		expect(r.depth).toBe(2)
	})

	it("BFS reaches multi-token completions past a partial: 'new yor' → New York Mills", () => {
		const mills = seal([
			{ tokens: ["new", "york"], id: 1, parentIDs: [], rank: 0.9 },
			{ tokens: ["new", "york", "mills"], id: 2, parentIDs: [], rank: 0.3 },
		])

		const r = autocomplete(mills, ["new", "yor"])
		const suggestion = r.suggestions.find((s) => s.id === 2)

		expect(suggestion?.completionTokens).toEqual(["york", "mills"])
		expect(suggestion?.tokens).toEqual(["new", "york", "mills"])
	})

	it("best-first expansion visits high-rank subtrees ahead of 100 earlier alphabetical branches", () => {
		// Alphabetical FIFO BFS with maxSuggestions=3 would stall on the 100 "san a..." branches.
		// Best-first expansion visits "san francisco" and "santiago" immediately.
		const entries: AncestrieEntry[] = [
			...Array.from({ length: 100 }, (_, i): AncestrieEntry => ({
				tokens: ["san", `a${String(i).padStart(3, "0")}`],
				id: 1000 + i,
				parentIDs: [],
				rank: 0.1 + i * 0.001,
			})),
			{ tokens: ["san", "francisco"], id: 1, parentIDs: [], rank: 6.5 },
			{ tokens: ["santiago"], id: 2, parentIDs: [], rank: 6.8 },
			{ tokens: ["san", "diego"], id: 3, parentIDs: [], rank: 6.3 },
		]

		const trie = seal(entries)
		const r = autocomplete(trie, ["san"], { maxSuggestions: 3 })

		expect(r.suggestions.map((s) => s.id)).toEqual([2, 1, 3])
	})

	it("a dense branch does not starve a high-rank sibling (#587 per-branch cap)", () => {
		// The per-branch cap keeps a dense low-rank branch from consuming the budget
		// before a high-rank sibling is visited.
		const dense = seal([
			...Array.from({ length: 12 }, (_, i): AncestrieEntry => {
				return { tokens: ["go", "diego"], id: 100 + i, parentIDs: [], rank: 0.1 }
			}),
			{ tokens: ["go", "tham"], id: 200, parentIDs: [], rank: 0.9 },
		])

		const r = autocomplete(dense, ["go"], { maxSuggestions: 3 })

		expect(r.suggestions[0]?.id).toBe(200)
	})
})

describe("dedupe", () => {
	it("off by default: distinct same-surface entries all surface", () => {
		const r = autocomplete(CITIES, ["new", "london"])

		expect(r.suggestions.filter((s) => s.tokens.join(" ") === "new london")).toHaveLength(2)
	})

	it("dedupe: true collapses same-token-path suggestions to the highest-ranked", () => {
		const r = autocomplete(CITIES, ["new", "london"], { dedupe: true })
		const newLondons = r.suggestions.filter((s) => s.tokens.join(" ") === "new london")

		expect(newLondons).toHaveLength(1)
		expect(newLondons[0]?.id).toBe(2)
	})

	it("dedupe accepts a caller-supplied key function", () => {
		const r = autocomplete(CITIES, ["new", "london"], {
			dedupe: (s) => ((s.payload as { name: string }).name ?? "").toLowerCase(),
		})

		expect(r.suggestions.filter((s) => s.id === 2 || s.id === 3)).toHaveLength(1)
	})
})

describe("robustness interface", () => {
	it("empty and whitespace-collapsed queries → no suggestions, depth 0", () => {
		for (const query of [[], [""], ["", ""]] as string[][]) {
			const r = autocomplete(CITIES, query)

			expect(r.suggestions).toEqual([])
			expect(r.depth).toBe(0)
		}
	})

	it("an unmatched prefix → []", () => {
		expect(autocomplete(CITIES, ["xyz"]).suggestions).toEqual([])
	})

	it("a partial last token matching no continuation → [] (not a wrong completion)", () => {
		expect(autocomplete(CITIES, ["new", "zzz"]).suggestions).toEqual([])
	})

	it("respects maxSuggestions", () => {
		const r = autocomplete(CITIES, ["new"], { maxSuggestions: 1 })

		expect(r.suggestions).toHaveLength(1)
	})

	it("completes a single-character query from the root", () => {
		const r = autocomplete(CITIES, ["n"])

		expect(r.suggestions.length).toBeGreaterThan(0)
		expect(r.suggestions.every((s) => s.tokens[0] === "new")).toBe(true)
	})
})

describe("the normalizeToken boundary", () => {
	it("the same normalizer on both sides makes cased queries meet folded entries", () => {
		const fold = (token: string) => token.normalize("NFKC").toLowerCase()
		const builder = new AncestrieBuilder({ normalizeToken: fold })
		builder.add({ tokens: ["New", "York"], id: 1, parentIDs: [], rank: 0.9 })
		const trie = Ancestrie.from(builder.seal())

		expect(autocomplete(trie, ["NEW", "YOR"], { normalizeToken: fold }).suggestions.map((s) => s.id)).toEqual([1])
		// The normalization boundary is the caller's interface, so both sides need the same normalizer.
		expect(autocomplete(trie, ["NEW", "YOR"]).suggestions).toEqual([])
	})
})

describe("New-York-style fixture: same surface, different entries, chains attached", () => {
	const nyTrie = seal([
		{ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.95 },
		{ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.7, payload: { kind: "region" } },
		{ tokens: ["new", "york"], id: 21, parentIDs: [10], rank: 0.4, payload: { kind: "county" } },
		{ tokens: ["new", "york"], id: 11, parentIDs: [21], rank: 0.9, payload: { kind: "locality" } },
		{ tokens: ["nyc"], id: 11, parentIDs: [21], rank: 0.9, payload: { kind: "locality" } },
	])

	it("an exact walk surfaces all three same-surface entries, rank-descending", () => {
		const r = autocomplete(nyTrie, ["new", "york"])
		const exact = r.suggestions.filter((s) => s.completionTokens.length === 0)

		expect(exact.map((s) => s.id)).toEqual([11, 10, 21])
	})

	it("dedupe: true keeps only the city — the highest-ranked at that surface", () => {
		const r = autocomplete(nyTrie, ["new", "york"], { dedupe: true })
		const exact = r.suggestions.filter((s) => s.completionTokens.length === 0)

		expect(exact.map((s) => s.id)).toEqual([11])
	})

	it("every suggestion carries its containment chain, nearest parent first", () => {
		const r = autocomplete(nyTrie, ["new", "yor"])
		const city = r.suggestions.find((s) => s.id === 11)!
		const county = r.suggestions.find((s) => s.id === 21)!

		expect(city.chain).toEqual([21, 10, 100])
		expect(county.chain).toEqual([10, 100])
		expect(city.parentIDs).toEqual([21])
	})

	it("the alias surface reaches the same entry with the same chain", () => {
		const r = autocomplete(nyTrie, ["nyc"])
		const city = r.suggestions.find((s) => s.id === 11)!

		expect(city.tokens).toEqual(["nyc"])
		expect(city.chain).toEqual([21, 10, 100])
		expect(city.payload).toEqual({ kind: "locality" })
	})

	it("chains agree with the interval answers", () => {
		expect(nyTrie.contains(100, 11)).toBe(true)
		expect(nyTrie.contains(10, 11)).toBe(true)
		expect(nyTrie.contains(11, 10)).toBe(false)
		expect(nyTrie.descendantsOf(10)).toEqual([21, 11])
	})

	it("uses continuationsWithPrefix on the partial-token state and falls back to continuations when omitted", () => {
		let rootFullScans = 0
		let prefixScans = 0

		const withPrefix: AncestrieReaderLike = {
			walk: (tokens) => CITIES.walk(tokens),
			continuations: (stateID) => {
				if (stateID === 0) {
					rootFullScans++
				}

				return CITIES.continuations(stateID)
			},
			continuationsWithPrefix: (stateID, prefix) => {
				prefixScans++

				return CITIES.continuationsWithPrefix(stateID, prefix)
			},
			entriesAt: (stateID, limit) => CITIES.entriesAt(stateID, limit),
			ancestorsOf: (id) => CITIES.ancestorsOf(id),
		}

		const withoutPrefix: AncestrieReaderLike = {
			walk: (tokens) => CITIES.walk(tokens),
			continuations: (stateID) => CITIES.continuations(stateID),
			entriesAt: (stateID, limit) => CITIES.entriesAt(stateID, limit),
			ancestorsOf: (id) => CITIES.ancestorsOf(id),
		}

		const fastResult = autocomplete(withPrefix, ["chic"])
		const fallbackResult = autocomplete(withoutPrefix, ["chic"])

		expect(prefixScans).toBe(1)
		expect(rootFullScans).toBe(0)
		expect(fastResult).toEqual(fallbackResult)
	})
})
