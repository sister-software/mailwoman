// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The PO boxes of a text, read from the tokens of the `structure` family.
 *
 *   A PO box starts with a single-word leader (`PO`, `Box`, `Postfach`, `Packstation`,
 *   `Postfiliale`, `BP`, `CS`, `TSA`, `Casilla`, `Apartado`, `Postbus`, `Postboks`)
 *   or a multi-word phrase (`Boîte Postale`, `Casella Postale`).
 *   A box number of class `digit` or `mixed` must follow within three tokens on the same segment.
 *
 *   A French `CEDEX` routing qualifier matches with a following one- or two-digit office number
 *   (`75008 Paris Cedex 08`), or trailing a locality at the end of its segment (`21006 Dijon Cedex`).
 *   Every box of the text is reported, in order, and a box ends before the next one starts.
 *
 *   The reader belongs here because the leaders are address primitives of the text and no postcode syntax.
 *   Its input is the `tokenClasses` field of a recognizer that composes `structure`.
 *
 *   A leader is compared after lower-casing and stripping combining diacritics, so `Boîte` matches `boite`.
 *   A dotted leader (`P.O.`) reaches this reader as `P` and `O`, because a full stop ends a token.
 */

import type { TextSpan, TokenClass } from "#types"

/**
 * The words and phrases that lead a PO box in one language.
 */
export interface POBoxLeaders {
	/**
	 * A BCP 47 language subtag.
	 */
	readonly language: string
	readonly leaders: readonly string[]
}

/**
 * The PO box leaders of each language, in folded lower case.
 *
 * Multi-word entries require every word in order on the same segment before a box number,
 * so `boite` without `postale` doesn't match `Boite de Nuit 12` and `casella` without
 * `postale` doesn't match a bare locality or surname.
 * `cedex` is French business routing and accepts an optional one- or two-digit office number.
 */
export const PO_BOX_LEADERS: readonly POBoxLeaders[] = [
	{ language: "en", leaders: ["po", "box"] },
	{ language: "de", leaders: ["postfach", "packstation", "postfiliale"] },
	{ language: "fr", leaders: ["bp", "cs", "tsa", "boite postale", "cedex"] },
	{ language: "es", leaders: ["casilla", "apartado"] },
	{ language: "nl", leaders: ["postbus"] },
	{ language: "no", leaders: ["postboks"] },
	{ language: "da", leaders: ["postboks"] },
	{ language: "it", leaders: ["casella postale"] },
]

const CEDEX_WORD = "cedex"

const ALL_LEADERS = PO_BOX_LEADERS.flatMap(({ leaders }) => leaders)

const SINGLE_LEADER_WORDS: ReadonlySet<string> = new Set(
	ALL_LEADERS.filter((leader) => !leader.includes(" ") && leader !== CEDEX_WORD)
)

const PHRASE_LEADERS: ReadonlyMap<string, ReadonlyArray<readonly string[]>> = (() => {
	const map = new Map<string, Array<readonly string[]>>()

	for (const leader of ALL_LEADERS) {
		if (!leader.includes(" ")) continue

		const words = leader.split(" ")
		const first = words[0]!
		const list = map.get(first) ?? []

		list.push(words)
		map.set(first, list)
	}

	return map
})()

/**
 * The number of tokens that may stand between a leader and its number.
 */
const NUMBER_REACH = 3

/**
 * Maximum number of space-separated two-digit continuation groups appended to a box number,
 * covering German DIN 5008 paired Postfach numbers such as `Postfach 10 01 65`.
 */
const MAX_DIGIT_PAIR_CONTINUATIONS = 3

/**
 * Maximum digit length of a French CEDEX office number (`CEDEX 08`, `CEDEX 9`).
 */
const MAX_CEDEX_OFFICE_DIGITS = 2

/**
 * Separators that end a segment and prevent a leader from binding across the boundary.
 */
const SEGMENT_BREAK = /[,;\r\n]/u

/**
 * Horizontal whitespace allowed between grouped box digits or between `CEDEX` and its office number.
 */
const HORIZONTAL_SPACE = /^[ \t]+$/u

const MAX_ASCII_CODE = 0x7f

function isASCII(word: string): boolean {
	for (let index = 0; index < word.length; index++) {
		if (word.charCodeAt(index) > MAX_ASCII_CODE) return false
	}

	return true
}

/**
 * Folds a token to lower case and strips combining diacritics so accented leaders match ASCII table entries.
 */
function foldLeaderWord(word: string): string {
	if (isASCII(word)) return word.toLowerCase()

	return word
		.normalize("NFD")
		.replaceAll(/\p{Mn}+/gu, "")
		.toLowerCase()
}

