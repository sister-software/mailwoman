// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The bare-toponym admin race.
 *
 *   This is the policy for a query that's one bare name ("Japan", "Georgia").
 *   The locality placetype filter makes country/region namesakes unreachable at any rank,
 *   so the resolver's lookup runs these side races for the tree's lone locality-tagged span
 *   and promotes an admin namesake under the rules each prober documents.
 *
 *   Split from `resolve.ts` so the walk file holds the walk and this one holds the race policy.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import type { PlacetypeMap } from "@mailwoman/codex/labels/placetype-map"
import { loneValueNode } from "@mailwoman/core/decoder"
import type { ResolvedPlace, ResolverBackend } from "@mailwoman/core/resolver"
import { OutcomeRequestError } from "@mailwoman/core/resolver/outcome"
import { PLACETYPE_SPECIFICITY } from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"

/**
 * The tree's single value-containing node when it is locality-tagged, else null.
 *
 * This is the bare-toponym shape whose country-placetype sibling race `#lookupAndPick` runs.
 *
 * A bare name the parser tagged `locality` can refer to a country ("Japan", "China", because
 * single country toponyms are out of the parser's training distribution), and the locality
 * placetype filter makes the country row unreachable regardless of how the ranking would order it.
 * Any second value-containing node makes the input address-shaped and the race stays off.
 *
 * `dependent_locality` maps to the same placetype but is an address-interior tag,
 * so only a literal `locality` qualifies.
 */
export function loneBareLocalityNode(tree: AddressTree, placetypeMap: PlacetypeMap): AddressNode | null {
	if (placetypeMap["locality" as ComponentTag] !== "locality") return null
	const lone = loneValueNode(tree)

	return lone?.tag === "locality" ? lone : null
}

/**
 * The tree's single value-containing node when it is `region`-tagged and maps to `region`, else null.
 *
 * Symmetric counterpart to {@link loneBareLocalityNode}: a bare city or capital the parser
 * tagged `region` ("Kharkiv", "Riyadh", "Tokyo") otherwise stays trapped at the region centroid
 * because the region placetype filter makes the namesake city unreachable.
 */
export function loneBareRegionNode(tree: AddressTree, placetypeMap: PlacetypeMap): AddressNode | null {
	if (placetypeMap["region" as ComponentTag] !== "region") return null
	const lone = loneValueNode(tree)

	return lone?.tag === "region" ? lone : null
}

/**
 * The tree's single value-containing node when it is `country`-tagged and maps to `country`, else null.
 *
 * Allows a bare national-capital name that matched a country only via an alias
 * ("Tunis" → "Tunisia") to arbitrate against the capital city of that country.
 */
export function loneBareCountryNode(tree: AddressTree, placetypeMap: PlacetypeMap): AddressNode | null {
	if (placetypeMap["country" as ComponentTag] !== "country") return null
	const lone = loneValueNode(tree)

	return lone?.tag === "country" ? lone : null
}

/**
 * The log-population dominance a bare region namesake must hold over the locality winner
 * before the bare-toponym race promotes it.
 *
 * The value is DECISIVE_MARGIN_LOG10 from the ablation-expectation model, restated here
 * because the resolver package cannot import the eval harness.
 * If that measured value moves, move this with it.
 */
export const BARE_REGION_DOMINANCE_LOG10 = 0.5

/**
 * Log10(population + 1), 0 when the backend has no population value.
 *
 * The saturation-free magnitude the bare-region dominance rule compares
 * (prominence caps at the backend's populationBoost and erases exactly the margins this rule needs).
 */
export function logPopulation(place: ResolvedPlace): number {
	return Math.log10((place.population ?? 0) + 1)
}

/**
 * The larger-population admin namesake of the two side races, or null when neither ran or hit.
 */
export function pickLargerAdmin(country: ResolvedPlace | null, region: ResolvedPlace | null): ResolvedPlace | null {
	if (!country) return region

	if (!region) return country

	return logPopulation(region) > logPopulation(country) ? region : country
}

