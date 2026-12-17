// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Venue name head extraction and leading-prefix stripping helpers for near-anchor POI retries.
 */

import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"

/**
 * The fewest words a leading-prefix retry may probe with.
 *
 * A one-word remainder such as `Ivy` from `The Ivy` is treated as a common noun
 * rather than one venue's name.
 */
export const LEADING_WORD_RETRY_MIN_REMAINDER = 2

/**
 * Returns the head of a decorated venue name (the text before the first spaced dash,
 * with any trailing parenthetical removed), or `null` when no text was removed.
 * A single-word head matches too broadly.
 */
export function venueHeadSegment(venueRaw: string): string | null {
	let separator = -1

	for (let index = 1; index < venueRaw.length - 1; index++) {
		const character = venueRaw[index]

		if (
			(character === "-" || character === "–" || character === "—") &&
			/\s/u.test(venueRaw[index - 1]!) &&
			/\s/u.test(venueRaw[index + 1]!)
		) {
			separator = index

			break
		}
	}

	let head = (separator === -1 ? venueRaw : venueRaw.slice(0, separator)).trim()

	if (head.endsWith(")")) {
		const parenthetical = head.lastIndexOf("(")

		if (parenthetical !== -1) {
			head = head.slice(0, parenthetical).trimEnd()
		}
	}

	if (!head || head === venueRaw.trim()) return null

	if (head.split(/\s+/).length < LEADING_WORD_RETRY_MIN_REMAINDER) return null

	return head
}

/**
 * Collects candidate remainders after stripping either a comma-delimited unit prefix
 * or a single leading word.
 * A leading street-type word is never stripped.
 */
export function leadingPrefixRemainders(venueRaw: string, isStreetGeneric?: (token: string) => boolean): string[] {
	const trimmed = venueRaw.trim()
	const remainders: string[] = []

	const comma = trimmed.indexOf(",")

	if (comma > 0) {
		const prefix = trimmed.slice(0, comma).trim()
		const afterComma = trimmed.slice(comma + 1).trim()
		const prefixFirst = normalizeLocalityForKey(prefix.split(/\s+/u)[0] ?? "")

		if (
			afterComma &&
			afterComma.split(/\s+/u).length >= LEADING_WORD_RETRY_MIN_REMAINDER &&
			(!isStreetGeneric || !prefixFirst || !isStreetGeneric(prefixFirst))
		) {
			remainders.push(afterComma)
		}
	}

	const words = trimmed.split(/\s+/u)

	if (words.length - 1 >= LEADING_WORD_RETRY_MIN_REMAINDER) {
		// Do not strip a leading thoroughfare designator (such as `Avenue` in `Avenue Winston Churchill`),
		// which would turn a street name into a person's or stop's name.
		const firstWord = normalizeLocalityForKey(words[0]!)

		if (!isStreetGeneric || !firstWord || !isStreetGeneric(firstWord)) {
			const remainder = words.slice(1).join(" ")

			if (!remainders.includes(remainder)) {
				remainders.push(remainder)
			}
		}
	}

	return remainders
}