function hasSegmentBreak(text: string, leftEnd: number, rightStart: number): boolean {
	return SEGMENT_BREAK.test(text.slice(leftEnd, rightStart))
}

/**
 * Extends a one- or two-digit box number across adjacent space-separated two-digit groups
 * (`Postfach 10 01 65`) without swallowing a following five-digit postcode.
 */
function extendDigitPairGroups(tokens: readonly TokenClass[], text: string, startLast: number): number {
	const initial = tokens[startLast]!

	if (initial.class !== "digit" || initial.span.body.length > 2) return startLast

	let last = startLast

	for (let count = 0; count < MAX_DIGIT_PAIR_CONTINUATIONS && last + 1 < tokens.length; count++) {
		const next = tokens[last + 1]!

		if (next.class !== "digit" || next.span.body.length !== 2) break

		if (!HORIZONTAL_SPACE.test(text.slice(tokens[last]!.span.end, next.span.start))) break

		last++
	}

	return last
}

/**
 * Matches a multi-word leader phrase starting at `index` and returns its ending token index, or `-1`.
 */
function matchPhraseLeader(tokens: readonly TokenClass[], text: string, index: number, firstWord: string): number {
	const phrases = PHRASE_LEADERS.get(firstWord)

	if (!phrases) return -1

	for (const phrase of phrases) {
		if (index + phrase.length > tokens.length) continue

		let matched = true

		for (let offset = 1; offset < phrase.length; offset++) {
			const prev = tokens[index + offset - 1]!
			const current = tokens[index + offset]!

			if (
				hasSegmentBreak(text, prev.span.end, current.span.start) ||
				foldLeaderWord(current.span.body) !== phrase[offset]
			) {
				matched = false

				break
			}
		}

		if (matched) return index + phrase.length - 1
	}

	return -1
}

/**
 * Matches a French `CEDEX` span at `index` and returns its ending token index, or `-1`.
 *
 * Accepts `CEDEX` followed by a horizontal-space-separated one- or two-digit office number,
 * or bare `CEDEX` trailing a locality token at the end of its segment.
 */
function matchCedexSpan(tokens: readonly TokenClass[], text: string, index: number): number {
	const current = tokens[index]!
	const next = tokens[index + 1]

	if (
		next &&
		next.class === "digit" &&
		next.span.body.length <= MAX_CEDEX_OFFICE_DIGITS &&
		HORIZONTAL_SPACE.test(text.slice(current.span.end, next.span.start))
	) {
		return index + 1
	}

	if (index === 0) return -1

	const prev = tokens[index - 1]!

	if (prev.class !== "alpha" && prev.class !== "mixed") return -1

	if (hasSegmentBreak(text, prev.span.end, current.span.start)) return -1

	if (next && !hasSegmentBreak(text, current.span.end, next.span.start)) return -1

	return index
}

/**
 * The spans of the PO boxes among `tokens`, from the first leader to the number (or `CEDEX`), in order.
 *
 * Each span is a fresh object.
 *
 * @param tokens The `tokenClasses` of a recognizer that composes `structure`.
 * @param text The text the tokens index into.
 */
export function poBoxSpans(tokens: readonly TokenClass[], text: string): TextSpan[] {
	const boxes: TextSpan[] = []
	let index = 0

	while (index < tokens.length) {
		const word = foldLeaderWord(tokens[index]!.span.body)

		if (word === CEDEX_WORD) {
			const cedexEnd = matchCedexSpan(tokens, text, index)

			if (cedexEnd >= 0) {
				const start = tokens[index]!.span.start
				const end = tokens[cedexEnd]!.span.end

				boxes.push({ start, end, body: text.slice(start, end) })
				index = cedexEnd + 1

				continue
			}

			index++

			continue
		}

		let leaderEnd = matchPhraseLeader(tokens, text, index, word)

		if (leaderEnd < 0 && SINGLE_LEADER_WORDS.has(word)) {
			leaderEnd = index
		}

		if (leaderEnd < 0) {
			index++

			continue
		}

		let last = leaderEnd
		let found = false

		for (let next = leaderEnd + 1; next <= Math.min(leaderEnd + NUMBER_REACH, tokens.length - 1); next++) {
			const token = tokens[next]!

			if (hasSegmentBreak(text, tokens[last]!.span.end, token.span.start)) break

			if (SINGLE_LEADER_WORDS.has(foldLeaderWord(token.span.body))) {
				last = next

				continue
			}

			if (token.class === "digit" || token.class === "mixed") {
				last = extendDigitPairGroups(tokens, text, next)
				found = true
			}

			break
		}

		if (!found) {
			index++

			continue
		}

		const start = tokens[index]!.span.start
		const end = tokens[last]!.span.end

		boxes.push({ start, end, body: text.slice(start, end) })
		index = last + 1
	}

	return boxes
}
