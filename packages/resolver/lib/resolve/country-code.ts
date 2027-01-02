// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reads a country written as a code of three or more capitals: `USA`, `RUS`, `RMI`.
 *
 *   Two-letter codes stay out, because `CA`, `IN` and `LA` are also regions and cities.
 *
 *   The codes a country claims are its ISO 3166-1 alpha-3 code and the abbreviations
 *   the codex curates: `COUNTRY_ABBREVIATIONS` (`UAE`, `PNG`, `RMI`) and the
 *   capitalized entries of `COUNTRY_SURFACE_FORMS` (`GER`, `ROM`).
 *   With the ISO codes as the only claimed set, `UAE` would read as Mount Aue, an aerodrome
 *   in Papua New Guinea with one Wikipedia edition, because IATA assigns that code too.
 *
 *   The abbreviation table records what a country's own users write, and a code written
 *   for a country is read as that country wherever it is written: as a whole input here,
 *   and as a region in `readRegionCodeAsCountry`.
 *
 *   A code a country claims answers the country ahead of any airport holding the same IATA code.
 *   Of the 249 alpha-3 codes, 191 are also an airport's code in Wikidata's P238 file:
 *   `AUS` (Austin–Bergstrom), `FRA` (Frankfurt), `HND` (Tokyo Haneda), `USA` (Concord Regional).
 *
 *   `applyLandmark` lists that airport as the country's alternative.
 *   A code no country claims answers the airport: `SFO`, `LHR`, `DTW`.
 */

