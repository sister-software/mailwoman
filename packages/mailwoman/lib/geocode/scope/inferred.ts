// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The country-scope decision of one geocode: whether the scope a caller or a locale
 * supplied reaches the resolver as a filter, as a ranking preference, or is withheld.
 *
 * Only a locale-inferred scope ever yields, and it yields only to evidence in the address.
 * A caller's scope passes through unchanged.
 *
 * The locale head's country is evidence the text is foreign-shaped, never a resolved country.
 */

import { addressSystemKey, layoutForCountry } from "@mailwoman/codex/address/layouts"
import { collectNodes, decodeAsJSON, firstNodeWhere, loneValueNode, walkNodes } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import {
	COARSE_PLACER_ANCHOR_WEIGHT,
	hardCountryFor,
	isBareLocalityTree,
	isBarePostcodeTree,
} from "@mailwoman/core/pipeline"
import {
	type DefaultCountry,
	hardCountryOf,
	RESOLVE_SWITCH_DEFAULTS,
	type ResolveOpts,
	type Resolver,
	type ResolverBackend,
	ScopeStrength,
} from "@mailwoman/core/resolver"
import { LOCALE_COUNTRIES } from "@mailwoman/neural/labels"
import { countriesFromPostcodeFormat, countryFromPostcodeFormat } from "@mailwoman/postcode/postcode-format"
import { type CapitalLevelFn, promoteScopedCountry } from "@mailwoman/resolver/toponym-prior"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

import type { PlaceCountryFn } from "#default/placer"
import { treePostcodeValue } from "#geocode/tree-reads"

/**
 * Why a locale-inferred country scope didn't reach the resolver as a filter.
 *
 * - `"bare_locality"`: the whole input is one place name.
 * - `"bare_postcode_format_conflict"`: the whole input is one postcode,
 *   in a format the country doesn't use.
 * - `"contradicting_evidence"`: the locale head reads the address as another country's,
 *   or the postcode's format excludes the country.
 * - `"larger_namesake_abroad"`: the gazetteer's leading place of the parsed locality's name is in another
 *   country, and the soft scope's bounded bonus doesn't move the country's own namesake above it.
 * - `"no_match_in_country"`: the address resolved to zero coordinates inside the country,
 *   and the locale head didn't read it as that country's.
 */
export const ScopeWithheldReason = {
	BareLocality: "bare_locality",
	BarePostcodeFormatConflict: "bare_postcode_format_conflict",
	ContradictingEvidence: "contradicting_evidence",
	LargerNamesakeAbroad: "larger_namesake_abroad",
	NoMatchInCountry: "no_match_in_country",
} as const

export type ScopeWithheldReason = (typeof ScopeWithheldReason)[keyof typeof ScopeWithheldReason]

/**
 * The country scope one geocode resolves under.
 */
export interface CountryScopeDecision {
	/**
	 * The scope the resolver is given, or null when it resolves with none.
	 */
	resolver: DefaultCountry | null

	/**
	 * The locale's country, when evidence in the address kept it from filtering.
	 *
	 * {@linkcode resolver} is then a soft scope standing in for it, or null.
	 */
	withheld: { country: string; reason: ScopeWithheldReason } | null
}

/**
 * What {@linkcode decideCountryScope} reads beside the parsed address.
 */
export interface CountryScopeEvidence {
	/**
	 * The countries the address's postcode format implies, empty when the format is ambiguous or absent.
	 */
	formatCountries: readonly string[]

	/**
	 * Whether a withheld locale country stays with the resolver as a soft scope.
	 */
	softWhenWithheld: boolean

	/**
	 * Whether a soft scope acts inside retrieval.
	 *
	 * The locale head's contradicting country then stands in for a scope it contradicts.
	 */
	scopeCountryRetrieval: boolean

	/**
	 * The gazetteer lookup the namesake rule probes, absent when the resolver offers none.
	 */
	findPlace?: ResolverBackend["findPlace"]

	/**
	 * The soft scope's bonus in log10-population units, the resolver's default when absent.
	 */
	softCountryWeight?: number

	/**
	 * The capital status of a place.
	 * A national capital stays above a promoted namesake.
	 */
	capitalLevel?: CapitalLevelFn
}

/**
 * The countries the locale head has a class for.
 */
const LOCALE_HEAD_COUNTRIES: ReadonlySet<string> = new Set(LOCALE_COUNTRIES)

/**
 * Returns the codex address-system key of a country's default layout, or null
 * when codex has no layout for it.
 */
function addressSystemOf(country: string): string | null {
	const layout = layoutForCountry(country)

	return layout ? addressSystemKey(layout) : null
}

