// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Jaro-Winkler is the default record-linkage comparator for names. {@link nameSimilarity} adds the
 *   literature's token/edit fallback because J-W scores a compound surname's second half near zero.
 */

import { distance as levenshteinDistance } from "fastest-levenshtein"

/**
 * Jaro similarity in [0, 1], where two empty strings are identical (1) and one empty is 0.
 */
export function jaro(a: string, b: string): number {
	if (a === b) return 1
	const la = a.length
	const lb = b.length

	if (la === 0 || lb === 0) return 0

	const window = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1)
	const aMatched = new Array<boolean>(la).fill(false)
	const bMatched = new Array<boolean>(lb).fill(false)

	let matches = 0

	for (let i = 0; i < la; i++) {
		const start = Math.max(0, i - window)
		const end = Math.min(i + window + 1, lb)

		for (let j = start; j < end; j++) {
			if (bMatched[j] || a[i] !== b[j]) continue
			aMatched[i] = true
			bMatched[j] = true

			matches++

			break
		}
	}

	if (matches === 0) return 0

	let transpositions = 0
	let k = 0

	for (let i = 0; i < la; i++) {
		if (!aMatched[i]) continue

		while (!bMatched[k]) {
			k++
		}

		if (a[i] !== b[k]) {
			transpositions++
		}

		k++
	}

	transpositions /= 2

	return (matches / la + matches / lb + (matches - transpositions) / matches) / 3
}

/**
 * Jaro-Winkler similarity in [0, 1]: Jaro plus a shared-prefix bonus, boosting only when Jaro
 * already clears the 0.7 threshold, with Winkler's standard prefix cap 4 and weight 0.1.
 */
export function jaroWinkler(
	a: string,
	b: string,
	opts: { weight?: number; maxPrefix?: number; boostThreshold?: number } = {}
): number {
	const weight = opts.weight ?? 0.1
	const maxPrefix = opts.maxPrefix ?? 4
	const boostThreshold = opts.boostThreshold ?? 0.7

	const base = jaro(a, b)

	if (base < boostThreshold) return base

	let prefix = 0
	const limit = Math.min(maxPrefix, a.length, b.length)

	while (prefix < limit && a[prefix] === b[prefix]) {
		prefix++
	}

	return base + prefix * weight * (1 - base)
}

/**
 * Jaccard similarity `|a ∩ b| / |a ∪ b|` over two token sets, where an empty side scores 0 rather than 1
 * because treating no evidence as perfect agreement floods a blocking pass with false pairs.
 */
export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
	if (!a.size || !b.size) return 0
	let intersection = 0

	for (const token of a) {
		if (b.has(token)) {
			intersection++
		}
	}

	return intersection / (a.size + b.size - intersection)
}

/**
 * Normalized Levenshtein similarity in [0, 1]: `1 - editDistance / max(len)`.
 */
export function levenshteinSimilarity(a: string, b: string): number {
	if (a === b) return 1
	const longest = Math.max(a.length, b.length)

	if (longest === 0) return 1

	return 1 - levenshteinDistance(a, b) / longest
}

function hasSurrogate(text: string): boolean {
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i)

		if (code >= 0xd8_00 && code <= 0xdf_ff) return true
	}

	return false
}

function oneEditDistanceCodeUnits(a: string, b: string): 0 | 1 | 2 {
	const lenDiff = Math.abs(a.length - b.length)

	if (lenDiff > 1) return 2

	if (lenDiff === 0) {
		let firstMismatch = -1
		let secondMismatch = -1

		for (let i = 0; i < a.length; i++) {
			if (a.charCodeAt(i) === b.charCodeAt(i)) continue

			if (firstMismatch === -1) {
				firstMismatch = i
			} else if (secondMismatch === -1) {
				secondMismatch = i
			} else {
				return 2
			}
		}

		if (secondMismatch === -1) return 1

		return secondMismatch === firstMismatch + 1 &&
			a.charCodeAt(firstMismatch) === b.charCodeAt(secondMismatch) &&
			a.charCodeAt(secondMismatch) === b.charCodeAt(firstMismatch)
			? 1
			: 2
	}

	const [shorter, longer] = a.length < b.length ? [a, b] : [b, a]
	let i = 0
	let j = 0
	let edits = 0

	while (i < shorter.length && j < longer.length) {
		if (shorter.charCodeAt(i) === longer.charCodeAt(j)) {
			i++

			j++
		} else {
			edits++

			j++

			if (edits > 1) return 2
		}
	}

	return 1
}