import {
	COUNTRY_ABBREVIATIONS,
	ISO2_TO_NAME,
	isTwoLetterCountryCode,
	matchCountry,
	matchSubdivision,
	matchSubdivisionsAnywhere,
	resolveCountryISO2,
} from "@mailwoman/codex/country"
import { countryDisplayNames } from "@mailwoman/codex/country/display-names"
import { overseasTerritoryForCountry } from "@mailwoman/codex/fr/code-postal"
import { collectNodes, firstNodeWhere, walkNodes } from "@mailwoman/core/decoder"
import type { ResolvedPlace, ResolverBackend } from "@mailwoman/core/resolver"
import { acceptPostcode } from "@mailwoman/postcode/country-formats"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { isLatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { decorateNode } from "#decorate-node"
import { POSTCODE_COUNTRY_COHERENCE_THRESHOLD_KM } from "#postcode/country-coherence"
import type { NodeTraceRecorder, ResolutionState } from "#resolve/passes"

const ABBREVIATIONS: ReadonlySet<string> = new Set(Object.values(COUNTRY_ABBREVIATIONS).flat())

const SUBDIVISION_POSTCODE_FALLBACK_KM = 250

const LOCALITY_VETO_FETCH_LIMIT = 20

const TRAILING_COUNTRY_RETAG_KEY = "trailing_country_retagged"

function hasNonZeroCoord(place: ResolvedPlace): boolean {
	return place.lat !== 0 || place.lon !== 0
}

function lastByEnd(nodes: readonly AddressNode[]): AddressNode {
	let last = nodes[0]!

	for (let i = 1; i < nodes.length; i++) {
		if (nodes[i]!.end > last.end) {
			last = nodes[i]!
		}
	}

	return last
}

/**
 * Returns distinct English lookup names for an ISO 3166-1 alpha-2 code: ICU `"en"`
 * display names followed by the canonical {@link ISO2_TO_NAME} entry.
 */
function englishCountryNames(iso2: string): string[] {
	const upper = iso2.toUpperCase()
	const out: string[] = []
	const seen = new Set<string>()

	for (const candidate of [...countryDisplayNames(upper, ["en"]), ISO2_TO_NAME.get(upper)]) {
		if (!candidate) continue

		const key = candidate.trim().toLowerCase()

		if (!key || seen.has(key)) continue

		seen.add(key)
		out.push(candidate)
	}

	return out
}

/**
 * Retries a missed scoped `country` lookup using the country's canonical English display names.
 *
 * Fires only when `query.text` itself names `query.country`
 * (or was retagged to it by {@link retagTrailingCountryLocality}), so an unrelated or unknown
 * country name under a caller's default country scope cannot spoof that default country.
 */
export async function maybeCountryDisplayNameFallback(
	backend: ResolverBackend,
	node: AddressNode,
	query: Parameters<ResolverBackend["findPlace"]>[0],
	placetype: string,
	candidates: ResolvedPlace[],
	rec: NodeTraceRecorder
): Promise<ResolvedPlace[]> {
	if (candidates.length || placetype !== "country" || !query.country) return candidates

	const targetISO2 = query.country.toUpperCase()
	const retagged = node.metadata?.[TRAILING_COUNTRY_RETAG_KEY]
	const writtenISO2 = (typeof retagged === "string" ? retagged.toUpperCase() : null) ?? resolveCountryISO2(query.text)

	if (writtenISO2 !== targetISO2) return candidates

	const originalLower = query.text.trim().toLowerCase()

	for (const displayName of englishCountryNames(targetISO2)) {
		if (displayName.trim().toLowerCase() === originalLower) continue

		const fallbackHits = (await backend.findPlace({ ...query, text: displayName })).filter(
			(candidate) => candidate.country?.toUpperCase() === targetISO2
		)

		if (fallbackHits.length) {
			rec.check("country_display_name_fallback")
			rec.stage("country_display_name_fallback", fallbackHits)

			return fallbackHits
		}
	}

	return candidates
}

/**
 * Returns the alpha-2 code of a country written as a code, or null for any other text.
 *
 * The text has to be the whole code in capitals, three or more characters, and not a subdivision code.
 * `AUS`, `HND` and `UAE` are countries.
 * `SFO`, `Aus` and `IN` are not.
 *
 * The codex holds the ISO 3166-1 alpha-3 codes and the curated abbreviations.
 * The registry's country records stay out of this module, because they'd add 51
 * KB to every browser bundle that holds the resolver.
 */
export function writtenCountryCode(written: string): string | null {
	const value = written.trim()

	if (!/^[\p{Lu}.]{3,}$/u.test(value) || matchSubdivision(value)) return null

	return matchCountry(value)?.iso2 ?? null
}

/**
 * Reads a region or subregion country abbreviation as the country, scoping the walk.
 *
 * `Anal Island, Likiep Atoll, RMI` parses `RMI` as a region.
 * `Bordeaux, St John, USVI` can parse `USVI` as a subregion.
 *
 * The parse stays unchanged for the caller, so the change applies to a copy of the tree.
 *
 * An ISO code stays a region here because `Fort Wayne, IND` abbreviates a US state.
 */
export function readRegionCodeAsCountry(tree: AddressTree): AddressTree {
	const isCountry = (node: AddressNode) => node.tag === "country"

	const isCode = (node: AddressNode) =>
		(node.tag === "region" || node.tag === "subregion") && ABBREVIATIONS.has(node.value.trim())

	if (firstNodeWhere(tree.roots, isCountry) || !firstNodeWhere(tree.roots, isCode)) return tree

	const copy = structuredClone(tree)

	firstNodeWhere(copy.roots, isCode)!.tag = "country"

	return copy
}

/**
 * Answers an input that's only a country code with that country, ahead of any reading the parse gave it.
 */
export async function applyCountryCode(roots: AddressNode[], raw: string, backend: ResolverBackend): Promise<void> {
	const written = raw.trim()
	const iso2 = writtenCountryCode(written)

	if (!iso2) return

	// The gazetteer doesn't hold every code, so the country's English names follow the written form.
	for (const text of [written, ...englishCountryNames(iso2)]) {
		const places = await backend.findPlace({ text, placetype: "country", country: iso2 })
		const place = places.find((candidate) => candidate.country === iso2)

		if (!place) continue

		const node: AddressNode = {
			tag: "country",
			value: written,
			start: 0,
			end: written.length,
			confidence: 1,
			children: [],
		}

		decorateNode(node, place, [])
		roots.splice(0, roots.length, node)

		return
	}
}

async function countryForTrailingValue(value: string, backend: ResolverBackend): Promise<string | null> {
	const direct = resolveCountryISO2(value)

	if (direct) return direct

	// Never look up two-letter abbreviations (bare or dotted) in WOF: aliases such as
	// French `RU` (Royaume-Uni) resolve to the wrong sovereign country.
	if (isTwoLetterCountryCode(value)) return null

	try {
		const hits = await backend.findPlace({ text: value, placetype: "country", limit: 2, exactOnly: true })

		const hit = hits.find(
			(candidate) => candidate.exactMatch && candidate.country && ISO2_TO_NAME.has(candidate.country.toUpperCase())
		)

		return hit?.country?.toUpperCase() ?? null
	} catch {
		return null
	}
}

async function postcodeResolvesInCountry(
	postcode: string,
	country: string,
	backend: ResolverBackend
): Promise<ResolvedPlace | null> {
	if (acceptPostcode(postcode, country) == null) return null

	try {
		const hits = await backend.findPlace({ text: postcode, placetype: "postalcode", country, limit: 2 })

		return hits.find(hasNonZeroCoord) ?? null
	} catch {
		return null
	}
}

async function postcodeLiesInSubdivision(
	postcode: string,
	subdivision: { country: string; name: string },
	backend: ResolverBackend
): Promise<boolean> {
	const pcHit = await postcodeResolvesInCountry(postcode, subdivision.country, backend)

	if (!pcHit) return false

	try {
		const regions = await backend.findPlace({
			text: subdivision.name,
			placetype: "region",
			country: subdivision.country,
			limit: 2,
			exactOnly: true,
		})

		const region = regions.find((candidate) => candidate.exactMatch && hasNonZeroCoord(candidate))

		// When the backend cannot supply the subdivision geometry, veto conservatively
		// so a US state code after a domestic ZIP cannot be misread as a foreign country.
		if (!region) return true

		if (isLatLonBounds(region.bbox)) {
			return latLonBoundsContain(region.bbox, pcHit.lat, pcHit.lon)
		}

		return haversine(region.lat, region.lon, pcHit.lat, pcHit.lon, "km") <= SUBDIVISION_POSTCODE_FALLBACK_KM
	} catch {
		return true
	}
}

/**
 * Re-reads a trailing `locality` node after a postcode as `country` when the postcode
 * corroborates that country and no real-city or subdivision homograph explains the token.
 *
 * Recovers addresses joined without commas such as `19 Rue ... Saint-Omer 62500 FR`,
 * `Regeringsgatan 48 Stockholm 111 47 SE`, and `Mainstockheimer Str. 3 Dettelbach 97337 DE`,
 * while keeping `17042 Lebanon`, `2346 Luxembourg`, `19801 DE`, and `90001 CA` untouched.
 *
 * Mutates a clone of `tree` so the caller's parsed tree remains unchanged.
 */
export async function retagTrailingCountryLocality(tree: AddressTree, backend: ResolverBackend): Promise<AddressTree> {
	if (firstNodeWhere(tree.roots, (node) => node.tag === "country" && node.value.trim())) return tree

	const nonEmpty = [...walkNodes(tree.roots)].filter((node) => node.value.trim().length > 0)

	if (nonEmpty.length < 2) return tree

	const postcodes = nonEmpty.filter((node) => node.tag === "postcode")

	if (!postcodes.length) return tree

	const trailing = lastByEnd(nonEmpty)

	if (trailing.tag !== "locality") return tree

	const lastPostcode = lastByEnd(postcodes)

	if (trailing.start < lastPostcode.end) return tree

	if (
		tree.raw.trim() &&
		trailing.end < tree.raw.length &&
		tree.raw.slice(trailing.end).replaceAll(/[\s.,;]+/gu, "").length
	) {
		return tree
	}

	const value = trailing.value.trim()
	const postcode = lastPostcode.value.trim()
	const iso2 = await countryForTrailingValue(value, backend)

	if (!iso2) return tree

	const effectiveCountry = overseasTerritoryForCountry(iso2, postcode) ?? iso2

	if (!(await postcodeResolvesInCountry(postcode, effectiveCountry, backend))) return tree

	for (const sub of matchSubdivisionsAnywhere(value)) {
		if (sub.country.toUpperCase() === effectiveCountry) continue

		if (await postcodeLiesInSubdivision(postcode, sub, backend)) return tree
	}

	// Veto when an earlier locality already pairs with the postcode in another country, protecting
	// trailing 2-letter province codes such as Italian `03100 Frosinone FR` or `50100 Firenze FI`.
	const checkedCountries = new Map<string, ResolvedPlace | null>()

	const postcodeInCountry = async (country: string): Promise<ResolvedPlace | null> => {
		const upper = country.toUpperCase()

		if (!checkedCountries.has(upper)) {
			checkedCountries.set(upper, await postcodeResolvesInCountry(postcode, upper, backend))
		}

		return checkedCountries.get(upper) ?? null
	}

	const earlierLocalities = nonEmpty.filter(
		(node) => node !== trailing && (node.tag === "locality" || node.tag === "dependent_locality")
	)

	try {
		for (const earlier of earlierLocalities) {
			const earlierHits = await backend.findPlace({
				text: earlier.value.trim(),
				placetype: "locality",
				postcode,
				limit: LOCALITY_VETO_FETCH_LIMIT,
				exactOnly: true,
			})

			for (const loc of earlierHits) {
				if (!loc.exactMatch || !hasNonZeroCoord(loc) || !loc.country) continue

				const locCountry = loc.country.toUpperCase()

				if (locCountry === effectiveCountry || locCountry === iso2) continue

				const pcHit = await postcodeInCountry(locCountry)

				if (
					pcHit &&
					haversine(pcHit.lat, pcHit.lon, loc.lat, loc.lon, "km") <= POSTCODE_COUNTRY_COHERENCE_THRESHOLD_KM
				) {
					return tree
				}
			}
		}

		// Veto when `(postcode, value)` is already a coherent `(postcode, locality)` pair in
		// any country (such as `17042 Lebanon`, `65265 Mexico`, or `2346 Luxembourg`).
		const localityHits = await backend.findPlace({
			text: value,
			placetype: "locality",
			postcode,
			limit: LOCALITY_VETO_FETCH_LIMIT,
			exactOnly: true,
		})

		for (const loc of localityHits) {
			if (!loc.exactMatch || !hasNonZeroCoord(loc) || !loc.country) continue

			const pcHit = await postcodeInCountry(loc.country)

			if (pcHit && haversine(pcHit.lat, pcHit.lon, loc.lat, loc.lon, "km") <= POSTCODE_COUNTRY_COHERENCE_THRESHOLD_KM) {
				return tree
			}
		}
	} catch {
		return tree
	}

	const copy = structuredClone(tree)

	const target = firstNodeWhere(
		copy.roots,
		(node) => node.tag === "locality" && node.start === trailing.start && node.end === trailing.end
	)

	if (!target) return tree

	target.tag = "country"
	target.metadata = { ...target.metadata, [TRAILING_COUNTRY_RETAG_KEY]: iso2 }

	return copy
}

/**
 * Returns an explicit country scope from the tree when it holds one unambiguous country node.
 *
 * Subdivision-like names (including AU `SA`) are ignored unless {@link retagTrailingCountryLocality}
 * already ruled out the subdivision against the address's postcode.
 */
function explicitCountryScope(roots: readonly AddressNode[]): string | null {
	const countryNodes = collectNodes(roots, (node) => node.tag === "country" && node.value.trim())

	if (countryNodes.length !== 1) return null

	const countryNode = countryNodes[0]!
	const retagged = countryNode.metadata?.[TRAILING_COUNTRY_RETAG_KEY]

	if (typeof retagged === "string" && ISO2_TO_NAME.has(retagged.toUpperCase())) {
		return retagged.toUpperCase()
	}

	const value = countryNode.value.trim()
	const iso2 = resolveCountryISO2(value)

	if (!iso2 || matchSubdivisionsAnywhere(value).length) return null

	return iso2
}

/**
 * Applies the tree's explicit country node to `state`, refining France plus an overseas
 * `97xxx`/`98xxx` postcode to that territory's ISO-2 code while keeping the country lookup on `FR`.
 */
export function applyExplicitCountryScope(
	roots: readonly AddressNode[],
	state: Pick<ResolutionState, "defaultCountry" | "postcode" | "overseasTerritoryScope">
): string | null {
	const writtenCountry = explicitCountryScope(roots)

	if (!writtenCountry) return null

	const overseasTerritory = overseasTerritoryForCountry(writtenCountry, state.postcode)

	if (
		state.defaultCountry?.source === "caller" &&
		(!overseasTerritory || state.defaultCountry.country.toUpperCase() !== writtenCountry)
	) {
		return null
	}

	const scopedCountry = overseasTerritory ?? writtenCountry

	if (overseasTerritory) {
		state.overseasTerritoryScope = { sovereign: writtenCountry, territory: overseasTerritory }
	}

	state.defaultCountry = { country: scopedCountry, source: "caller" }

	return scopedCountry
}