/**
 * Returns whether the locale head's country is evidence against the inferred country.
 *
 * A head with a class for the inferred country would have read that class,
 * so any other country contradicts it.
 * A head without that class reads the text as the nearest class it has.
 *
 * Its verdict then contradicts the inferred country only when the codex address systems of the two differ.
 * The head reads a New Zealand address as GB, and codex gives NZ and GB the same component order.
 */
function verdictContradicts(verdict: string, inferred: string): boolean {
	if (verdict === inferred) return false

	if (LOCALE_HEAD_COUNTRIES.has(inferred)) return true

	const verdictSystem = addressSystemOf(verdict)

	return verdictSystem === null || verdictSystem !== addressSystemOf(inferred)
}

/**
 * Whether the address's own evidence points away from a locale-inferred `scope`,
 * on either of two independent signals.
 *
 * The locale head reads the text as a different country's addressing, or the postcode's
 * format implies a country set that excludes the inferred country.
 * The head's verdict counts only under the rule in {@link verdictContradicts}.
 *
 * The format signal speaks only on distinctive shapes, so an ambiguous bare 5-digit
 * postcode yields the empty set and keeps the scope.
 *
 * An absent verdict on both signals keeps the scope: unknown isn't foreign.
 */
function evidenceContradicts(tree: AddressTree, scope: DefaultCountry, formatCountries: readonly string[]): boolean {
	const inferred = scope.country.toUpperCase()
	const verdict = tree.localeCountry

	if (verdict && verdictContradicts(verdict.country.toUpperCase(), inferred)) return true

	return formatCountries.length > 0 && !formatCountries.some((country) => country.toUpperCase() === inferred)
}

/**
 * The soft scope that stands in for a dropped inferred scope: the locale head's country,
 * when the head's verdict is what contradicts the inferred country.
 *
 * It returns null when the head gave no verdict or agrees with the inferred country,
 * so a scope the postcode format dropped while the head agreed gets no stand-in.
 */
function softScopeFromLocaleHead(tree: AddressTree, scope: DefaultCountry): DefaultCountry | null {
	const verdict = tree.localeCountry?.country.toUpperCase()

	if (!verdict || !verdictContradicts(verdict, scope.country.toUpperCase())) return null

	return { country: verdict, source: "inferred", strength: ScopeStrength.Soft }
}

/**
 * Whether the locale head read the address as the scope's own country.
 *
 * The head's agreement is the address's own evidence for the scope, so neither the
 * namesake rule nor a miss inside the country withholds a scope the head confirms.
 */
function localeHeadConfirms(tree: AddressTree, scope: DefaultCountry): boolean {
	return tree.localeCountry?.country.toUpperCase() === scope.country.toUpperCase()
}

/**
 * Whether the parsed locality's name belongs to a place abroad that the scope's
 * own namesake doesn't displace.
 *
 * The gazetteer's leading exact match for the name is compared with the leading match inside the
 * scope's country under {@linkcode promoteScopedCountry}, the bounded bonus a soft scope gives.
 * The scope's namesake therefore still leads when it is within the bonus of the
 * place abroad, and Montréal, Québec leads Montreal, Wisconsin.
 *
 * A name with zero match inside the country, and a leading match abroad, also counts.
 */
async function largerNamesakeAbroad(
	tree: AddressTree,
	scope: DefaultCountry,
	evidence: CountryScopeEvidence
): Promise<boolean> {
	if (!evidence.findPlace) return false

	const localities = collectNodes(tree.roots, (node) => node.tag === "locality")

	if (!localities.length) return false

	const country = scope.country.toUpperCase()

	for (const node of localities) {
		const query = { text: node.value, placetype: "locality", limit: 1 }
		const [leading] = await evidence.findPlace({ ...query, exactOnly: true })

		// Only fall through to a subsequent locality node when this node has zero exact
		// locality match anywhere (for example, a mislabeled neighborhood ahead of the city).
		// Once a locality matches anywhere, its ranking decides without checking later nodes.
		if (!leading) continue

		if (!leading.country || leading.exactMatch === false || leading.country.toUpperCase() === country) return false

		const [namesake] = await evidence.findPlace({ ...query, country: scope.country })

		if (!namesake) return true

		const ranked = promoteScopedCountry(
			[leading, namesake],
			scope.country,
			evidence.softCountryWeight,
			evidence.capitalLevel
		)

		return ranked[0] === leading
	}

	return false
}

/**
 * The reason the shape of the whole input withholds a locale-inferred hard scope, or null.
 */