function oneEditDistanceCodePoints(a: readonly string[], b: readonly string[]): 0 | 1 | 2 {
	const lenDiff = Math.abs(a.length - b.length)

	if (lenDiff > 1) return 2

	if (lenDiff === 0) {
		let firstMismatch = -1
		let secondMismatch = -1

		for (let i = 0; i < a.length; i++) {
			if (a[i] === b[i]) continue

			if (firstMismatch === -1) {
				firstMismatch = i
			} else if (secondMismatch === -1) {
				secondMismatch = i
			} else {
				return 2
			}
		}

		if (secondMismatch === -1) return 1

		return secondMismatch === firstMismatch + 1 &&
			a[firstMismatch] === b[secondMismatch] &&
			a[secondMismatch] === b[firstMismatch]
			? 1
			: 2
	}

	const [shorter, longer] = a.length < b.length ? [a, b] : [b, a]
	let i = 0
	let j = 0
	let edits = 0

	while (i < shorter.length && j < longer.length) {
		if (shorter[i] === longer[j]) {
			i++

			j++
		} else {
			edits++

			j++

			if (edits > 1) return 2
		}
	}

	return 1
}

/**
 * Computes whether two strings are equal (`0`), within one restricted Damerau-Levenshtein
 * edit (`1`), or at least two edits apart (`2`) over Unicode code points.
 *
 * Counts a single substitution, insertion, deletion, or adjacent code-point transposition as one edit.
 * Strings without UTF-16 surrogates (including ASCII and BMP text) run on a zero-allocation fast path.
 */
export function oneEditDistance(a: string, b: string): 0 | 1 | 2 {
	if (a === b) return 0

	// One Unicode code point occupies at most two UTF-16 code units.
	if (Math.abs(a.length - b.length) > 2) return 2

	if (!hasSurrogate(a) && !hasSurrogate(b)) {
		return oneEditDistanceCodeUnits(a, b)
	}

	return oneEditDistanceCodePoints(Array.from(a), Array.from(b))
}

/**
 * Computes the restricted Damerau-Levenshtein (optimal string alignment) edit distance between
 * two strings, counting insertions, deletions, substitutions, and adjacent transpositions as cost 1.
 *
 * When `maxDist` is given, exits early once the distance is guaranteed to exceed
 * `maxDist`, returning `maxDist + 1`.
 *
 * @public
 */
function damerauLevenshteinSequence(
	a: string | readonly string[],
	b: string | readonly string[],
	maxDist?: number
): number {
	const la = a.length
	const lb = b.length

	if (maxDist != null) {
		if (maxDist <= 0) return 1

		if (Math.abs(la - lb) > maxDist) return maxDist + 1
	}

	if (la === 0) return maxDist != null ? Math.min(lb, maxDist + 1) : lb

	if (lb === 0) return maxDist != null ? Math.min(la, maxDist + 1) : la

	let prev2 = new Int32Array(lb + 1)
	let prev = new Int32Array(lb + 1)
	let curr = new Int32Array(lb + 1)

	for (let j = 0; j <= lb; j++) {
		prev[j] = j
	}

	for (let i = 1; i <= la; i++) {
		curr[0] = i
		let rowMin = i

		for (let j = 1; j <= lb; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1
			let value = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost)

			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				const transpose = prev2[j - 2]! + 1

				if (transpose < value) {
					value = transpose
				}
			}

			curr[j] = value

			if (value < rowMin) {
				rowMin = value
			}
		}

		if (maxDist != null && rowMin > maxDist) {
			return maxDist + 1
		}

		const rotated = prev2
		prev2 = prev
		prev = curr
		curr = rotated
	}

	const result = prev[lb]!

	return maxDist != null && result > maxDist ? maxDist + 1 : result
}

export function damerauLevenshtein(a: string, b: string, maxDist?: number): number {
	if (a === b) return 0

	if (maxDist != null) {
		if (maxDist <= 0) return 1

		if (maxDist === 1) return oneEditDistance(a, b)
	}

	if (!hasSurrogate(a) && !hasSurrogate(b)) {
		return damerauLevenshteinSequence(a, b, maxDist)
	}

	return damerauLevenshteinSequence(Array.from(a), Array.from(b), maxDist)
}

/**
 * Name-aware similarity in [0, 1] that floors the score at 0.9 when one name's
 * tokens are a strict subset of the other's.
 *
 * In other cases, it returns the better of Jaro-Winkler and normalized edit
 * similarity without case or whitespace sensitivity.
 */
export function nameSimilarity(a: string, b: string): number {
	const x = a.trim().toLowerCase().replaceAll(/\s+/g, " ")
	const y = b.trim().toLowerCase().replaceAll(/\s+/g, " ")

	if (!x || !y) return 0

	if (x === y) return 1

	const jw = jaroWinkler(x, y)

	const xTokens = new Set(x.split(" "))
	const yTokens = new Set(y.split(" "))
	const [small, big] = xTokens.size <= yTokens.size ? [xTokens, yTokens] : [yTokens, xTokens]
	const subset = small.size < big.size && [...small].every((t) => big.has(t))

	if (subset) return Math.max(jw, 0.9)

	return Math.max(jw, levenshteinSimilarity(x, y))
}