/**
 * Alias roles the side races refuse to answer through.
 *
 * A lone bare token that only reaches a place via an abbreviation row ("Tó" folds onto Toledo's "TO")
 * or a translation-gloss row didn't identify that place.
 * The role-NULL exonym tier stays open, so 格鲁吉亚 can win the country race through its display-name alias.
 *
 * An artifact without the role column ignores the exclusion and the races behave as before.
 */
const BARE_RACE_EXCLUDED_NAME_ROLES: readonly string[] = ["abbr", "gloss"]

const SHORT_ASCII_CODE_PATTERN = /^[A-Za-z]{1,2}$/u

/**
 * Reports whether `text` is a one- or two-letter ASCII code (`CA`, `TX`, `NY`).
 *
 * Non-Latin two-character strings (`전주`, `대구`, `東京`) write full place names.
 */
function isShortASCIICode(text: string): boolean {
	return SHORT_ASCII_CODE_PATTERN.test(text.trim())
}

/**
 * Alias roles excluded when probing the locality band for a `region`-tagged toponym.
 *
 * One- and two-letter ASCII strings exclude `abbr` and `gloss` so state codes
 * (`CA`, `TX`) never resolve through an abbreviation alias.
 * Longer names (`Turkmenabat`) and non-Latin names (`전주`) keep `abbr` open.
 */
export function localityRaceExcludedRoles(text: string): readonly string[] {
	return isShortASCIICode(text) ? BARE_RACE_EXCLUDED_NAME_ROLES : ["gloss"]
}

const CAPITAL_LEVEL_ADMIN1 = 1
const CAPITAL_LEVEL_NATIONAL = 2
const ADMIN1_CAPITAL_DOMINANCE_LOG10 = 0.7
const ADMIN1_CAPITAL_SMALL_REGION_LOG10 = Math.log10(1_500_000 + 1)

/**
 * Saturation-free log10 magnitude for a place: `logPopulation` when `population` is populated,
 * falling back to `prominence` or `score` for nodes reconstructed through `placeOfNode`.
 */
function logMagnitude(place: ResolvedPlace): number {
	if (place.population != null && place.population > 0) return logPopulation(place)

	if (typeof place.prominence === "number" && place.prominence > 0) return place.prominence

	return place.score > 0 ? place.score : 0
}

/**
 * Capital-level callback shape matching {@link ResolveOpts.capitalLevel}.
 */
export type CapitalLevelProbe = (place: { name: string; country: string | null; lat: number; lon: number }) => number

function maxCapitalLevel(
	locality: ResolvedPlace,
	queryText: string,
	capitalLevel: CapitalLevelProbe | undefined
): number {
	if (!capitalLevel) return 0

	return Math.max(
		capitalLevel({ name: locality.name, country: locality.country, lat: locality.lat, lon: locality.lon }),
		capitalLevel({ name: queryText, country: locality.country, lat: locality.lat, lon: locality.lon })
	)
}

/**
 * Decides whether a resolved `region` candidate should yield to a namesake
 * `locality` candidate in the same country.
 *
 * Shared by the bare-toponym race (`Kharkiv`, `Riyadh`, `Tokyo`, `Timbuktu`) and country-qualified
 * `(region, country)` arbitration (`Buenos Aires, Argentina`, `Kyiv, Ukraine`).
 * Non-eponymous regions (`California`, `Texas`, `Ontario`, `Bavaria`, `Catalonia`, `New South Wales`,
 * `Pembrokeshire`, `Queensland`, `Hokkaido`, `Georgia`) either have no same-country namesake
 * locality or dominate any non-capital namesake by well over `BARE_REGION_DOMINANCE_LOG10`.
 */
