// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Per-country patterns whose first group is the part of a postcode the key tables store.
 *
 * A US ZIP+4 (`53221-3633`) keys as its five-digit ZIP Code, because a query that states
 * a ZIP Code matches it whether or not the query adds the four-digit extension.
 */
const POSTCODE_KEY_PATTERNS: Readonly<Record<string, RegExp>> = {
	US: /^(\d{5})(?:-?\d{4})?$/u,
}

const POSTCODE_EDIT1_PATTERNS: Readonly<Record<string, RegExp>> = {
	US: /^([0-9OIL]{5})-[0-9OIL]{4}$/u,
}

const MIN_EDIT1_POSTCODE_LENGTH = 4
const MAX_EDIT1_POSTCODE_LENGTH = 12
const DIGITS = "0123456789"

const OCR_DIGIT_MAP: Readonly<Record<string, string>> = {
	O: "0",
	I: "1",
	L: "1",
}

const DIGIT_OCR_MAP: Readonly<Record<string, readonly string[]>> = {
	"0": ["O"],
	"1": ["I", "L"],
}

/**
 * The key a postcode is stored and probed under: the country's reduced form where the
 * country has a pattern, else the postcode upper-cased with its spaces removed.
 * Returns `null` for an empty postcode.
 *
 * The address layer's build and its reader both call this, so one written postcode keys one way.
 */
export function addressPostcodeKey(country: string, postcode: string | null | undefined): string | null {
	const compact = postcode?.trim().toUpperCase().replaceAll(/\s+/gu, "")

	if (!compact) return null

	return POSTCODE_KEY_PATTERNS[country.toUpperCase()]?.exec(compact)?.[1] ?? compact
}

/**
 * Generates distinct one-edit candidate postcode keys for corroborated postcode recovery.
 *
 * Covers OCR swaps (`O` <-> `0`, `I`/`l` <-> `1`), adjacent transpositions, and single-digit edits.
 * Returns an empty list for postcodes outside four to twelve characters.
 */
export function postcodeEdit1Candidates(country: string, postcode: string | null | undefined): string[] {
	const raw = addressPostcodeKey(country, postcode)

	if (!raw) return []

	const key = POSTCODE_EDIT1_PATTERNS[country.toUpperCase()]?.exec(raw)?.[1] ?? raw

	if (key.length < MIN_EDIT1_POSTCODE_LENGTH || key.length > MAX_EDIT1_POSTCODE_LENGTH) return []

	const candidates = new Set<string>()
	const hasNonOCRLetter = /[A-HJ-KM-NP-Z]/u.test(key)
	const hasOCRLetter = /[OIL]/u.test(key)

	// Map OCR letters in numeric-shaped postcodes to digits first.
	// More than one OCR letter cannot be repaired in a single edit.
	if (hasOCRLetter && !hasNonOCRLetter) {
		let ocrCount = 0

		for (const ch of key) {
			if (OCR_DIGIT_MAP[ch]) {
				ocrCount++
			}
		}

		if (ocrCount === 1) {
			for (let i = 0; i < key.length; i++) {
				const mapped = OCR_DIGIT_MAP[key[i]!]

				if (mapped) {
					candidates.add(`${key.slice(0, i)}${mapped}${key.slice(i + 1)}`)
				}
			}
		}

		candidates.delete(key)

		return [...candidates]
	}

	// OCR swaps for alphanumeric postcodes (such as GB or CA).
	if (hasNonOCRLetter) {
		for (let i = 0; i < key.length; i++) {
			const ch = key[i]!
			const toDigit = OCR_DIGIT_MAP[ch]

			if (toDigit) {
				candidates.add(`${key.slice(0, i)}${toDigit}${key.slice(i + 1)}`)
			}

			const toLetters = DIGIT_OCR_MAP[ch]

			if (toLetters) {
				for (const letter of toLetters) {
					candidates.add(`${key.slice(0, i)}${letter}${key.slice(i + 1)}`)
				}
			}
		}
	}

	// Adjacent character transpositions.
	for (let i = 0; i < key.length - 1; i++) {
		const left = key[i]!
		const right = key[i + 1]!

		if (left === right) continue

		candidates.add(`${key.slice(0, i)}${right}${left}${key.slice(i + 2)}`)
	}

	// Single-digit substitutions at every digit position.
	for (let i = 0; i < key.length; i++) {
		const ch = key[i]!

		if (ch < "0" || ch > "9") continue

		for (const digit of DIGITS) {
			if (digit === ch) continue

			candidates.add(`${key.slice(0, i)}${digit}${key.slice(i + 1)}`)
		}
	}

	candidates.delete(key)

	return [...candidates]
}

/**
 * Reports whether two postcode keys differ by a single corroborated postcode edit
 * (OCR swap, adjacent transposition, or single-digit substitution).
 */
export function isPostcodeOneEdit(
	country: string,
	left: string | null | undefined,
	right: string | null | undefined
): boolean {
	const leftKey = addressPostcodeKey(country, left)
	const rightKey = addressPostcodeKey(country, right)

	if (!leftKey || !rightKey || leftKey === rightKey) return false

	return (
		postcodeEdit1Candidates(country, leftKey).includes(rightKey) ||
		postcodeEdit1Candidates(country, rightKey).includes(leftKey)
	)
}
