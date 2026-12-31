// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Autocomplete over a sealed ancestrie using prefix walk and best-first expansion.
 *
 * It falls back to BFS when a reader exposes no subtree max-rank.
 *
 * Both interpretations of the last token run because it can match a full edge and a prefix.
 */

import type {
	AncestrieContinuation,
	AncestrieReaderLike,
	AncestrieRecord,
	AncestrieSuggestion,
	AutocompleteOptions,
	AutocompleteResult,
	JSONValue,
} from "#types"

const DEFAULT_MAX_SUGGESTIONS = 10

const DEFAULT_MAX_EXPANSION_DEPTH = 2

/**
 * Default max entries collected per expanded state, so one dense state cannot starve a sibling.
 */
const DEFAULT_PER_BRANCH_LIMIT = 4

/**
 * The expansion stops once `maxSuggestions ×` this value in candidates are collected,
 * enough surplus for the final sort and dedupe without exhausting a wide trie.
 */
const SUGGESTION_BUDGET_FACTOR = 4

interface ExpansionItem {
	stateID: number
	depth: number
	tokens: string[]
	/**
	 * Maximum rank reachable in this state's subtree when reported by the reader,
	 * or `null` when absent (v1/v2 artifacts or custom readers).
	 */
	maxSubtreeRank: number | null
	/**
	 * Monotonic insertion sequence so equal-rank or unranked items keep deterministic FIFO order.
	 */
	order: number

	/**
	 * Absolute token depth where the item's expansion started.
	 *
	 * The two seeding interpretations place that depth one token apart.
	 */
	base: number
}

function compareExpansionItems(a: ExpansionItem, b: ExpansionItem): number {
	const aHas = a.maxSubtreeRank !== null
	const bHas = b.maxSubtreeRank !== null

	if (aHas && bHas) {
		if (a.maxSubtreeRank !== b.maxSubtreeRank) {
			return b.maxSubtreeRank! - a.maxSubtreeRank!
		}
	} else if (aHas !== bHas) {
		return aHas ? -1 : 1
	}

	if (a.depth !== b.depth) return a.depth - b.depth

	return a.order - b.order
}

/**
 * Binary min-heap ordered by {@link compareExpansionItems} so the highest-ranked
 * continuation always pops first in O(log n).
 */
class ExpansionHeap {
	readonly #items: ExpansionItem[] = []

	get size(): number {
		return this.#items.length
	}

	push(item: ExpansionItem): void {
		const items = this.#items
		let index = items.length

		items.push(item)

		while (index > 0) {
			const parent = (index - 1) >>> 1

			if (compareExpansionItems(items[index]!, items[parent]!) >= 0) break

			const tmp = items[parent]!

			items[parent] = items[index]!
			items[index] = tmp
			index = parent
		}
	}

	pop(): ExpansionItem | undefined {
		const items = this.#items

		if (!items.length) return undefined

		const top = items[0]!
		const last = items.pop()!

		if (items.length) {
			items[0] = last
			let index = 0
			const length = items.length

			while (true) {
				const left = index * 2 + 1
				const right = left + 1
				let best = index

				if (left < length && compareExpansionItems(items[left]!, items[best]!) < 0) {
					best = left
				}

				if (right < length && compareExpansionItems(items[right]!, items[best]!) < 0) {
					best = right
				}

				if (best === index) break

				const tmp = items[index]!

				items[index] = items[best]!
				items[best] = tmp
				index = best
			}
		}

		return top
	}
}

function sortContinuationsBestFirst(continuations: readonly AncestrieContinuation[]): AncestrieContinuation[] {
	if (continuations.length <= 1) return [...continuations]

	const hasAnyRank = continuations.some((cont) => typeof cont.maxSubtreeRank === "number")

	if (!hasAnyRank) return [...continuations]

	return continuations.toSorted((a, b) => {
		const ra = a.maxSubtreeRank ?? Number.NEGATIVE_INFINITY
		const rb = b.maxSubtreeRank ?? Number.NEGATIVE_INFINITY

		return rb - ra || a.token.localeCompare(b.token)
	})
}

/**
 * Autocomplete from the current token prefix, returning suggestions in rank-descending order.
 */