function wholeInputReason(
	tree: AddressTree,
	scope: DefaultCountry,
	formatCountries: readonly string[]
): ScopeWithheldReason | null {
	if (isBareLocalityTree(tree) || loneValueNode(tree)?.tag === "region") return ScopeWithheldReason.BareLocality

	const conflicts = formatCountries.length > 0 && !formatCountries.includes(scope.country)

	return isBarePostcodeTree(tree) && conflicts ? ScopeWithheldReason.BarePostcodeFormatConflict : null
}

/**
 * Decides the country scope the resolver gets for one parsed address.
 *
 * A caller's scope is returned as given.
 * A locale-inferred scope filters unless the address shows evidence against it, in this order:
 *
 * 1. The whole input is one place name, or one postcode in a format the country doesn't use.
 * 2. The locale head reads another country's addressing, or the postcode format excludes the country.
 * 3. The parsed locality's leading namesake is abroad and outranks the country's own under
 *    the soft scope's bonus, while the locale head hasn't read the address as the country's.
 *
 * Under rule 1 or 3 the country stays as a soft scope when `softWhenWithheld` is set.
 * Under rule 2 the locale head's country stands in as a soft scope when `scopeCountryRetrieval` is set.
 *
 * An inferred soft scope is subject to rule 2 only, and only under `scopeCountryRetrieval`.
 *
 * {@linkcode inferredScopeYieldsOnMiss} states the fourth case.
 * That case is known only after a resolve.
 */
export async function decideCountryScope(
	tree: AddressTree,
	scope: DefaultCountry | null,
	evidence: CountryScopeEvidence
): Promise<CountryScopeDecision> {
	if (scope?.source !== "inferred") return { resolver: scope, withheld: null }

	const softStandIn = (): DefaultCountry | null =>
		evidence.softWhenWithheld ? { country: scope.country, source: "inferred", strength: ScopeStrength.Soft } : null

	let resolver: DefaultCountry | null = scope
	let withheld: CountryScopeDecision["withheld"] = null

	if (scope.strength !== ScopeStrength.Soft) {
		const reason = wholeInputReason(tree, scope, evidence.formatCountries)

		if (reason) {
			withheld = { country: scope.country, reason }
			resolver = softStandIn()
		}
	}

	// Without scope retrieval a soft scope only ranks, so evidence against its country is left to the ranking.
	const ranksOnly = resolver?.strength === ScopeStrength.Soft && !evidence.scopeCountryRetrieval

	if (resolver && !ranksOnly && evidenceContradicts(tree, resolver, evidence.formatCountries)) {
		withheld ??= { country: scope.country, reason: ScopeWithheldReason.ContradictingEvidence }
		resolver = evidence.scopeCountryRetrieval ? softScopeFromLocaleHead(tree, resolver) : null
	}

	if (
		resolver &&
		resolver.strength !== ScopeStrength.Soft &&
		!localeHeadConfirms(tree, resolver) &&
		(await largerNamesakeAbroad(tree, resolver, evidence))
	) {
		withheld = { country: scope.country, reason: ScopeWithheldReason.LargerNamesakeAbroad }
		resolver = softStandIn()
	}

	return { resolver, withheld }
}

/**
 * Whether a geocode that found zero coordinates under `decision` runs again without the scope.
 *
 * It does when the resolver filtered by a locale-inferred country and the locale
 * head didn't read the address as that country's.
 * The address then has zero match inside the country and shows no evidence of belonging to it.
 */
export function inferredScopeYieldsOnMiss(tree: AddressTree, decision: CountryScopeDecision): boolean {
	const { resolver } = decision

	return (
		resolver?.source === "inferred" && resolver.strength !== ScopeStrength.Soft && !localeHeadConfirms(tree, resolver)
	)
}

/**
 * Resolution tiers that match a street or premise coordinate rather than an admin or postcode fallback.
 */
const STREET_LEVEL_TIERS: ReadonlySet<NonNullable<GeocodeResult["resolution_tier"]>> = new Set([
	"address_point",
	"interpolated",
	"intersection",
	"street",
])

/**
 * Whether a street address whose locale-inferred scope was withheld only for
 * {@linkcode ScopeWithheldReason.LargerNamesakeAbroad} should test that country's street
 * and address-point layers before falling back abroad.
 *
 * Countries outside the locale head's class set (such as New Zealand) cannot be confirmed
 * by {@linkcode localeHeadConfirms}, and their WOF localities can lack recorded population.
 * A street address with no explicit country therefore checks the inferred country first.
 * An explicit country keeps the withheld decision as given.
 */
