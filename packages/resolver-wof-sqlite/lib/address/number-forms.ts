// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { NumberMatchKind } from "@mailwoman/core/resolver"
import { isJoinedHouseNumber } from "@mailwoman/match/address-point"

import { streetKeyRulesOf, type StreetLocale } from "#labels/street/normalize"

/**
 * One house-number form yielded by {@link houseNumberForms}, paired with how it
 * relates to the query's normalized number.
 */
export interface HouseNumberForm {
	number: string
	match: NumberMatchKind
}

/**
 * The forms a normalized house number is probed under, the written form first,
 * each later form tried only after every earlier one missed.
 *
 * - Under `us`, a hyphenated number that cannot be a range is joined: Hawaii's
 *   `19-4074` is stored as `194074` by some sources.
 *   This runs ahead of the range form, because that form reads it as house number 19.
 *   Other locales skip joining so `9-1` falls back to `9` instead of rewriting to `91`.
 * - A grid number leads with a compass letter, and `n3971` maps to `n 3971`.
 * - A range such as `385-387` falls back to its low end, since registers store one point.
 * - A number with one letter retries the other spacing, then the bare number:
 *   BAN stores `3 a`, while G-NAF and most OpenAddresses sources store `3a`.
 * - Under `zh`, `14之12` and `30附40` fall back to `14` and `30`, which is approximate.
 * - Under a locale with repetition indexes (`fr`), `3bis`, `3 bis`, `3 b`, and `3b` are one number:
 *   the spaced word, joined word, spaced letter, and joined letter are tried before the bare number.
 *   BAN stores `3 bis` across most of France and `3 b` in Paris.
 *   The bare number is an approximate answer.
 *
 * Both address readers call this, so they try one number in one order.
 */
export function* houseNumberForms(number: string, locale: StreetLocale): Generator<HouseNumberForm> {
	yield { number, match: "written" }

	const rules = streetKeyRulesOf(locale)
	const indexes = rules.houseNumberRepetition
	const repetition = indexes ? repetitionForms(number, indexes) : null

	if (repetition) {
		for (const form of repetition) {
			if (form.number !== number) {
				yield form
			}
		}

		return
	}

	// Probe designator-prefixed spellings before approximate base fallbacks so pre-existing
	// extracts storing literal `no. 19` or `nomor 57` return an exact respelled hit.
	if (rules.houseNumberDesignatorPrefixes) {
		for (const prefix of rules.houseNumberDesignatorPrefixes) {
			const prefixed = `${prefix}${number}`

			if (prefixed !== number) {
				yield { number: prefixed, match: "respelled" }
			}
		}
	}

	if (rules.joinedHyphenatedHouseNumber && isJoinedHouseNumber(number)) {
		yield { number: number.replace("-", ""), match: "respelled" }
	}

	const grid = /^([nesw])(?:\s+)?(\d+)$/.exec(number)

	if (grid) {
		yield {
			number: number.includes(" ") ? `${grid[1]}${grid[2]}` : `${grid[1]} ${grid[2]}`,
			match: "respelled",
		}
	}

	const low = /^(\d+[a-z]?)-\d+[a-z]?$/.exec(number)?.[1]

	if (low) {
		yield { number: low, match: "base" }
	}

	const joined = /^(\d+)\s+([a-z])$/.exec(number)
	const spaced = /^(\d+)([a-z])$/.exec(number)

	if (joined) {
		yield { number: `${joined[1]}${joined[2]}`, match: "respelled" }
		yield { number: joined[1]!, match: "base" }
	} else if (spaced) {
		yield { number: `${spaced[1]} ${spaced[2]}`, match: "respelled" }
		yield { number: spaced[1]!, match: "base" }
	}

	const base = streetKeyRulesOf(locale).houseNumberBase?.exec(number)?.[1]

	if (base) {
		yield { number: base, match: "base" }
	}
}

/**
 * The spellings of a number written with a repetition index, in probe order,
 * or `null` when the number ends in no index.
 *
 * An index is written as its word or its first letter, spaced or joined.
 */
function repetitionForms(number: string, indexes: readonly string[]): HouseNumberForm[] | null {
	const match = /^(\d+)\s*([a-z]+)$/.exec(number)
	const digits = match?.[1]
	const suffix = match?.[2]

	if (!digits || !suffix) return null

	const word = indexes.find((index) => index === suffix || index[0] === suffix)

	if (!word) return null

	return [
		{ number: `${digits} ${word}`, match: "respelled" },
		{ number: `${digits}${word}`, match: "respelled" },
		{ number: `${digits} ${word[0]}`, match: "respelled" },
		{ number: `${digits}${word[0]}`, match: "respelled" },
		{ number: digits, match: "base" },
	]
}
