// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * English street-key variant helpers shared by {@link streetKeyVariants}.
 */

import { AbbreviationToDirectional, DirectionalToAbbreviationMap } from "@mailwoman/codex/us/street/directional"
import { US_STREET_SUFFIX_LOOKUP } from "@mailwoman/codex/us/street/suffix"

import type { StreetKey } from "#labels/street/normalize"

const CANONICAL_TYPE_WORDS: ReadonlySet<string> = new Set(
	[...US_STREET_SUFFIX_LOOKUP.values()].map((v) => v.toLowerCase())
)

const KEY_DIRECTIONAL_SET: ReadonlySet<string> = new Set(
	[...AbbreviationToDirectional.values()].map((name) => name.toLowerCase().replaceAll(" ", ""))
)

/**
 * Token count of a two-token proper-name street whose trailing intercardinal is
 * spaced into two words (`Broadway North East`).
 */
const SPACED_INTERCARDINAL_TOKEN_COUNT = 3

/**
 * Route and lot prefixes that never treat a following directional letter as a compass
 * suffix in a two-token street name (for example `CR E` or `Lot N`).
 */
const TWO_TOKEN_TRAILING_DIRECTIONAL_DISALLOWED_HEADS: ReadonlySet<string> = new Set([
	"cr",
	"cth",
	"sr",
	"co",
	"us",
	"county",
	"state",
	"route",
	"rte",
	"pier",
	"lot",
])

/**
 * Canonical USPS topographic and natural-feature words that appear abbreviated mid-street before a
 * thoroughfare suffix (`Little Crk Xing` → `little creek crossing`, `Oak Rdg Rd` → `oak ridge road`).
 *
 * This restriction to feature words keeps doubled road-suffix tails
 * (`Saint Pauls PL St` → `saint pauls place`) unchanged.
 */
export const INTERIOR_FEATURE_CANONICALS: ReadonlySet<string> = new Set([
	"beach",
	"bluff",
	"bluffs",
	"branch",
	"brook",
	"brooks",
	"burg",
	"canyon",
	"cliff",
	"cliffs",
	"cove",
	"coves",
	"creek",
	"crest",
	"dale",
	"falls",
	"field",
	"fields",
	"ford",
	"fords",
	"forest",
	"fork",
	"forks",
	"glen",
	"glens",
	"grove",
	"groves",
	"harbor",
	"harbors",
	"haven",
	"hill",
	"hills",
	"hollow",
	"island",
	"islands",
	"knoll",
	"knolls",
	"lake",
	"lakes",
	"meadow",
	"meadows",
	"mill",
	"mills",
	"mountain",
	"mountains",
	"orchard",
	"pine",
	"pines",
	"plain",
	"plains",
	"point",
	"points",
	"prairie",
	"ranch",
	"rapids",
	"ridge",
	"ridges",
	"river",
	"shoal",
	"shoals",
	"shore",
	"shores",
	"spring",
	"springs",
	"stream",
	"summit",
	"valley",
	"valleys",
	"view",
	"views",
	"well",
	"wells",
])

function headAllowsTrailingDirectional(head: string): boolean {
	return (
		!US_STREET_SUFFIX_LOOKUP.has(head) &&
		!CANONICAL_TYPE_WORDS.has(head) &&
		!TWO_TOKEN_TRAILING_DIRECTIONAL_DISALLOWED_HEADS.has(head) &&
		!KEY_DIRECTIONAL_SET.has(head) &&
		!AbbreviationToDirectional.has(head.toUpperCase())
	)
}

/**
 * Appends trailing directional expansions and abbreviations for two-token proper-name streets
 * (`Broadway E` ↔ `Broadway East`) and spaced intercardinals (`Broadway North East`).
 */
export function appendTwoTokenDirectionalVariants(tokens: readonly string[], variants: StreetKey[]): void {
	if (tokens.length === 2) {
		const head = tokens[0]!
		const tail = tokens[1]!

		if (!headAllowsTrailingDirectional(head)) return

		const expandedDir = AbbreviationToDirectional.get(tail.toUpperCase())?.toLowerCase().replaceAll(" ", "")

		if (expandedDir) {
			const candidate = `${head} ${expandedDir}` as StreetKey

			if (!variants.includes(candidate)) {
				variants.push(candidate)
			}

			return
		}

		const abbrevDir = DirectionalToAbbreviationMap.get(tail.toUpperCase())?.toLowerCase()

		if (abbrevDir) {
			const candidate = `${head} ${abbrevDir}` as StreetKey

			if (!variants.includes(candidate)) {
				variants.push(candidate)
			}
		}

		return
	}

	if (
		tokens.length === SPACED_INTERCARDINAL_TOKEN_COUNT &&
		/^(north|south)$/.test(tokens[1]!) &&
		/^(east|west)$/.test(tokens[2]!)
	) {
		const head = tokens[0]!

		if (!headAllowsTrailingDirectional(head)) return

		const merged = `${head} ${tokens[1]}${tokens[2]}` as StreetKey
		const abbrev = `${head} ${tokens[1]![0]}${tokens[2]![0]}` as StreetKey

		if (!variants.includes(merged)) {
			variants.push(merged)
		}

		if (!variants.includes(abbrev)) {
			variants.push(abbrev)
		}
	}
}