export function shouldRegionYieldToLocality(
	region: ResolvedPlace,
	locality: ResolvedPlace | null | undefined,
	queryText: string,
	capitalLevel?: CapitalLevelProbe
): boolean {
	if (!locality || locality.exactMatch === false || (locality.lat === 0 && locality.lon === 0)) return false

	if (!region.country || !locality.country || region.country.toUpperCase() !== locality.country.toUpperCase()) {
		return false
	}

	// Preserve 2-letter ASCII region/state codes ("CA", "TX", "NY") as regions when the region itself resolved.
	if (isShortASCIICode(queryText)) return false

	const cap = maxCapitalLevel(locality, queryText, capitalLevel)

	if (cap >= CAPITAL_LEVEL_NATIONAL) return true

	const locMag = logMagnitude(locality)

	if (locMag <= 0) return false

	const regMag = logMagnitude(region)
	const logMargin = regMag - locMag

	if (logMargin < BARE_REGION_DOMINANCE_LOG10) return true

	if (cap >= CAPITAL_LEVEL_ADMIN1) {
		return logMargin < ADMIN1_CAPITAL_DOMINANCE_LOG10 || regMag < ADMIN1_CAPITAL_SMALL_REGION_LOG10
	}

	return false
}

function foldForExactName(text: string): string {
	return text
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/[.,'’]/g, "")
		.replaceAll(/\s+/g, " ")
		.trim()
}

/**
 * Decides whether a bare `country`-tagged node that matched a country only via a non-primary
 * alias (e.g. `Tunis` or `تونس` matching `Tunisia`, or `新加坡` matching `Singapore`)
 * should yield to the same country's national capital locality.
 */
export function shouldCountryAliasYieldToCapital(
	countryPlace: ResolvedPlace,
	locality: ResolvedPlace | null | undefined,
	queryText: string,
	capitalLevel?: CapitalLevelProbe
): boolean {
	if (!locality || locality.exactMatch === false || (locality.lat === 0 && locality.lon === 0)) return false

	if (
		!countryPlace.country ||
		!locality.country ||
		countryPlace.country.toUpperCase() !== locality.country.toUpperCase()
	) {
		return false
	}

	if (foldForExactName(countryPlace.name) === foldForExactName(queryText)) return false

	return maxCapitalLevel(locality, queryText, capitalLevel) >= CAPITAL_LEVEL_NATIONAL
}

/**
 * Exact `locality` (or `localadmin`) candidates for a bare `region`- or `country`-tagged toponym.
 */
export async function bareLocalityCandidates(
	backend: ResolverBackend,
	text: string,
	scopedCountry: string | undefined,
	limit = 5
): Promise<ResolvedPlace[]> {
	try {
		const hits = await backend.findPlace({
			text,
			placetype: "locality",
			limit,
			exactOnly: true,
			excludeNameRoles: localityRaceExcludedRoles(text),
			...(scopedCountry ? { country: scopedCountry } : {}),
		})

		return hits.filter(
			(top) =>
				(top.placetype === "locality" || top.placetype === "localadmin") &&
				top.exactMatch !== false &&
				!(top.lat === 0 && top.lon === 0)
		)
	} catch {
		return []
	}
}

/**
 * The best `country`-placetype row for a bare toponym span, or null.
 *
 * `scopedCountry` is the same hard filter the locality query ran under.
 * An explicit caller scope therefore bounds this race too
 * (a foreign country row cannot outrank inside an explicit scope), while the
 * bare-locality posture's withheld scope leaves it worldwide.
 *
 * This race uses exact matches only.
 * The fuzzy tier recovers typos in address spans.
 *
 * A fuzzy country match is a guess this race must never promote.
 *
 * Abbreviation/gloss alias rows never enter ({@link BARE_RACE_EXCLUDED_NAME_ROLES}).
 */
export async function bareCountryCandidate(
	backend: ResolverBackend,
	text: string,
	scopedCountry: string | undefined
): Promise<ResolvedPlace | null> {
	return probeBareRace(backend, text, "country", ["country"], scopedCountry)
}

/**
 * The top exact row of one placetype band for a bare toponym, or null.
 *
 * Every side race shares these rules: one row, abbreviation and gloss aliases excluded,
 * the locality query's scope, an exact match, and a located coordinate.
 *
 * The placetype check is required.
 * A backend may ignore the filter, as test stubs or a partial implementation could,
 * and hand a race a locality row that would then demote the real pick.
 *
 * A failed probe returns null, so a side race never aborts the primary lookup.
 */
async function probeBareRace(
	backend: ResolverBackend,
	text: string,
	placetype: string,
	accepted: readonly string[],
	scopedCountry: string | undefined
): Promise<ResolvedPlace | null> {
	try {
		const hits = await backend.findPlace({
			text,
			placetype,
			limit: 1,
			exactOnly: true,
			excludeNameRoles: BARE_RACE_EXCLUDED_NAME_ROLES,
			...(scopedCountry ? { country: scopedCountry } : {}),
		})

		const top = hits[0]

		return top && accepted.includes(top.placetype) && top.exactMatch !== false && !(top.lat === 0 && top.lon === 0)
			? top
			: null
	} catch {
		return null
	}
}

/**
 * The best `region`-placetype row for a bare toponym span, or null.
 *
 * The sibling of {@link #bareCountryCandidate} for the US-state class
 * (bare "Georgia"/"Texas" the parser tags `locality`).
 *
 * Uses the same interface.
 * The locality query's country filter bounds it.
 *
 * It accepts exact matches only with abbreviation and gloss rows excluded.
 * The placetype check guards partial backends.
 *
 * The `place_abbr`-staged region abbreviations (bare "TX"/"CA") are role-NULL
 * primaries and stay fully reachable.
 *
 * The exclusion removes only abbreviation aliases like Toledo's "TO".
 */
export async function bareRegionCandidate(
	backend: ResolverBackend,
	text: string,
	scopedCountry: string | undefined
): Promise<ResolvedPlace | null> {
	return probeBareRace(backend, text, "region", ["region", "macroregion"], scopedCountry)
}

/**
 * The sub-locality placetypes {@link bareSublocalityCandidate} probes, coarse to fine:
 * every Who's On First placetype finer than `locality` through `microhood`.
 */
export const BARE_SUBLOCALITY_BANDS: readonly string[] = Object.entries(PLACETYPE_SPECIFICITY)
	.filter(
		([, rank]) =>
			rank != null && rank > PLACETYPE_SPECIFICITY["locality"]! && rank <= PLACETYPE_SPECIFICITY["microhood"]!
	)
	.toSorted((a, b) => (a[1] as number) - (b[1] as number))
	.map(([placetype]) => placetype)

/**
 * The best sub-locality row for a bare toponym with no locality row, or null.
 *
 * A whole-input name such as `Buckingham Palace` can be a Who's On First `neighbourhood` row.
 * The locality placetype filter makes that row unreachable.
 *
 * The resolver would otherwise shorten the span and answer a different place.
 *
 * Bands are probed coarse to fine, and the first exact hit with a coordinate wins.
 * The same scope, exact-match and alias-role rules as the country and region races apply.
 */
export async function bareSublocalityCandidate(
	backend: ResolverBackend,
	text: string,
	scopedCountry: string | undefined
): Promise<ResolvedPlace | null> {
	for (const placetype of BARE_SUBLOCALITY_BANDS) {
		const top = await probeBareRace(backend, text, placetype, [placetype], scopedCountry)

		if (top) return top
	}

	return null
}

/**
 * Exact, located sub-locality rows for a country-scoped `locality` query that found no locality.
 *
 * Probes {@link BARE_SUBLOCALITY_BANDS} coarse to fine and returns the first band with exact hits.
 * Keeps the query's country, limit, qualifiers, bias, and outcome filters while excluding
 * abbreviation and gloss aliases ({@link BARE_RACE_EXCLUDED_NAME_ROLES}).
 */
export async function scopedSublocalityCandidates(
	backend: ResolverBackend,
	query: Parameters<ResolverBackend["findPlace"]>[0]
): Promise<ResolvedPlace[]> {
	for (const band of BARE_SUBLOCALITY_BANDS) {
		try {
			const hits = await backend.findPlace({
				...query,
				placetype: band,
				exactOnly: true,
				excludeNameRoles: BARE_RACE_EXCLUDED_NAME_ROLES,
			})

			const exact = hits.filter((c) => c.placetype === band && c.exactMatch !== false && !(c.lat === 0 && c.lon === 0))

			if (exact.length) return exact
		} catch (error) {
			if (error instanceof OutcomeRequestError) throw error
		}
	}

	return []
}

/**
 * The place a bare toponym with no locality row resolves to, or null.
 *
 * It returns the place with the trace check, pick source and node metadata that record the pick.
 *
 * The larger admin namesake from the country and region races wins first.
 * A sub-locality namesake is probed only when neither race hit.
 */
export async function emptyLocalityPick(
	backend: ResolverBackend,
	text: string,
	scopedCountry: string | undefined,
	bareCountry: ResolvedPlace | null,
	bareRegion: ResolvedPlace | null
): Promise<{
	place: ResolvedPlace
	check: string
	source: "empty_admin" | "bare_sublocality"
	metadata: Record<string, boolean>
} | null> {
	const admin = pickLargerAdmin(bareCountry, bareRegion)

	if (admin) {
		return {
			place: admin,
			check: "empty_admin_pick",
			source: "empty_admin",
			metadata: admin === bareRegion ? { bare_region_repick: true } : { bare_country_repick: true },
		}
	}

	const sublocality = await bareSublocalityCandidate(backend, text, scopedCountry)

	return sublocality
		? {
				place: sublocality,
				check: "bare_sublocality_pick",
				source: "bare_sublocality",
				metadata: { bare_sublocality_pick: true },
			}
		: null
}

/**
 * The place a bare `region`-tagged toponym with no region row resolves to, or null.
 *
 * Checks `country` and `locality` side races first, choosing the larger-population
 * namesake, then probes sub-localities when neither hits.
 */
export async function emptyRegionPick(
	backend: ResolverBackend,
	text: string,
	scopedCountry: string | undefined,
	bareCountry: ResolvedPlace | null,
	bareLocality: ResolvedPlace | null
): Promise<{
	place: ResolvedPlace
	check: string
	source: "empty_admin" | "bare_locality" | "bare_sublocality"
	metadata: Record<string, boolean>
} | null> {
	if (bareCountry && (!bareLocality || logPopulation(bareCountry) > logPopulation(bareLocality))) {
		return {
			place: bareCountry,
			check: "empty_admin_pick",
			source: "empty_admin",
			metadata: { bare_country_repick: true },
		}
	}

	if (bareLocality) {
		return {
			place: bareLocality,
			check: "bare_locality_repick",
			source: "bare_locality",
			metadata: { bare_locality_repick: true },
		}
	}

	const sublocality = await bareSublocalityCandidate(backend, text, scopedCountry)

	return sublocality
		? {
				place: sublocality,
				check: "bare_sublocality_pick",
				source: "bare_sublocality",
				metadata: { bare_sublocality_pick: true },
			}
		: null
}

/**
 * The winning replacement produced by bare-toponym admin arbitration.
 */
export interface BareRepickResult {
	place: ResolvedPlace
	check: "bare_country_repick" | "bare_region_repick" | "bare_locality_repick"
	source: "bare_country" | "bare_region" | "bare_locality"
}

/**
 * Probes the sibling admin bands (`country`, `region`, `locality`) for a bare toponym span.
 */
export async function probeBareToponymSides(
	backend: ResolverBackend,
	params: {
		text: string
		scopedCountry: string | undefined
		softCountry: string | null
		retrieveSoft: boolean
		limit: number
		isBareLocalityRace: boolean
		isBareRegionRace: boolean
	}
): Promise<{
	bareCountry: ResolvedPlace | null
	bareRegion: ResolvedPlace | null
	bareLocalities: ResolvedPlace[]
}> {
	const { text, scopedCountry, softCountry, retrieveSoft, limit, isBareLocalityRace, isBareRegionRace } = params

	const bareCountry =
		isBareLocalityRace || (isBareRegionRace && !isShortASCIICode(text))
			? await bareCountryCandidate(backend, text, scopedCountry)
			: null

	const bareRegion = isBareLocalityRace ? await bareRegionCandidate(backend, text, scopedCountry) : null

	if (!isBareRegionRace) {
		return { bareCountry, bareRegion, bareLocalities: [] }
	}

	const bareLocalities = await bareLocalityCandidates(backend, text, scopedCountry, limit)

	if (softCountry && !scopedCountry && retrieveSoft) {
		const seen = new Set(bareLocalities.map((c) => c.id))
		const softHits = await bareLocalityCandidates(backend, text, softCountry, limit)

		for (const hit of softHits) {
			if (!seen.has(hit.id)) {
				bareLocalities.push(hit)
			}
		}
	}

	return { bareCountry, bareRegion, bareLocalities }
}

/**
 * Arbitrates the winning candidate of a bare single-node lookup (`locality`, `region`, or `country`)
 * against sibling admin bands (`country`, `region`, `locality`).
 */
export async function arbitrateBareToponymRepick(
	backend: ResolverBackend,
	params: {
		top: ResolvedPlace
		ranked: readonly ResolvedPlace[]
		text: string
		isBareLocalityRace: boolean
		isBareAdminForRegionCheck: boolean
		isBareCountryRace: boolean
		bareCountry: ResolvedPlace | null
		bareRegion: ResolvedPlace | null
		bareLocalityRanked: readonly ResolvedPlace[]
		bareLocalityPromoted: ResolvedPlace | null
		capitalLevel?: CapitalLevelProbe
	}
): Promise<BareRepickResult | null> {
	const {
		top,
		ranked,
		text,
		isBareLocalityRace,
		isBareAdminForRegionCheck,
		isBareCountryRace,
		bareCountry,
		bareRegion,
		bareLocalityRanked,
		bareLocalityPromoted,
		capitalLevel,
	} = params

	if (bareCountry && (bareCountry.prominence ?? bareCountry.score) > (top.prominence ?? top.score)) {
		return { place: bareCountry, check: "bare_country_repick", source: "bare_country" }
	}

	if (
		isBareLocalityRace &&
		bareRegion &&
		logPopulation(bareRegion) >= logPopulation(top) + BARE_REGION_DOMINANCE_LOG10
	) {
		const sameCountryLoc = bareRegion.country
			? (ranked.find(
					(c) =>
						(c.placetype === "locality" || c.placetype === "localadmin") &&
						c.exactMatch !== false &&
						c.country?.toUpperCase() === bareRegion.country?.toUpperCase()
				) ??
				(top.country?.toUpperCase() === bareRegion.country.toUpperCase()
					? top
					: ((await bareLocalityCandidates(backend, text, bareRegion.country, 2))[0] ?? null)))
			: top

		if (!shouldRegionYieldToLocality(bareRegion, sameCountryLoc ?? top, text, capitalLevel)) {
			return { place: bareRegion, check: "bare_region_repick", source: "bare_region" }
		}
	}

	if (isBareAdminForRegionCheck && (top.placetype === "region" || top.placetype === "macroregion") && top.country) {
		const sameCountryLoc =
			ranked.find(
				(c) =>
					(c.placetype === "locality" || c.placetype === "localadmin") &&
					c.exactMatch !== false &&
					c.country?.toUpperCase() === top.country?.toUpperCase()
			) ??
			bareLocalityRanked.find((c) => c.country?.toUpperCase() === top.country?.toUpperCase()) ??
			(await bareLocalityCandidates(backend, text, top.country, 2))[0] ??
			null

		if (shouldRegionYieldToLocality(top, sameCountryLoc, text, capitalLevel)) {
			return {
				place: bareLocalityPromoted ?? sameCountryLoc!,
				check: "bare_locality_repick",
				source: "bare_locality",
			}
		}
	}

	if (isBareCountryRace && top.placetype === "country" && top.country) {
		const [sameCountryLoc] = await bareLocalityCandidates(backend, text, top.country, 2)

		if (shouldCountryAliasYieldToCapital(top, sameCountryLoc, text, capitalLevel)) {
			return { place: sameCountryLoc!, check: "bare_locality_repick", source: "bare_locality" }
		}
	}

	return null
}
