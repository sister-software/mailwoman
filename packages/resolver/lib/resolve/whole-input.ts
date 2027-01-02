// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { walkNodes } from "@mailwoman/core/decoder"
import type { ResolvedPlace, ResolverBackend } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"

import { bareLocalityCandidates, type CapitalLevelProbe, shouldRegionYieldToLocality } from "#bare-toponym-race"
import { decorateNode } from "#decorate-node"

/**
 * A character that separates the parts of an address in some script.
 */
const SEPARATOR = /[\s,，、;；/|·・]/u

/**
 * Clause-level punctuation that separates address segments rather than words of one place name.
 */
const CLAUSE_SEPARATOR = /[,，、;；/|·・]/u

/**
 * Tags indicating a street- or unit-level address rather than a bare place name.
 */
const ADDRESS_TAGS: ReadonlySet<string> = new Set([
	"house_number",
	"postcode",
	"unit",
	"po_box",
	"street",
	"street_prefix",
	"street_prefix_particle",
	"street_suffix",
])

/**
 * Arbitrates a whole-input `region` or `macroregion` hit against a namesake
 * `locality` inside its extent (`ウェリントン`, `ロンドン`, `ブリュッセル`).
 */
async function preferLocalityOverWholeInputRegion(
	place: ResolvedPlace,
	others: readonly ResolvedPlace[],
	text: string,
	backend: ResolverBackend,
	capitalLevel?: CapitalLevelProbe
): Promise<{ winner: ResolvedPlace; alternatives: ResolvedPlace[] }> {
	if ((place.placetype !== "region" && place.placetype !== "macroregion") || !place.country) {
		return { winner: place, alternatives: [...others] }
	}

	const inRegionExtent = (candidate: ResolvedPlace): boolean =>
		!place.bbox || latLonBoundsContain(place.bbox, candidate.lat, candidate.lon)

	const sameCountryLoc =
		others.find(
			(candidate) =>
				(candidate.placetype === "locality" || candidate.placetype === "localadmin") &&
				candidate.exactMatch !== false &&
				candidate.country?.toUpperCase() === place.country?.toUpperCase() &&
				inRegionExtent(candidate)
		) ??
		(await bareLocalityCandidates(backend, text, place.country, 5)).find(inRegionExtent) ??
		null

	if (!shouldRegionYieldToLocality(place, sameCountryLoc, text, capitalLevel)) {
		return { winner: place, alternatives: [...others] }
	}

	const remaining = others.filter((candidate) => candidate.id !== sameCountryLoc!.id)

	return { winner: sameCountryLoc!, alternatives: [place, ...remaining] }
}

/**
 * Reads an input as one place when its whole text identifies that place.
 *
 * Handles unspaced names whose parts didn't resolve (`ミュンヘン`, `ウェリントン`, `裕廊东`),
 * and space-separated place names split across an unresolved fragment
 * and a `foreign-script` partial match (`בני ברק` → `בני` + `ברק`).
 * This runs after the landmark layer, so a venue the landmark layer knows keeps that answer.
 */
export async function applyWholeInputPlace(
	roots: AddressNode[],
	written: string,
	backend: ResolverBackend,
	country: string | null,
	capitalLevel?: CapitalLevelProbe
): Promise<void> {
	const text = written.trim()
	const nodes = [...walkNodes(roots)]

	if (!text) return

	const resolvedNodes = nodes.filter((node) => node.placeID)

	if (!SEPARATOR.test(text) && !resolvedNodes.length) {
		// A lone admin span already looked up its whole text, under the placetype and scope the walk applies.
		// Fragments and a venue span didn't.
		if (nodes.length < 2 && nodes[0]?.tag !== "venue") return

		const found = await backend.findPlace({ text, exactOnly: true, ...(country ? { country } : {}) }).catch(() => [])
		const [place, ...others] = found

		if (!place?.exactMatch) return

		const { winner, alternatives } = await preferLocalityOverWholeInputRegion(
			place,
			others,
			text,
			backend,
			capitalLevel
		)

		const whole = {
			tag: "locality",
			value: text,
			start: 0,
			end: text.length,
			confidence: 1,
			children: [],
		} as AddressNode

		decorateNode(whole, winner, alternatives)
		whole.metadata = { ...whole.metadata, whole_input_place: true }
		roots.splice(0, roots.length, whole)

		return
	}

	// Space-separated place name split by the parser (`בני ברק` → `בני` + `ברק`).
	// Rescue only when no clause separator or address tag is present, one span stayed unresolved,
	// resolved spans matched via `foreign-script`, and the whole text has a home-script `locality`.
	if (
		CLAUSE_SEPARATOR.test(text) ||
		nodes.length < 2 ||
		nodes.some((node) => ADDRESS_TAGS.has(node.tag)) ||
		resolvedNodes.length === nodes.length ||
		!resolvedNodes.every((node) => node.metadata?.["resolver_name_role"] === "foreign-script")
	) {
		return
	}

	const found = await backend
		.findPlace({ text, placetype: "locality", exactOnly: true, ...(country ? { country } : {}) })
		.catch(() => [])

	const [place, ...others] = found

	if (!place?.exactMatch || place.nameRole === "foreign-script" || (place.lat === 0 && place.lon === 0)) {
		return
	}

	const whole = { tag: "locality", value: text, start: 0, end: text.length, confidence: 1, children: [] } as AddressNode

	decorateNode(whole, place, others)
	whole.metadata = { ...whole.metadata, whole_input_place: true }
	roots.splice(0, roots.length, whole)
}