export function largerNamesakeChecksInCountryStreet(
	tree: AddressTree,
	given: DefaultCountry | null,
	decision: CountryScopeDecision
): boolean {
	if (given?.source !== "inferred" || given.strength === ScopeStrength.Soft) return false

	if (decision.withheld?.reason !== ScopeWithheldReason.LargerNamesakeAbroad) return false

	if (firstNodeWhere(tree.roots, (node) => node.tag === "country") !== null) return false

	return firstNodeWhere(tree.roots, (node) => node.tag === "street" || node.tag === "intersection_a") !== null
}

/**
 * Whether `tree` resolved its street or crossing coordinate only through a proximity `near` fallback.
 */
export function hasNearOnlyStreetTier(tree: AddressTree): boolean {
	for (const node of walkNodes(tree.roots)) {
		if (node.metadata?.["resolution_tier"] === "street" && node.metadata?.["street_centroid_from_near"] === true) {
			return true
		}

		if (
			node.metadata?.["resolution_tier"] === "intersection" &&
			node.metadata?.["street_crossing_from_near"] === true
		) {
			return true
		}
	}

	return false
}

/**
 * Whether a resolve pass matched at street or premise level inside `country`.
 *
 * An admin or postcode fallback in a domestic namesake doesn't outweigh a larger one.
 * A premise or place-scoped street match inside the locale's own country does.
 *
 * A proximity-only `near` fallback doesn't override `LargerNamesakeAbroad`.
 */
export function resolvedStreetInCountry(
	result: Pick<GeocodeResult, "lat" | "countryCode" | "resolution_tier">,
	country: string,
	options?: { streetFromNear?: boolean }
): boolean {
	if (options?.streetFromNear && (result.resolution_tier === "street" || result.resolution_tier === "intersection")) {
		return false
	}

	return (
		result.lat != null &&
		result.countryCode?.toUpperCase() === country.toUpperCase() &&
		result.resolution_tier != null &&
		STREET_LEVEL_TIERS.has(result.resolution_tier)
	)
}

function hasResolvedCoordinate(tree: AddressTree): boolean {
	for (const node of walkNodes(tree.roots)) {
		if (node.lat != null) return true
	}

	return false
}

/**
 * Resolves `tree` under the same inferred country-scope policy as `geocodeAddress`.
 *
 * For an inferred scope, {@linkcode decideCountryScope} checks input shape,
 * locale head, postcode format, and dominant namesake abroad.
 * When an inferred hard scope yields zero coordinates and {@linkcode inferredScopeYieldsOnMiss}
 * permits, the tree resolves again unscoped.
 *
 * A caller-stated scope passes through unchanged.
 */
export async function resolveTreeWithCountryScope(
	resolver: Resolver,
	tree: AddressTree,
	opts: ResolveOpts = {}
): Promise<AddressTree> {
	const formatCountries = countriesFromPostcodeFormat(treePostcodeValue(tree))
	const given = opts.defaultCountry ?? null
	const scopeCountryRetrieval = opts.scopeCountryRetrieval ?? RESOLVE_SWITCH_DEFAULTS.scopeCountryRetrieval

	const decision = await decideCountryScope(tree, given, {
		formatCountries,
		softWhenWithheld: scopeCountryRetrieval,
		scopeCountryRetrieval,
		...(resolver.findPlace ? { findPlace: resolver.findPlace } : {}),
		...(opts.softCountryWeight != null ? { softCountryWeight: opts.softCountryWeight } : {}),
		...(opts.capitalLevel ? { capitalLevel: opts.capitalLevel } : {}),
	})

	const { defaultCountry: _ignored, ...unscoped } = opts

	const baseOpts: ResolveOpts = {
		...unscoped,
		...(formatCountries.length && !unscoped.postcodeFormatCountries
			? { postcodeFormatCountries: formatCountries }
			: {}),
	}

	const scopedOpts: ResolveOpts = decision.resolver ? { ...baseOpts, defaultCountry: decision.resolver } : baseOpts
	const resolved = await resolver.resolveTree(tree, scopedOpts)

	if (!hasResolvedCoordinate(resolved) && decision.resolver && inferredScopeYieldsOnMiss(tree, decision)) {
		return resolver.resolveTree(tree, baseOpts)
	}

	return resolved
}

/**
 * Reports whether the tree's dominant exact locality or region bearer disagrees with `placedCountry`.
 *
 * When a locality node has an exact bearer, that bearer decides agreement.
 * When no exact locality bearer answers and a region node is present, every exact region bearer
 * lying outside `placedCountry` counts as disagreement so a misfired placer cannot pin the lookup.
 */
