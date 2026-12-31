// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Weighted restricted Damerau-Levenshtein distance and re-ranker.
 *
 * Applies QWERTY, AZERTY, and QWERTZ adjacency, phonetic substitution, and double-letter discounts.
 */

/**
 * Supported Latin keyboard layouts for keyboard-adjacent substitution discounts.
 *
 * @public
 */
export const KEYBOARD_LAYOUTS = ["qwerty", "azerty", "qwertz"] as const

export type KeyboardLayout = (typeof KEYBOARD_LAYOUTS)[number]

/**
 * Cost overrides for {@link weightedDamerauLevenshtein}.
 *
 * @public
 */
export interface WeightedEditOptions {
	/**
	 * Keyboard layout(s) used to discount adjacent-key substitutions.
	 *
	 * @defaultValue `"qwerty"`
	 */
	layout?: KeyboardLayout | readonly KeyboardLayout[]
	/**
	 * Base cost of an arbitrary character substitution.
	 *
	 * @defaultValue `1.0`
	 */
	substitutionCost?: number
	/**
	 * Discounted substitution cost for keys adjacent on the selected keyboard layout(s).
	 *
	 * @defaultValue `0.55`
	 */
	keyboardCost?: number
	/**
	 * Discounted substitution cost for phonetically confusable character pairs.
	 *
	 * @defaultValue `0.35`
	 */
	phoneticCost?: number
	/**
	 * Cost of transposing two adjacent characters.
	 *
	 * @defaultValue `0.6`
	 */
	transpositionCost?: number
	/**
	 * Cost of inserting one character.
	 *
	 * @defaultValue `1.0`
	 */
	insertionCost?: number
	/**
	 * Cost of deleting one character.
	 *
	 * @defaultValue `1.0`
	 */
	deletionCost?: number
	/**
	 * Discounted insertion or deletion cost when repeating an immediately adjacent character.
	 *
	 * @defaultValue `0.65`
	 */
	doubleLetterCost?: number
	/**
	 * Optional early-exit cost ceiling that returns `maxCost + 1` once every cell in a row exceeds it.
	 */
	maxCost?: number
}

/**
 * Ranked candidate entry produced by {@link rankByWeightedEdit}.
 *
 * @public
 */
export interface WeightedEditRankedCandidate<T> {
	item: T
	cost: number
	similarity: number
}

const DEFAULT_SUBSTITUTION_COST = 1
const DEFAULT_KEYBOARD_COST = 0.55
const DEFAULT_PHONETIC_COST = 0.35
const DEFAULT_TRANSPOSITION_COST = 0.6
const DEFAULT_INSERTION_COST = 1
const DEFAULT_DELETION_COST = 1
const DEFAULT_DOUBLE_LETTER_COST = 0.65

const LAYOUT_ROWS: Readonly<Record<KeyboardLayout, readonly string[]>> = {
	qwerty: ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"],
	azerty: ["1234567890", "azertyuiop", "qsdfghjklm", "wxcvbn"],
	qwertz: ["1234567890", "qwertzuiop", "asdfghjkl", "yxcvbnm"],
}

function buildAdjacencyPairs(rows: readonly string[]): ReadonlySet<string> {
	const positions = new Map<string, { row: number; col: number }>()

	for (let r = 0; r < rows.length; r++) {
		const row = rows[r]!

		for (let c = 0; c < row.length; c++) {
			positions.set(row[c]!, { row: r, col: c })
		}
	}

	const pairs = new Set<string>()
	const entries = [...positions.entries()]

	for (let i = 0; i < entries.length; i++) {
		const [chA, posA] = entries[i]!

		for (let j = i + 1; j < entries.length; j++) {
			const [chB, posB] = entries[j]!

			if (Math.abs(posA.row - posB.row) <= 1 && Math.abs(posA.col - posB.col) <= 1) {
				pairs.add(`${chA}|${chB}`)
				pairs.add(`${chB}|${chA}`)
			}
		}
	}

	return pairs
}

const KEYBOARD_ADJACENCY: Readonly<Record<KeyboardLayout, ReadonlySet<string>>> = {
	qwerty: buildAdjacencyPairs(LAYOUT_ROWS.qwerty),
	azerty: buildAdjacencyPairs(LAYOUT_ROWS.azerty),
	qwertz: buildAdjacencyPairs(LAYOUT_ROWS.qwertz),
}

const PHONETIC_PAIR_LIST: ReadonlyArray<readonly [string, string]> = [
	["c", "k"],
	["c", "s"],
	["s", "z"],
	["f", "v"],
	["b", "v"],
	["v", "w"],
	["i", "y"],
	["i", "e"],
	["o", "u"],
	["a", "e"],
	["d", "t"],
	["g", "j"],
	["m", "n"],
	["p", "b"],
	["k", "q"],
]

const PHONETIC_PAIRS: ReadonlySet<string> = new Set(
	PHONETIC_PAIR_LIST.flatMap(([left, right]) => [`${left}|${right}`, `${right}|${left}`])
)

const AZERTY_LOCALES: ReadonlySet<string> = new Set(["fr", "be"])
const QWERTZ_LOCALES: ReadonlySet<string> = new Set(["de", "at", "ch", "cz", "sk", "hu", "pl", "hr", "si"])

/**
 * Selects the dominant Latin keyboard layout (`"qwerty"`, `"azerty"`, or `"qwertz"`)
 * for a street locale or ISO country code.
 *
 * @public
 */
export function keyboardLayoutForLocale(localeOrCountry?: string): KeyboardLayout {
	const code = (localeOrCountry ?? "").trim().toLowerCase()

	if (AZERTY_LOCALES.has(code)) return "azerty"

	if (QWERTZ_LOCALES.has(code)) return "qwertz"

	return "qwerty"
}

