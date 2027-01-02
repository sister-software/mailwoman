// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The stages of the geocode path, their identifiers, and the records they write.
 *
 *   Each one runs through `runStage` in `@mailwoman/core/pipeline`, which times it,
 *   checks the request's abort signal before it, and hands it the request's trace.
 *
 *   The decode and the resolve are the parse pipeline's stages of the same name,
 *   so they keep its identifiers `token-classify` and `resolve`.
 */

import { matchSubdivisionIn } from "@mailwoman/codex/country/subdivision"
import { placetypeMapForCountry } from "@mailwoman/codex/labels/placetype-map"
import { collectNodes, walkNodes } from "@mailwoman/core/decoder"
import type { SourceCorroboration } from "@mailwoman/core/geocode"
import {
	type InputMode,
	type PipelineStage,
	type QueryKindResult,
	type RequestContext,
	runStage,
	StageID,
	type TreeRewriteRecord,
	treeRewriteStage,
} from "@mailwoman/core/pipeline"
import {
	type AddressPointHit,
	type AddressPointLookup,
	type Ancestor,
	type DefaultCountry,
	type InterpolationLookup,
	type RegionDatabases,
	type ResolveOpts,
	type Resolver,
	ScopeStrength,
	type WorkBudgetTracker,
} from "@mailwoman/core/resolver"
import type { NeuralParseTrace } from "@mailwoman/neural"
import { postcodeAcceptedCountries } from "@mailwoman/postcode/postcode-format"
import type { QueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import { streetKeyRulesOf } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { blockAddressCentroidTarget, blockAddressNumberPairs } from "@mailwoman/resolver/street/block"
import { streetNumberPairs } from "@mailwoman/resolver/street/tier"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"

import { isOSMFirstOrder, SOURCE_ORDER, type SourceOrder } from "#geocode/options/source-order"
import { createDualSourceAddressPointLookup, isCorroborationEnabled } from "#geocode/result/corroboration"
import { recognizeBarePostcode } from "#geocode/rewrites/bare-postcode"
import { repairPostcodeContradiction } from "#geocode/rewrites/postcode-repair"
import { repairStrandedAffix } from "#geocode/rewrites/stranded-affix-repair"
import { recognizeUSRegions } from "#geocode/rewrites/us/region-recognition"
import { type CountryScopeDecision, type CountryScopeEvidence, decideCountryScope } from "#geocode/scope/inferred"
import { corroborateLocalityByStreet } from "#geocode/scope/street-locality"
import { postcodeCountryScopeOf, resolvedCountryOf, treePostcodeValue } from "#geocode/tree-reads"

/**
 * The identifier of each stage the geocode path adds to the parse pipeline's.
 * A timing record keys a stage's duration by its identifier.
 */
export const GeocodeStageID = {
	RegionRecognition: "region-recognition",
	BarePostcode: "bare-postcode",
	PostcodeContradiction: "postcode-contradiction",
	StrandedAffix: "stranded-affix",
	CountryScope: "country-scope",
	RooftopSelection: "rooftop-selection",
} as const

/**
 * One of the {@link GeocodeStageID} values.
 */
export type GeocodeStageID = (typeof GeocodeStageID)[keyof typeof GeocodeStageID]

/**
 * How a fault spells a decode trace that couldn't be built.
 *
 * The decode's tree is the answer all the same, and the run has no decode record.
 */
export const DECODE_TRACE_FAULT = "decode-trace"

/**
 * The decode that produced the answer's tree, with the inputs the parse derived for it.
 *
 * Written only for a request that traces in detail.
 */
export interface DecodeRecord {
	kind: "decode"
	stage: typeof StageID.TokenClassify
	parse: NeuralParseTrace
	queryShape: QueryShape
	/**
	 * The kind verdict behind {@link inputMode}, or null when the caller chose the register.
	 */
	queryKind: QueryKindResult | null
	inputMode: InputMode
}

/**
 * The country scope one resolve pass ran under.
 *
 * A geocode writes one when it decides the scope, and a second when a locale-inferred
 * scope left the address with zero coordinates and was withdrawn, so the last one
 * written is the scope the answer was resolved under.
 */
export interface CountryScopeRecord extends CountryScopeDecision {
	kind: "country-scope"
	stage: typeof GeocodeStageID.CountryScope
}

/**
 * Where a resolve's address points came from.
 *
 * - `"national"`: the country's national address database.
 * - `"osm"`: the country's OpenStreetMap database, read when it has no national one.
 * - `"region"`: the database of the tree's region, from the caller's region resolver.
 */
export type AddressPointSource = "national" | "osm" | "region"

/**
 * Which address-point source each resolve of one pass read, and why a second resolve ran.
 */
export interface RooftopSelectionRecord {
	kind: "rooftop-selection"
	stage: typeof GeocodeStageID.RooftopSelection

	/**
	 * The first resolve: the country the databases were chosen for before any place resolved,
	 * and the source that country gave, or null for a resolve without address points.
	 */
	first: { country: string | null; source: AddressPointSource | null }

	/**
	 * The second resolve, or null when the first one answered.
	 *
	 * It runs when the first resolve placed the address in another country and that
	 * country changes one of the resolve's inputs, listed in `changed`.
	 *
	 * `source` is the second resolve's address-point source, or `null` when it had none.
	 */
	second: {
		country: string
		source: AddressPointSource | null
		changed: Array<"address-points" | "interpolation" | "placetype-map" | "street-country-hints">
	} | null
}

/**
 * A record a stage of the geocode path writes to the request's trace.
 */
export type GeocodeStageRecord = TreeRewriteRecord | DecodeRecord | CountryScopeRecord | RooftopSelectionRecord

/**
 * The context of one geocode request.
 */
export type GeocodeRequestContext = RequestContext<GeocodeStageRecord>

const REGION_RECOGNITION_STAGE = treeRewriteStage(GeocodeStageID.RegionRecognition, recognizeUSRegions)
const BARE_POSTCODE_STAGE = treeRewriteStage(GeocodeStageID.BarePostcode, recognizeBarePostcode)

const STRANDED_AFFIX_STAGE = treeRewriteStage(GeocodeStageID.StrandedAffix, (tree) => {
	repairStrandedAffix(tree)

	return tree
})

/**
 * The four tree rewrites that follow the decode, in the order they run.
 *
 * - A state the decode read as a locality becomes a region with its city under it.
 * - A lone value in an unambiguous postcode format becomes a postcode.
 * - A postcode the query shape recognized replaces the street or house-number reading over the same span.
 * - A street affix with no street joins the place name it abuts.
 *
 * Each writes a `tree-rewrite` record to the trace when it changes the tree.
 */
export function postDecodeRepairStages(
	queryShape: QueryShape
): readonly PipelineStage<AddressTree, AddressTree, TreeRewriteRecord, GeocodeStageID>[] {
	return [
		REGION_RECOGNITION_STAGE,
		BARE_POSTCODE_STAGE,
		treeRewriteStage(GeocodeStageID.PostcodeContradiction, (tree) => {
			repairPostcodeContradiction(tree, queryShape)

			return tree
		}),
		STRANDED_AFFIX_STAGE,
	]
}

/**
 * The record of a country-scope decision.
 */
export function countryScopeRecord(decision: CountryScopeDecision): CountryScopeRecord {
	return { kind: "country-scope", stage: GeocodeStageID.CountryScope, ...decision }
}

/**
 * The stage that decides the country scope of one geocode, through {@linkcode decideCountryScope}.
 *
 * It writes the decision to the trace whenever the request has one, because the
 * decision is the record and costs zero extra work to state.
 */
export function countryScopeStage(
	given: DefaultCountry | null,
	evidence: CountryScopeEvidence
): PipelineStage<AddressTree, CountryScopeDecision, CountryScopeRecord, GeocodeStageID> {
	return {
		id: GeocodeStageID.CountryScope,
		async run(tree, context) {
			const decision = await decideCountryScope(tree, given, evidence)

			context.trace?.(countryScopeRecord(decision))

			return decision
		},
	}
}

/**
 * What {@linkcode rooftopResolveStage} reads beside the parsed tree.
 */
export interface RooftopResolveInputs {
	resolver: Resolver

	/**
	 * The resolve options every other step of the pass has filled.
	 *
	 * The stage sets the address points on them, and for a second resolve the
	 * placetype map and the street country hints.
	 */
	opts: ResolveOpts

	/**
	 * The country the databases are chosen for before any place resolves, lowercase, or null.
	 */
	preResolveCountry: string | null

	/**
	 * The ISO 3166-2 code of the tree's region, such as `US-TX`, or null when the tree states none.
	 */
	regionSubdivision: string | null

	/**
	 * The address points of the tree's region, from the caller's region resolver.
	 */
	regionAddressPoints: AddressPointLookup | null

	/**
	 * Optional region database lookup keyed by ISO 3166-1 country code for whole-country keyed address
	 * layers or by ISO 3166-2 subdivision code (such as `US-ME`) before cross-country corroboration.
	 */
	regionDatabases?: (region: string | null) => RegionDatabases

	/**
	 * The countries the street tier already reads, lowercase.
	 */
	streetHints: readonly string[]
	nationalDatabases?: (country: string) => RegionDatabases
	osmDatabases?: (country: string) => RegionDatabases
	interpolationForCountry?: (country: string, probeAbsent?: boolean) => InterpolationLookup | null
	sourceOrder?: SourceOrder
	corroborateSources?: boolean
	onCorroboration?: (record: SourceCorroboration) => void
	/**
	 * Optional deterministic per-request work budget limiting secondary recovery passes and queries.
	 */
	budget?: WorkBudgetTracker
}

const STREET_COMPONENT_TAGS = new Set(["street", "street_prefix", "street_prefix_particle", "street_suffix"])

function hasStreetNode(tree: AddressTree): boolean {
	for (const node of walkNodes(tree.roots)) {
		if (node.tag === "street") return true
	}

	return false
}

function passTwoAddressTarget(
	tree: AddressTree,
	resolved: AddressTree,
	scopeCountry: string
): { hasStreetNumber: boolean; hasBlockNumber: boolean; hasUnresolvedLocality: boolean; hasAddressTarget: boolean } {
	const hasStreet = hasStreetNode(tree)

	const hasStreetNumber =
		hasStreet && (streetNumberPairs(tree.roots).length > 0 || streetNumberPairs(resolved.roots).length > 0)

	const hasBlockNumber = !hasStreet && blockAddressNumberPairs(tree.roots).length > 0

	const hasBlockCentroid =
		!hasStreet &&
		!hasBlockNumber &&
		blockAddressCentroidTarget(resolved.roots, {
			allowRegionSubregionLocality: streetKeyRulesOf(streetLocaleForCountry(scopeCountry))
				.localityFromRegionAndSubregion,
		}) != null

	const hasUnresolvedLocality =
		!hasStreet && !hasBlockNumber && !hasBlockCentroid && hasUnresolvedLocalityBesideScope(resolved)

	return {
		hasStreetNumber,
		hasBlockNumber,
		hasUnresolvedLocality,
		hasAddressTarget: hasStreet || hasBlockNumber || hasBlockCentroid || hasUnresolvedLocality,
	}
}

const UNRESOLVED_LOCALITY_SCOPE_TAGS = new Set(["subregion", "dependent_locality", "locality", "region", "postcode"])

/**
 * Reports whether the tree holds an unresolved `locality` span beside another place or postcode.
 *
 * Pass 2 attaches the country's address-point lookup when this holds so a mis-tagged street
 * or street-and-number span can be recovered from the register.
 */
function hasUnresolvedLocalityBesideScope(tree: AddressTree): boolean {
	let unresolvedLocality: AddressNode | null = null

	for (const node of walkNodes(tree.roots)) {
		if (node.tag === "locality" && !node.placeID && node.lat == null && node.lon == null && node.value.trim().length) {
			unresolvedLocality = node

			break
		}
	}

	if (!unresolvedLocality) return false

	for (const node of walkNodes(tree.roots)) {
		if (node !== unresolvedLocality && UNRESOLVED_LOCALITY_SCOPE_TAGS.has(node.tag) && node.value.trim().length) {
			return true
		}
	}

	return false
}

function shouldAttachScopedAddressPoints(
	scoped: { lookup: AddressPointLookup } | null,
	resolved: AddressTree,
	flags: {
		hasStreetNumber: boolean
		hasBlockNumber: boolean
		hasUnresolvedLocality: boolean
		foreignAddressPointStreetHit: boolean
	}
): boolean {
	if (!scoped) return false

	if (flags.hasStreetNumber || flags.hasBlockNumber || flags.hasUnresolvedLocality) return true

	if (scoped.lookup.findStreetCentroid == null) return false

	return (
		!hasResolvedTier(resolved, "street") ||
		flags.foreignAddressPointStreetHit ||
		hasResolvedFallbackStreetCentroid(resolved)
	)
}

function hasResolvedTier(tree: AddressTree, tier: string): boolean {
	for (const node of walkNodes(tree.roots)) {
		if (node.metadata?.["resolution_tier"] === tier) return true
	}

	return false
}

function hasResolvedAddressPoint(tree: AddressTree): boolean {
	return hasResolvedTier(tree, "address_point")
}

function hasResolvedCoordinate(tree: AddressTree): boolean {
	for (const node of walkNodes(tree.roots)) {
		if (node.lat != null) return true
	}

	return false
}

function hasResolvedAddressPointStreetCentroid(tree: AddressTree): boolean {
	for (const node of walkNodes(tree.roots)) {
		if (
			node.metadata?.["resolution_tier"] === "street" &&
			node.metadata?.["street_centroid_from_address_points"] === true
		) {
			return true
		}
	}

	return false
}

function hasResolvedFallbackStreetCentroid(tree: AddressTree): boolean {
	for (const node of walkNodes(tree.roots)) {
		if (node.metadata?.["resolution_tier"] === "street" && node.metadata?.["street_centroid_from_fallback"] === true) {
			return true
		}
	}

	return false
}

function assembledStreetSurface(streetNode: AddressNode): string {
	const parts = collectNodes([streetNode], (node) => STREET_COMPONENT_TAGS.has(node.tag) && node.value.trim().length)

	parts.sort((a, b) => a.start - b.start)

	return parts.map((node) => node.value.trim()).join(" ")
}

function canCorroborateCountryAcrossBorders(tree: AddressTree, resolved: AddressTree, opts: ResolveOpts): boolean {
	// A caller scope or a hard inferred country-scope pass stays inside its country.
	// On a miss under a hard inferred scope, the outer retry withdraws the scope and runs unscoped.
	if (
		opts.defaultCountry &&
		(opts.defaultCountry.source === "caller" || opts.defaultCountry.strength !== ScopeStrength.Soft)
	) {
		return false
	}

	// Defer to `inferredScopeYieldsOnMiss` when a hard inferred scope found zero coordinates,
	// so the outer retry withholds the inferred scope and records `no_match_in_country` before
	// cross-country rooftop corroboration probes other national registers on the unscoped pass.
	if (
		opts.defaultCountry?.source === "inferred" &&
		opts.defaultCountry.strength !== ScopeStrength.Soft &&
		!hasResolvedCoordinate(resolved)
	) {
		return false
	}

	for (const node of walkNodes(tree.roots)) {
		if (node.tag === "country" && node.value.trim()) return false
	}

	for (const node of walkNodes(resolved.roots)) {
		if (node.tag === "region" && node.lat != null) return false
	}

	return true
}

/**
 * Probes installed national address-point databases across countries whose postal syntax
 * accepts the query's postcode when an unpinned numbered address missed its rooftop.
 *
 * Returns a country only when one national database holds a `(postcode, street, number)`
 * match, recovering villages or neighborhoods pulled to a namesake in another country
 * (such as Danish `8700 Lund` or Swiss `6951 Colla`).
 */
async function corroborateCountryByPostcodeRooftop(
	tree: AddressTree,
	resolved: AddressTree,
	opts: ResolveOpts,
	inputs: Pick<RooftopResolveInputs, "regionDatabases" | "nationalDatabases" | "budget">
): Promise<{ country: string; lookup: AddressPointLookup } | null> {
	if (!canCorroborateCountryAcrossBorders(tree, resolved, opts)) return null

	const postcode = treePostcodeValue(tree)?.trim()

	if (!postcode) return null

	const pairs = streetNumberPairs(tree.roots)

	if (!pairs.length) return null

	const accepted = postcodeAcceptedCountries(postcode)

	if (!accepted.length) return null

	const candidateLookups: Array<{ country: string; lookup: AddressPointLookup }> = []

	for (const country of accepted) {
		const lookup =
			inputs.regionDatabases?.(country.toUpperCase())?.addressPoints ??
			inputs.nationalDatabases?.(country.toLowerCase())?.addressPoints

		if (lookup) {
			candidateLookups.push({ country: country.toUpperCase(), lookup })
		}
	}

	if (!candidateLookups.length) return null

	if (inputs.budget && !inputs.budget.allowFallbackPass()) return null

	const deniedBefore = inputs.budget?.deniedReads ?? 0
	const matches: Array<{ country: string; lookup: AddressPointLookup }> = []

	for (const { country, lookup } of candidateLookups) {
		if (inputs.budget?.stopIfReadIncomplete(deniedBefore)) return null

		for (const pair of pairs) {
			if (inputs.budget?.stopIfReadIncomplete(deniedBefore)) return null

			const hit = await lookup.find({
				street: assembledStreetSurface(pair.street),
				number: pair.houseNumber.value,
				postcode,
				bbox: null,
				exactOnly: true,
				fallbackPassOwned: true,
				...(inputs.budget ? { budget: inputs.budget } : {}),
			})

			if (inputs.budget && inputs.budget.deniedReads > deniedBefore) return null

			if (hit) {
				matches.push({ country, lookup })

				break
			}
		}

		if (matches.length > 1) return null
	}

	if (inputs.budget && inputs.budget.deniedReads > deniedBefore) return null

	return matches.length === 1 ? matches[0]! : null
}

function isExactCorroborationHit(hit: AddressPointHit | null): boolean {
	if (!hit) return false

	if (hit.streetMatch === "fuzzy-edit1") return false

	if (hit.numberMatch === "base") return false

	return true
}

function treeLocalityValues(tree: AddressTree): string[] {
	const seen = new Set<string>()
	const values: string[] = []

	for (const tag of ["locality", "dependent_locality"] as const) {
		for (const node of walkNodes(tree.roots)) {
			if (node.tag !== tag) continue

			const value = node.value.trim()

			if (!value) continue

			const key = value.toLowerCase()

			if (!seen.has(key)) {
				seen.add(key)
				values.push(value)
			}
		}

		if (values.length) break
	}

	return values
}

function resolvedAncestorSubdivision(resolved: AddressTree, activeCountry: string): string | null {
	for (const node of walkNodes(resolved.roots)) {
		if (node.tag !== "locality" && node.tag !== "dependent_locality") continue

		const ancestors = node.metadata?.["ancestors"]

		if (!Array.isArray(ancestors)) continue

		for (const ancestor of ancestors as Ancestor[]) {
			if (ancestor.placetype !== "region" || !ancestor.name) continue

			const match = matchSubdivisionIn(activeCountry, ancestor.name.trim())

			if (match) return `${match.country}-${match.code}`
		}
	}

	return null
}

/**
 * Probes installed national and OSM address-point databases across namesake countries.
 *
 * Runs when a hintless, postcode-less numbered street address missed its rooftop.
 * Returns a country when the active country's region database holds no exact hit
 * and one other country holds an exact `(locality, street, number)` hit.
 */
async function corroborateCountryByLocalityRooftop(
	tree: AddressTree,
	resolved: AddressTree,
	opts: ResolveOpts,
	activeCountry: string | null,
	inputs: Pick<RooftopResolveInputs, "resolver" | "regionDatabases" | "nationalDatabases" | "osmDatabases" | "budget">
): Promise<{ country: string; lookup: AddressPointLookup } | null> {
	if (!canCorroborateCountryAcrossBorders(tree, resolved, opts)) return null

	// Queries with a postcode stay under `corroborateCountryByPostcodeRooftop` so a written postcode is never ignored.
	if (treePostcodeValue(tree)?.trim()) return null

	const pairs = streetNumberPairs(tree.roots)

	if (!pairs.length) return null

	const localities = treeLocalityValues(tree)

	if (!localities.length) return null

	let fallbackAdmitted = false

	const admitPass = (): boolean => {
		if (fallbackAdmitted) return true

		if (inputs.budget && !inputs.budget.allowFallbackPass()) return false

		fallbackAdmitted = true

		return true
	}

	const deniedBefore = inputs.budget?.deniedReads ?? 0

	// Check the active country's region database before probing foreign countries.
	// A state database isn't preloaded when the query omits its region.
	if (activeCountry && inputs.regionDatabases) {
		const activeSubdivision = resolvedAncestorSubdivision(resolved, activeCountry)
		const activeRegionLookup = activeSubdivision ? inputs.regionDatabases(activeSubdivision)?.addressPoints : null

		if (activeRegionLookup) {
			if (!admitPass()) return null

			for (const locality of localities) {
				if (inputs.budget?.stopIfReadIncomplete(deniedBefore)) return null

				for (const pair of pairs) {
					if (inputs.budget?.stopIfReadIncomplete(deniedBefore)) return null

					const hit = await activeRegionLookup.find({
						street: assembledStreetSurface(pair.street),
						number: pair.houseNumber.value,
						postcode: null,
						locality,
						bbox: null,
						fallbackPassOwned: true,
						...(inputs.budget ? { budget: inputs.budget } : {}),
					})

					if (inputs.budget && inputs.budget.deniedReads > deniedBefore) return null

					if (isExactCorroborationHit(hit)) return null
				}
			}
		}
	}

	if (inputs.budget?.stopIfReadIncomplete(deniedBefore)) return null

	const candidateCountries = new Set<string>()

	for (const locality of localities) {
		if (inputs.resolver.countriesForName) {
			for (const country of inputs.resolver.countriesForName(locality)) {
				candidateCountries.add(country.toUpperCase())
			}
		} else if (inputs.resolver.findPlace) {
			const places = await inputs.resolver.findPlace({ text: locality, limit: 30, exactOnly: true }).catch(() => [])

			for (const place of places) {
				if (place.country) {
					candidateCountries.add(place.country.toUpperCase())
				}
			}
		}
	}

	if (activeCountry) {
		candidateCountries.delete(activeCountry.toUpperCase())
	}

	if (!candidateCountries.size) return null

	const candidateLookups: Array<{ country: string; lookup: AddressPointLookup }> = []

	for (const country of candidateCountries) {
		const slug = country.toLowerCase()

		const lookup =
			inputs.regionDatabases?.(country.toUpperCase())?.addressPoints ??
			inputs.nationalDatabases?.(slug)?.addressPoints ??
			inputs.osmDatabases?.(slug)?.addressPoints ??
			null

		if (lookup) {
			candidateLookups.push({ country, lookup })
		}
	}

	if (!candidateLookups.length) return null

	if (!admitPass()) return null

	const matches: Array<{ country: string; lookup: AddressPointLookup }> = []

	for (const { country, lookup } of candidateLookups) {
		if (inputs.budget?.stopIfReadIncomplete(deniedBefore)) return null

		let matchedCountry = false

		for (const locality of localities) {
			if (inputs.budget?.stopIfReadIncomplete(deniedBefore)) return null

			for (const pair of pairs) {
				if (inputs.budget?.stopIfReadIncomplete(deniedBefore)) return null

				const hit = await lookup.find({
					street: assembledStreetSurface(pair.street),
					number: pair.houseNumber.value,
					postcode: null,
					locality,
					bbox: null,
					fallbackPassOwned: true,
					...(inputs.budget ? { budget: inputs.budget } : {}),
				})

				if (inputs.budget && inputs.budget.deniedReads > deniedBefore) return null

				if (isExactCorroborationHit(hit)) {
					matches.push({ country, lookup })
					matchedCountry = true

					break
				}
			}

			if (matchedCountry) break
		}

		if (matches.length > 1) return null
	}

	if (inputs.budget && inputs.budget.deniedReads > deniedBefore) return null

	return matches.length === 1 ? matches[0]! : null
}

/**
 * The stage that picks the address-point source, resolves the tree, and resolves it once more
 * when the first resolve placed the address in a country other than the one the sources were picked for.
 *
 * A country's national database outranks its OpenStreetMap one.
 * The region's database outranks both when the region is in the country the sources are
 * picked for, as a state's database is for an address in its own country.
 *
 * A region of another country ranks below both, so a two-letter code two countries share
 * never reads the other country's region in place of the country's own source.
 *
 * Each resolve runs as the `resolve` stage, so this stage's duration includes theirs.
 */
export function rooftopResolveStage(
	inputs: RooftopResolveInputs
): PipelineStage<AddressTree, AddressTree, RooftopSelectionRecord, GeocodeStageID> {
	const { resolver, opts, preResolveCountry, regionAddressPoints, streetHints } = inputs

	// An ISO 3166-2 code opens with its country's ISO 3166-1 code.
	const regionCountry = inputs.regionSubdivision?.slice(0, 2).toLowerCase() ?? null
	const sourceOrder = inputs.sourceOrder ?? SOURCE_ORDER.RegistersFirst
	const dualSource = isCorroborationEnabled({ sourceOrder, corroborateSources: inputs.corroborateSources ?? false })

	const rooftopFor = (
		country: string | null,
		homeRegionLookup: AddressPointLookup | null = null
	): { lookup: AddressPointLookup; source: AddressPointSource } | null => {
		const slug = country?.toLowerCase() ?? null

		const countryRegionLookup =
			!homeRegionLookup && slug && (regionCountry === null || regionCountry === slug)
				? (inputs.regionDatabases?.(slug.toUpperCase())?.addressPoints ?? null)
				: null

		if (!dualSource) {
			if (homeRegionLookup) return { lookup: homeRegionLookup, source: "region" }

			if (!slug) return null

			if (countryRegionLookup) return { lookup: countryRegionLookup, source: "region" }

			const national = inputs.nationalDatabases?.(slug)?.addressPoints

			if (national) return { lookup: national, source: "national" }

			const osm = inputs.osmDatabases?.(slug)?.addressPoints

			return osm ? { lookup: osm, source: "osm" } : null
		}

		const nationalLookup = slug ? (inputs.nationalDatabases?.(slug)?.addressPoints ?? null) : null
		const registerLookup = homeRegionLookup ?? countryRegionLookup ?? nationalLookup
		const osmLookup = slug ? (inputs.osmDatabases?.(slug)?.addressPoints ?? null) : null

		if (!registerLookup && !osmLookup) return null

		const lookup = createDualSourceAddressPointLookup({
			registerLookup,
			osmLookup,
			sourceOrder,
			onCorroboration: (record) => inputs.onCorroboration?.(record),
		})

		const source: AddressPointSource =
			isOSMFirstOrder(sourceOrder) && osmLookup
				? "osm"
				: homeRegionLookup || countryRegionLookup
					? "region"
					: nationalLookup
						? "national"
						: "osm"

		return { lookup, source }
	}

	// Each resolve reads `opts` as it stands when the stage runs.
	const resolveStage: PipelineStage<AddressTree, AddressTree, never> = {
		id: StageID.Resolve,
		run: (parsed) => resolver.resolveTree(parsed, opts),
	}

	const preparePassTwo = (
		tree: AddressTree,
		resolved: AddressTree,
		scopeCountry: string,
		firstSource: AddressPointSource | null,
		addressPoints: AddressPointLookup | null,
		regionMatchesScope: boolean,
		ancestorSubdivision: string | null
	): { changed: NonNullable<RooftopSelectionRecord["second"]>["changed"]; source: AddressPointSource | null } => {
		const { hasStreetNumber, hasBlockNumber, hasUnresolvedLocality, hasAddressTarget } = passTwoAddressTarget(
			tree,
			resolved,
			scopeCountry
		)

		const ancestorDatabases =
			hasAddressTarget && ancestorSubdivision ? (inputs.regionDatabases?.(ancestorSubdivision) ?? null) : null

		const homeRegionLookup = regionMatchesScope ? regionAddressPoints : (ancestorDatabases?.addressPoints ?? null)
		const scoped = hasAddressTarget ? rooftopFor(scopeCountry, homeRegionLookup) : null
		const countryChanged = scopeCountry.toLowerCase() !== preResolveCountry
		const changed: NonNullable<RooftopSelectionRecord["second"]>["changed"] = []
		let secondSource: AddressPointSource | null = firstSource

		// A street-tier centroid stamped by `opts.addressPoints` came from the foreign lookup.
		// Any street hit without a dedicated street-centroid provider came from it as well.
		const foreignAddressPointStreetHit =
			addressPoints != null &&
			(hasResolvedAddressPointStreetCentroid(resolved) ||
				(opts.streetCentroids == null && opts.fallbackStreetCentroids == null && hasResolvedTier(resolved, "street")))

		const foreignAddressPointHit =
			addressPoints != null && (hasResolvedAddressPoint(resolved) || foreignAddressPointStreetHit)

		if (
			shouldAttachScopedAddressPoints(scoped, resolved, {
				hasStreetNumber,
				hasBlockNumber,
				hasUnresolvedLocality,
				foreignAddressPointStreetHit,
			})
		) {
			opts.addressPoints = scoped!.lookup
			secondSource = scoped!.source
			changed.push("address-points")
		} else if (addressPoints != null && countryChanged) {
			delete opts.addressPoints
			secondSource = null

			if (foreignAddressPointHit) {
				changed.push("address-points")
			}
		}

		if (opts.interpolation && regionCountry && regionCountry !== scopeCountry.toLowerCase()) {
			delete opts.interpolation

			if (hasResolvedTier(resolved, "interpolated")) {
				changed.push("interpolation")
			}
		}

		if (hasStreetNumber && (!hasResolvedAddressPoint(resolved) || changed.includes("address-points"))) {
			// When a national address-point lookup already triggers a second resolve, keep OSM
			// interpolation lazy so a national rooftop hit avoids opening the OSM database.
			const probeAbsent = !changed.includes("address-points") || scoped?.source !== "national"

			const scopedInterpolation =
				ancestorDatabases?.interpolation ?? inputs.interpolationForCountry?.(scopeCountry, probeAbsent)

			if (scopedInterpolation && opts.interpolation !== scopedInterpolation) {
				opts.interpolation = scopedInterpolation

				if (probeAbsent && !changed.includes("interpolation")) {
					changed.push("interpolation")
				}
			} else if (!scopedInterpolation && opts.interpolation && countryChanged) {
				delete opts.interpolation

				if (hasResolvedTier(resolved, "interpolated") && !changed.includes("interpolation")) {
					changed.push("interpolation")
				}
			}
		}

		const scopedMap = placetypeMapForCountry(scopeCountry)

		if (scopedMap !== opts.placetypeMap) {
			opts.placetypeMap = scopedMap
			changed.push("placetype-map")
		}

		// The street tier checks resolved countries ahead of pre-resolve hints on pass one.
		// A hint update without another input change skips a second resolve.
		if ((opts.streetCentroids || opts.fallbackStreetCentroids) && !streetHints.includes(scopeCountry.toLowerCase())) {
			opts.streetCountryHints = [scopeCountry.toLowerCase(), ...streetHints]
		}

		return { changed, source: secondSource }
	}

	return {
		id: GeocodeStageID.RooftopSelection,
		async run(tree, context) {
			const regionIsHome = regionAddressPoints != null && regionCountry === preResolveCountry
			const rooftop = rooftopFor(preResolveCountry, regionIsHome ? regionAddressPoints : null)
			const addressPoints = rooftop?.lookup ?? regionAddressPoints
			const firstSource: AddressPointSource | null = rooftop?.source ?? (regionAddressPoints ? "region" : null)

			if (addressPoints) {
				opts.addressPoints = addressPoints
			}

			let resolved = await runStage(resolveStage, tree, context)
			let second: RooftopSelectionRecord["second"] = null

			// Re-run when the resolved country changed or a locality's region ancestor opens a state database.
			const scopeCountry = resolvedCountryOf(resolved) ?? postcodeCountryScopeOf(resolved)
			const regionMatchesScope = regionAddressPoints != null && regionCountry === scopeCountry?.toLowerCase()
			const regionServedFirst = regionMatchesScope && rooftop == null

			const ancestorSubdivision =
				!regionMatchesScope && scopeCountry ? resolvedAncestorSubdivision(resolved, scopeCountry) : null

			const needsSubdivisionPassTwo =
				ancestorSubdivision != null && inputs.regionDatabases != null && !hasResolvedAddressPoint(resolved)

			if (
				scopeCountry &&
				((scopeCountry.toLowerCase() !== preResolveCountry && !regionServedFirst) || needsSubdivisionPassTwo)
			) {
				const plan = preparePassTwo(
					tree,
					resolved,
					scopeCountry,
					firstSource,
					addressPoints,
					regionMatchesScope,
					ancestorSubdivision
				)

				if (plan.changed.length && (!inputs.budget || inputs.budget.allowFallbackPass())) {
					resolved = await runStage(resolveStage, tree, context)
					second = { country: scopeCountry, source: plan.source, changed: plan.changed }
				}
			}

			// Probe other countries when a numbered address missed rooftops and interpolation.
			if (
				!hasResolvedAddressPoint(resolved) &&
				!hasResolvedTier(resolved, "interpolated") &&
				!inputs.budget?.isSpent() &&
				(inputs.regionDatabases || inputs.nationalDatabases || inputs.osmDatabases)
			) {
				const activeCountry = (resolvedCountryOf(resolved) ?? postcodeCountryScopeOf(resolved))?.toUpperCase() ?? null

				const corroborated =
					(inputs.regionDatabases || inputs.nationalDatabases
						? await corroborateCountryByPostcodeRooftop(tree, resolved, opts, inputs)
						: null) ?? (await corroborateCountryByLocalityRooftop(tree, resolved, opts, activeCountry, inputs))

				if (corroborated && corroborated.country !== activeCountry) {
					const changed: NonNullable<RooftopSelectionRecord["second"]>["changed"] = ["address-points"]

					opts.defaultCountry = {
						country: corroborated.country,
						source: "inferred",
						strength: ScopeStrength.Hard,
					}

					opts.hardCountry = corroborated.country
					delete opts.anchorPosterior
					const scoped = rooftopFor(corroborated.country)

					opts.addressPoints = scoped?.lookup ?? corroborated.lookup

					if (opts.interpolation && regionCountry && regionCountry !== corroborated.country.toLowerCase()) {
						delete opts.interpolation
					}

					const scopedMap = placetypeMapForCountry(corroborated.country)

					if (scopedMap !== opts.placetypeMap) {
						opts.placetypeMap = scopedMap
						changed.push("placetype-map")
					}

					if (
						(opts.streetCentroids || opts.fallbackStreetCentroids) &&
						!streetHints.includes(corroborated.country.toLowerCase())
					) {
						opts.streetCountryHints = [corroborated.country.toLowerCase(), ...streetHints]
						changed.push("street-country-hints")
					}

					resolved = await runStage(resolveStage, tree, context)
					second = { country: corroborated.country, source: scoped?.source ?? "national", changed }
				}
			}

			// Probe same-name localities and displaced regional address-point keys when a street
			// address without a postcode still fell back to the admin tier or missed.
			if (!hasResolvedAddressPoint(resolved) && !inputs.budget?.isSpent()) {
				const corroborated = await corroborateLocalityByStreet({
					tree,
					resolved,
					opts,
					resolver,
					rooftopFor,
					regionAddressPoints,
					regionCountry,
					...(inputs.budget ? { budget: inputs.budget } : {}),
				})

				if (corroborated) {
					second = {
						country: corroborated.country,
						source: (corroborated.source as AddressPointSource | null) ?? second?.source ?? null,
						changed: ["address-points"],
					}
				}
			}

			context.trace?.({
				kind: "rooftop-selection",
				stage: GeocodeStageID.RooftopSelection,
				first: { country: preResolveCountry, source: firstSource },
				second,
			})

			return resolved
		},
	}
}