export async function placerDisagreesWithBearer(
	tree: AddressTree,
	placedCountry: string,
	findPlace: Resolver["findPlace"]
): Promise<boolean> {
	if (!findPlace) return false

	const parsed = decodeAsJSON(tree)
	const target = placedCountry.toUpperCase()

	const queryExact = (text: string, placetype: "locality" | "region", limit: number) =>
		findPlace({ text, placetype, limit, exactOnly: true }).catch(() => [])

	if (typeof parsed.locality === "string") {
		const [dominant] = await queryExact(parsed.locality, "locality", 1)

		if (dominant?.country && dominant.exactMatch !== false) {
			return dominant.country.toUpperCase() !== target
		}
	}

	if (typeof parsed.region !== "string") return false

	const exactRegionCountries = (await queryExact(parsed.region, "region", 10))
		.filter((hit) => hit.country && hit.exactMatch !== false)
		.map((hit) => hit.country!.toUpperCase())

	return exactRegionCountries.length > 0 && !exactRegionCountries.includes(target)
}

/**
 * Applies country scope, parent place, postcode-format countries, and capital callback to `opts`.
 */
export function applyCountryEvidence(
	opts: ResolveOpts,
	tree: AddressTree,
	deps: {
		readonly defaultCountry?: DefaultCountry
		readonly softCountryWeight?: number
		readonly parentPlace?: ResolveOpts["parentPlace"]
		readonly fuzzyCountryScope?: string
		readonly capitalLevel?: ResolveOpts["capitalLevel"]
	}
): void {
	const formatCountries = countriesFromPostcodeFormat(treePostcodeValue(tree))

	Object.assign(opts, {
		...(deps.defaultCountry ? { defaultCountry: deps.defaultCountry } : {}),
		...(deps.softCountryWeight != null ? { softCountryWeight: deps.softCountryWeight } : {}),
		...(deps.parentPlace ? { parentPlace: deps.parentPlace } : {}),
		...(formatCountries.length ? { postcodeFormatCountries: formatCountries } : {}),
		...(deps.fuzzyCountryScope ? { fuzzyCountryScope: deps.fuzzyCountryScope } : {}),
		...(deps.capitalLevel ? { capitalLevel: deps.capitalLevel } : {}),
	})
}

/**
 * Applies postcode-format and coarse-placer country anchors to `opts`.
 *
 * Returns the placed country and street-placer country reused by tier selection.
 */
export async function applyCountryAnchors(
	opts: ResolveOpts,
	tree: AddressTree,
	parseInput: string,
	deps: {
		readonly placeCountry: PlaceCountryFn | null
		readonly findPlace?: Resolver["findPlace"]
		readonly hardCountrySafelist: ReadonlySet<string> | null
	}
): Promise<{ placedCountry: string | null; streetPlacerCountry: string | null }> {
	let placedCountry: string | null = null
	const placerResult = deps.placeCountry ? deps.placeCountry(parseInput) : null

	const streetPlacerCountry =
		placerResult?.country && placerResult.country !== "OTHER" ? placerResult.country.toLowerCase() : null

	const bareAdmin = isBareLocalityTree(tree) || loneValueNode(tree)?.tag === "region"
	const hardSetting = { safelist: deps.hardCountrySafelist }

	if (!hardCountryOf(opts.defaultCountry) && !opts.anchorPosterior && !bareAdmin) {
		const pcCountry = countryFromPostcodeFormat(decodeAsJSON(tree).postcode as string | null)

		if (pcCountry) {
			placedCountry = pcCountry
			opts.anchorPosterior = { [pcCountry]: 1 }
			opts.anchorWeight = COARSE_PLACER_ANCHOR_WEIGHT

			const hardCountry = hardCountryFor({ country: pcCountry, confidence: 1 }, opts, hardSetting)

			if (hardCountry) {
				opts.hardCountry = hardCountry
			}
		}
	}

	if (
		deps.placeCountry &&
		placerResult?.country &&
		placerResult.country !== "OTHER" &&
		!opts.anchorPosterior &&
		!bareAdmin &&
		!isBarePostcodeTree(tree)
	) {
		placedCountry = placerResult.country
		const dominantDisagrees = await placerDisagreesWithBearer(tree, placerResult.country, deps.findPlace)

		if (!dominantDisagrees) {
			opts.anchorPosterior = placerResult.posterior ?? { [placerResult.country]: placerResult.confidence }
			opts.anchorWeight = COARSE_PLACER_ANCHOR_WEIGHT
		}

		const hardCountry = hardCountryFor(
			{ country: placerResult.country, confidence: placerResult.confidence },
			opts,
			hardSetting
		)

		if (hardCountry && !dominantDisagrees) {
			opts.hardCountry = hardCountry
		}
	}

	return { placedCountry, streetPlacerCountry }
}