function resolveLayouts(layout: KeyboardLayout | readonly KeyboardLayout[] | undefined): readonly KeyboardLayout[] {
	if (!layout) return ["qwerty"]

	return Array.isArray(layout) ? (layout.length ? layout : ["qwerty"]) : [layout as KeyboardLayout]
}

function isKeyboardAdjacent(a: string, b: string, layouts: readonly KeyboardLayout[]): boolean {
	const key = `${a}|${b}`

	for (const layout of layouts) {
		if (KEYBOARD_ADJACENCY[layout].has(key)) return true
	}

	return false
}

/**
 * Computes the weighted restricted Damerau-Levenshtein edit cost between `a` and `b`.
 *
 * Keyboard-adjacent substitutions, phonetically confusable pairs, adjacent transpositions,
 * and duplicate-letter edits receive lower costs than arbitrary edits.
 *
 * @public
 */
export function weightedDamerauLevenshtein(a: string, b: string, options: WeightedEditOptions = {}): number {
	const left = a.toLowerCase()
	const right = b.toLowerCase()

	if (left === right) return 0

	const aChars = Array.from(left)
	const bChars = Array.from(right)
	const la = aChars.length
	const lb = bChars.length

	const subCost = options.substitutionCost ?? DEFAULT_SUBSTITUTION_COST
	const kbCost = options.keyboardCost ?? DEFAULT_KEYBOARD_COST
	const phonCost = options.phoneticCost ?? DEFAULT_PHONETIC_COST
	const transCost = options.transpositionCost ?? DEFAULT_TRANSPOSITION_COST
	const insCost = options.insertionCost ?? DEFAULT_INSERTION_COST
	const delCost = options.deletionCost ?? DEFAULT_DELETION_COST
	const dblCost = options.doubleLetterCost ?? DEFAULT_DOUBLE_LETTER_COST
	const layouts = resolveLayouts(options.layout)
	const maxCost = options.maxCost

	if (la === 0) {
		const cost = lb * insCost

		return maxCost != null && cost > maxCost ? maxCost + 1 : cost
	}

	if (lb === 0) {
		const cost = la * delCost

		return maxCost != null && cost > maxCost ? maxCost + 1 : cost
	}

	let prev2 = new Float64Array(lb + 1)
	let prev = new Float64Array(lb + 1)
	let curr = new Float64Array(lb + 1)

	prev[0] = 0

	for (let j = 1; j <= lb; j++) {
		const step = j > 1 && bChars[j - 1] === bChars[j - 2] ? Math.min(insCost, dblCost) : insCost

		prev[j] = prev[j - 1]! + step
	}

	for (let i = 1; i <= la; i++) {
		const ai = aChars[i - 1]!
		const delStep = i > 1 && ai === aChars[i - 2] ? Math.min(delCost, dblCost) : delCost

		curr[0] = prev[0]! + delStep
		let rowMin = curr[0]!

		for (let j = 1; j <= lb; j++) {
			const bj = bChars[j - 1]!

			let substitution = 0

			if (ai !== bj) {
				substitution = subCost

				if (PHONETIC_PAIRS.has(`${ai}|${bj}`)) {
					substitution = Math.min(substitution, phonCost)
				}

				if (isKeyboardAdjacent(ai, bj, layouts)) {
					substitution = Math.min(substitution, kbCost)
				}
			}

			const insStep = j > 1 && bj === bChars[j - 2] ? Math.min(insCost, dblCost) : insCost

			let value = Math.min(prev[j]! + delStep, curr[j - 1]! + insStep, prev[j - 1]! + substitution)

			if (i > 1 && j > 1 && ai === bChars[j - 2] && aChars[i - 2] === bj) {
				const transpose = prev2[j - 2]! + transCost

				if (transpose < value) {
					value = transpose
				}
			}

			curr[j] = value

			if (value < rowMin) {
				rowMin = value
			}
		}

		if (maxCost != null && rowMin > maxCost) {
			return maxCost + 1
		}

		const rotated = prev2
		prev2 = prev
		prev = curr
		curr = rotated
	}

	const result = prev[lb]!

	return maxCost != null && result > maxCost ? maxCost + 1 : result
}

/**
 * Normalized weighted edit similarity in `[0, 1]`: `max(0, 1 - cost / max(lenA, lenB))`.
 *
 * @public
 */
export function weightedEditSimilarity(a: string, b: string, options: WeightedEditOptions = {}): number {
	const la = Array.from(a).length
	const lb = Array.from(b).length
	const longest = Math.max(la, lb)

	if (longest === 0) return 1

	const cost = weightedDamerauLevenshtein(a, b, options)

	return Math.max(0, 1 - cost / longest)
}

/**
 * Ranks `candidates` by ascending {@link weightedDamerauLevenshtein} cost against `query`,
 * breaking ties deterministically by input order.
 *
 * @public
 */
export function rankByWeightedEdit<T>(
	query: string,
	candidates: readonly T[],
	getText: (item: T) => string,
	options: WeightedEditOptions = {}
): WeightedEditRankedCandidate<T>[] {
	const queryLen = Array.from(query).length

	return candidates
		.map((item, index) => {
			const text = getText(item)
			const cost = weightedDamerauLevenshtein(query, text, options)
			const longest = Math.max(queryLen, Array.from(text).length)
			const similarity = longest === 0 ? 1 : Math.max(0, 1 - cost / longest)

			return { item, cost, similarity, index }
		})
		.toSorted((left, right) => left.cost - right.cost || left.index - right.index)
		.map(({ item, cost, similarity }) => ({ item, cost, similarity }))
}