export function autocomplete<TPayload = Uint8Array | JSONValue>(
	trie: AncestrieReaderLike<TPayload>,
	tokens: readonly string[],
	options: AutocompleteOptions<TPayload> = {}
): AutocompleteResult<TPayload> {
	const maxSuggestions = options.maxSuggestions ?? DEFAULT_MAX_SUGGESTIONS
	const maxExpansionDepth = options.maxExpansionDepth ?? DEFAULT_MAX_EXPANSION_DEPTH
	const perBranchLimit = options.perBranchLimit ?? DEFAULT_PER_BRANCH_LIMIT
	const normalize = options.normalizeToken

	const normalized = (normalize ? tokens.map(normalize) : [...tokens]).filter((t) => t.length)

	if (!normalized.length) {
		return { tokens: [], depth: 0, suggestions: [] }
	}

	const seen = new Map<number, AncestrieSuggestion<TPayload>>()
	const frontier = new ExpansionHeap()
	let nextOrder = 0

	const enqueue = (cont: AncestrieContinuation, depth: number, pathTokens: string[], base: number): void => {
		frontier.push({
			stateID: cont.targetState,
			depth,
			tokens: pathTokens,
			maxSubtreeRank: typeof cont.maxSubtreeRank === "number" ? cont.maxSubtreeRank : null,
			order: nextOrder++,
			base,
		})
	}

	const match = trie.walk(normalized)
	const complete = normalized.slice(0, -1)
	const partial = normalized.at(-1)!
	const prefixState = !complete.length ? 0 : (trie.walk(complete)?.stateID ?? undefined)

	if (!match && typeof prefixState !== "number") {
		return { tokens: normalized, depth: 0, suggestions: [] }
	}

	const depth = match?.depth ?? complete.length

	if (match) {
		for (const record of trie.entriesAt(match.stateID)) {
			addSuggestion(trie, seen, record, match.depth, normalized, [])
		}

		for (const cont of sortContinuationsBestFirst(trie.continuations(match.stateID))) {
			enqueue(cont, 1, [cont.token], match.depth)
		}
	}

	if (typeof prefixState === "number") {
		// The exact edge is skipped because the complete-token seeding above already covered that state.
		const prefixEdges = trie.continuationsWithPrefix
			? trie.continuationsWithPrefix(prefixState, partial)
			: trie.continuations(prefixState).filter((cont) => cont.token.startsWith(partial))

		const matchingContinuations = prefixEdges.filter((cont) => cont.token !== partial)

		const hasSubtreeRanks = matchingContinuations.some((cont) => typeof cont.maxSubtreeRank === "number")

		for (const cont of sortContinuationsBestFirst(matchingContinuations)) {
			if (!hasSubtreeRanks) {
				for (const record of trie.entriesAt(cont.targetState, perBranchLimit)) {
					addSuggestion(trie, seen, record, complete.length + 1, normalized, [cont.token])
				}
			}

			enqueue(cont, 1, [cont.token], complete.length)
		}
	}

	const budget = maxSuggestions * SUGGESTION_BUDGET_FACTOR

	while (frontier.size && seen.size < budget) {
		const item = frontier.pop()!

		if (item.depth > maxExpansionDepth) continue

		for (const record of trie.entriesAt(item.stateID, perBranchLimit)) {
			addSuggestion(trie, seen, record, item.base + item.depth, normalized, item.tokens)
		}

		if (item.depth < maxExpansionDepth) {
			for (const cont of trie.continuations(item.stateID)) {
				enqueue(cont, item.depth + 1, [...item.tokens, cont.token], item.base)
			}
		}
	}

	let suggestions = [...seen.values()].toSorted((a, b) => b.rank - a.rank)
	const dedupeKey = options.dedupe === true ? joinedPathKey : options.dedupe

	if (dedupeKey) {
		suggestions = dedupe(suggestions, dedupeKey)
	}

	return { tokens: normalized, depth, suggestions: suggestions.slice(0, maxSuggestions) }
}

/**
 * The `dedupe: true` key: the suggestion's full token path, NUL-joined so a token
 * containing a space cannot collide with a token boundary.
 */
function joinedPathKey(suggestion: AncestrieSuggestion<unknown>): string {
	return suggestion.tokens.join("\u0000")
}

function addSuggestion<TPayload>(
	trie: AncestrieReaderLike<TPayload>,
	seen: Map<number, AncestrieSuggestion<TPayload>>,
	record: AncestrieRecord<TPayload>,
	matchDepth: number,
	inputTokens: readonly string[],
	completionTokens: string[]
): void {
	const existing = seen.get(record.id)

	if (existing && existing.matchDepth <= matchDepth) return

	const base = matchDepth - completionTokens.length

	seen.set(record.id, {
		id: record.id,
		rank: record.rank,
		tokens: [...inputTokens.slice(0, base), ...completionTokens],
		completionTokens: [...completionTokens],
		matchDepth,
		chain: trie.ancestorsOf(record.id),
		parentIDs: record.parentIDs,
		...(record.payload === undefined ? {} : { payload: record.payload }),
	})
}

/**
 * Keep one suggestion per key, relying on the rank-sorted input so the first occurrence wins.
 */
function dedupe<TPayload>(
	suggestions: AncestrieSuggestion<TPayload>[],
	key: (suggestion: AncestrieSuggestion<TPayload>) => string
): AncestrieSuggestion<TPayload>[] {
	const seenKeys = new Set<string>()
	const out: AncestrieSuggestion<TPayload>[] = []

	for (const suggestion of suggestions) {
		const k = key(suggestion)

		if (seenKeys.has(k)) continue
		seenKeys.add(k)
		out.push(suggestion)
	}

	return out
}
