// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `resolveTree` walks an `AddressTree` top-down and decorates matched nodes.
 *
 * Child lookups are scoped by resolved parents to reduce ambiguity.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import { DEFAULT_PLACETYPE_MAP, isPlacetypeFallback } from "@mailwoman/codex/labels/placetype-map"
import { collectNodes, isShapeExcludedPostcode, type AddressNode, type AddressTree } from "@mailwoman/core/decoder"
import {
	type DefaultCountry,
	hardCountryOf,
	landmarkPlaceID,
	ScopeStrength,
	type ResolvedPlace,
	type ResolveOpts,
	type Resolver,
	type ResolverBackend,
	resolveSwitches,
	sprIDFromPlaceID,
} from "@mailwoman/core/resolver"
import { OutcomeLayer, OutcomeRequestError } from "@mailwoman/core/resolver/outcome"
import { isPresent } from "@mailwoman/core/values/objects"
import { countriesFromPostcodeFormat } from "@mailwoman/postcode/postcode-format"

import {
	applyAdminCoherence,
	applyExplicitCountryCoherence,
	applyParentFallbackContradiction,
	applyRegionCountryCoherence,
} from "#admin/coherence-passes"
import { firstRegionQualifier, partitionByContainment } from "#admin/containment"
import { COUNTY_DESIGNATOR_FALLBACK, countyFromDesignatedLocality } from "#admin/county-designator"
import { acceptFormerDivisions, FORMER_DIVISION_TAGS } from "#admin/former-division"
import { resolveCompoundMunicipality } from "#admin/jp-municipality"
import {
	arbitrateBareToponymRepick,
	emptyLocalityPick,
	emptyRegionPick,
	loneBareCountryNode,
	loneBareLocalityNode,
	loneBareRegionNode,
	probeBareToponymSides,
	scopedSublocalityCandidates,
} from "#bare-toponym-race"
import { decorateNode } from "#decorate-node"
import { applyExtentAdminWinner } from "#extent-winner"
import { filterQuery } from "#outcome/fetch"
import { orderSpanByOutcome, outcomeFetches, outcomePickStamps, outcomeState, spanLayerCandidates } from "#outcome/walk"
import {
	findPostcodeCountryScope,
	type PostcodeCountryScope,
	stampPostcodeCountryScope,
} from "#postcode/country-coherence"
import { applyPostcodeShapeCoherence } from "#postcode/shape-coherence"
import {
	applyCountryCode,
	applyExplicitCountryScope,
	maybeCountryDisplayNameFallback,
	readRegionCodeAsCountry,
	retagTrailingCountryLocality,
} from "#resolve/country-code"
import { excludeOSMSourcesFromBackend } from "#resolve/exclude-osm"
import { applyLandmark } from "#resolve/landmark"
import {
	agreesWithParent,
	applyCallerParentQualifier,
	applyParentPlaceCountry,
	applyParentScope,
	applySubregionQualifier,
	containmentStamps,
	readParentPlace,
} from "#resolve/parent-place"
import {
	applyPostcodeConsistency,
	applyRooftopConsistency,
	applySpanRescore,
	applyStreetResolutionTiers,
	createNodeTraceRecorder,
	firstPostcodeValue,
	lookupLimitFor,
	maybeMemoizeBackend,
	NOOP_TRACE_RECORDER,
	probeOtherBands,
	SUBREGION_CANDIDATES_PER_LOOKUP,
	type LookupPick,
	type NodeTraceRecorder,
	type ResolutionState,
	type ResolvedOpts,
	type WOFResolverOptions,
} from "#resolve/passes"
import { rankByPriors } from "#resolve/priors"
import {
	applyCountryAsRegion,
	applyCountryRegionCity,
	applyLocalityAsRegion,
	applyRegionCity,
	applyStreetAsSublocality,
	applyStreetAsTown,
	applySwappedLocalityCountry,
	applyTownVsLandmarkArbitration,
	applyVenueAsSublocality,
	applyVenueAsTown,
} from "#resolve/region-city"
import { applySiblingLocalityContainment } from "#resolve/sibling-locality"
import { applyWholeInputPlace } from "#resolve/whole-input"
import { placesOutsideCountryScope, retrieveWithSoftCountry, softScopeRetrieves } from "#scope-retrieval"
import * as streetTier from "#street"
import { DEFAULT_COUNTRY_PRIOR_WEIGHT } from "#toponym-prior"

/**
 * Build a `Resolver` from a `ResolverBackend`.
 */
export { DEFAULT_POSTCODE_MAX_MOVE_KM } from "#resolve/passes"

export function createWOFResolver(backend: ResolverBackend, opts?: WOFResolverOptions): Resolver {
	return new WOFResolver(maybeMemoizeBackend(backend, opts))
}

/**
 * The default country a lookup filters by, or undefined when none applies.
 * `country` lookups ignore an inferred scope.
 */
function scopedCountryFor(placetype: string, scope: DefaultCountry | null): string | undefined {
	if (!scope || (placetype === "country" && scope.source === "inferred")) return undefined

	return scope.country
}

/**
 * Reports whether the caller chose the default country scope.
 */
function isCallerScope(scope: DefaultCountry | null): boolean {
	return scope?.source === "caller"
}

class WOFResolver implements Resolver {
	readonly #backend: ResolverBackend
	readonly #excludingOSMSources: boolean
	#excludingOSMSourcesResolver: WOFResolver | null = null
	/**
	 * Coverage metadata surfaced from the backend artifact.
	 */
	readonly artifactCoverage: Resolver["artifactCoverage"]

	constructor(backend: ResolverBackend, excludingOSMSources = false) {
		this.#backend = backend
		this.#excludingOSMSources = excludingOSMSources
		this.artifactCoverage = backend.artifactCoverage ?? null

		Object.assign(this, backend.countriesForName ? { countriesForName: backend.countriesForName.bind(backend) } : {})
	}

	/**
	 * Direct `findPlace` passthrough.
	 */
	findPlace: Resolver["findPlace"] = (query) => this.#backend.findPlace(query)

	/**
	 * Direct `countriesForName` passthrough when the backend supports it.
	 */
	countriesForName?: Resolver["countriesForName"]

	async resolveTree(parsed: AddressTree, callerOpts: ResolveOpts = {}): Promise<AddressTree> {
		if (callerOpts.excludeOSMSources === true && !this.#excludingOSMSources) {
			this.#excludingOSMSourcesResolver ??= new WOFResolver(excludeOSMSourcesFromBackend(this.#backend), true)

			return this.#excludingOSMSourcesResolver.resolveTree(parsed, callerOpts)
		}

		const tree = await retagTrailingCountryLocality(readRegionCodeAsCountry(parsed), this.#backend)

		// Every on/off switch resolves against the one defaults table, so the reads below are plain truthiness.
		const opts: ResolvedOpts = { ...callerOpts, ...resolveSwitches(callerOpts) }

		// Early postcode-shape pass.
		// Runs sync and can only narrow candidates.
		const shapeVerdict = applyPostcodeShapeCoherence(tree.roots)

		const state: ResolutionState = {
			lookupsRemaining: opts.maxLookups ?? 10,
			// If provided, `placetypeMap` fully replaces the default.
			placetypeMap: opts.placetypeMap ?? DEFAULT_PLACETYPE_MAP,
			minWinningScore: opts.minWinningScore ?? 0,
			minScoreRefusals: 0,
			candidatesPerLookup: opts.candidatesPerLookup ?? 5,
			subregionCandidatesPerLookup: opts.candidatesPerLookup ?? SUBREGION_CANDIDATES_PER_LOOKUP,
			// One scope value: a hard scope filters, and a soft one ranks.
			defaultCountry: hardCountryOf(opts.defaultCountry) ? opts.defaultCountry! : null,
			softCountry: opts.defaultCountry?.strength === ScopeStrength.Soft ? opts.defaultCountry : null,
			softCountryWeight: opts.softCountryWeight ?? DEFAULT_COUNTRY_PRIOR_WEIGHT,
			scopeCountryRetrieval: opts.scopeCountryRetrieval,
			parentPlace: opts.parentPlace ? readParentPlace(this.#backend, opts.parentPlace) : null,
			bareLocalityNode: loneBareLocalityNode(tree, opts.placetypeMap ?? DEFAULT_PLACETYPE_MAP),
			bareRegionNode: loneBareRegionNode(tree, opts.placetypeMap ?? DEFAULT_PLACETYPE_MAP),
			bareCountryNode: loneBareCountryNode(tree, opts.placetypeMap ?? DEFAULT_PLACETYPE_MAP),
			parentFallback: true,
			// Only enable unreachable diagnostics when a trace sink exists.
			...(opts.diagnoseUnreachable && opts.traceSink ? { diagnoseUnreachable: true } : {}),
			postcode: firstPostcodeValue(tree.roots),
			// Derive format-implied countries when not provided.
			postcodeFormatCountries:
				opts.postcodeFormatCountries ?? countriesFromPostcodeFormat(firstPostcodeValue(tree.roots)),
			fuzzyCountryScope: opts.fuzzyCountryScope,
			bias: opts.bias,
			anchorPosterior: opts.anchorPosterior,
			anchorWeight: opts.anchorWeight ?? 2,
			capitalLevel: opts.capitalLevel,
			hardCountry: opts.hardCountry,
			includeAncestors: opts.includeAncestors,
			countyDesignatorFallback: opts.countyDesignatorFallback,
			...(opts.formerDivisions && opts.formerDivisionLookup
				? { formerDivisionLookup: opts.formerDivisionLookup, pendingFormerDivisions: new Map() }
				: {}),
			regionQualifier: firstRegionQualifier(tree.roots),
			...(opts.traceSink ? { traceSink: opts.traceSink } : {}),
			...outcomeState(tree, opts, this.#backend),
		}

		applyParentPlaceCountry(state)

		// Pre-walk postcode-country coherence pass.
		// This is the only pass allowed to override `defaultCountry`.
		let postcodeScope: PostcodeCountryScope | null = null

		// Explicit country text in the tree can pre-scope the walk.
		// Explicit scope outranks inferred default scope.
		const explicitScope = applyExplicitCountryScope(tree.roots, state)

		if (state.postcode) {
			postcodeScope = await findPostcodeCountryScope(tree.roots, this.#backend, {
				postcode: state.postcode,
				defaultCountry: state.defaultCountry?.country ?? null,
				...(shapeVerdict.narrowing ? { candidateSystems: shapeVerdict.narrowing } : {}),
				...(opts.postcodeCountryCoherenceThresholdKm != null
					? { thresholdKm: opts.postcodeCountryCoherenceThresholdKm }
					: {}),
			})

			if (postcodeScope) {
				// Override default country for the walk.
				// The postcode's country replaces the scope but keeps its source.
				state.defaultCountry = { country: postcodeScope.country, source: state.defaultCountry?.source ?? "caller" }
			}
		}

		const newRoots: AddressNode[] = []

		for (const root of tree.roots) {
			newRoots.push(await this.#walk(root, /* parentResolved */ null, state))
		}

		await applySiblingLocalityContainment(newRoots, this.#backend, {
			placetype: state.placetypeMap.locality ?? "locality",
			limit: state.candidatesPerLookup,
			traceSink: state.traceSink ?? null,
		})

		// Stamp metadata for postcode-country override.
		if (postcodeScope) {
			stampPostcodeCountryScope(newRoots, postcodeScope)
		}

		// Stamp metadata when explicit country pre-scope was used.
		if (explicitScope) {
			for (const root of newRoots) {
				if (root.tag === "country") {
					root.metadata = { ...root.metadata, explicit_country_scope: explicitScope }
				}
			}
		}

		// Clear contradictory parent-fallback picks before coherence passes.
		applyParentFallbackContradiction(newRoots)

		const callerCountry = isCallerScope(state.defaultCountry) ? state.defaultCountry!.country : null

		await applyAdminCoherence(newRoots, this.#backend, {
			callerCountry,
			inferredCountry: state.defaultCountry?.source === "inferred" ? state.defaultCountry.country : null,
			subregionLimit: state.subregionCandidatesPerLookup,
		})

		// Re-resolve locality when explicit country contradicts it.
		await applyExplicitCountryCoherence(newRoots, this.#backend)
		// Re-resolve foreign region/locality pairs blocked by locale scope.
		await applyRegionCountryCoherence(newRoots, this.#backend, state.defaultCountry?.country ?? null)
		await applyRegionCity(newRoots, this.#backend)
		await applyCountryRegionCity(newRoots, this.#backend, state.capitalLevel)
		await applyCountryAsRegion(newRoots, this.#backend)
		await applySwappedLocalityCountry(newRoots, this.#backend)
		await applyVenueAsTown(newRoots, this.#backend, opts.landmarks)
		await applyStreetAsTown(newRoots, this.#backend)

		if (callerCountry) {
			await applyLocalityAsRegion(newRoots, this.#backend, callerCountry)
		}

		const written = opts.writtenInput ?? tree.raw

		await applyCountryCode(newRoots, written, this.#backend)

		if (opts.landmarks) {
			await applyTownVsLandmarkArbitration(newRoots, opts.landmarks)
			await applyLandmark(newRoots, written, opts.landmarks, opts.outcome ?? null)
		}

		await applyVenueAsSublocality(newRoots, this.#backend)
		await applyWholeInputPlace(newRoots, written, this.#backend, callerCountry, state.capitalLevel)

		// The postcode and rooftop passes hold a locality to the same distance from their point.
		const consistencyThresholdKm = opts.postcodeConsistencyThresholdKm ?? 50

		await applyPostcodeConsistency(
			newRoots,
			consistencyThresholdKm,
			opts.postcodeConsistencyMaxMoveKm,
			opts.extentAdminWinner
		)

		// A register can key a borough's or neighborhood's addresses to an ancestor's name,
		// so a miss retries the ancestors.
		const ancestorsOf = this.#backend.ancestors?.bind(this.#backend)

		const addressPointOptions =
			opts.positionPreference || opts.includePositions || opts.includeRecord || opts.budget
				? {
						...(opts.positionPreference ? { positionPreference: opts.positionPreference } : {}),
						...(opts.includePositions ? { includePositions: true } : {}),
						...(opts.includeRecord ? { includeRecord: true } : {}),
						...(opts.budget ? { budget: opts.budget } : {}),
					}
				: undefined

		// Optional exact address-point tier.
		if (opts.addressPoints) {
			await streetTier.applyAddressPoint(newRoots, opts.addressPoints, ancestorsOf, addressPointOptions)
		}

		// Optional interpolation tier after exact points.
		if (opts.interpolation) {
			streetTier.applyInterpolation(newRoots, opts.interpolation, opts.interpolationRadiusCalibration)
		}

		// Span-rescore fallback tier.
		// Skip when a min-score refusal already occurred.
		let rescored = false

		if (state.minScoreRefusals === 0) {
			rescored = await applySpanRescore(
				newRoots,
				tree.raw,
				this.#backend,
				// A caller-sourced scope (caller default, parent place, explicit country node, or postcode coherence)
				// filters span-rescore probes so an unresolved country code cannot escape abroad.
				state.defaultCountry?.source === "caller" ? { ...opts, defaultCountry: state.defaultCountry } : opts,
				!state.defaultCountry && softScopeRetrieves(state) ? state.softCountry!.country : null
			)
		}

		if (opts.osmPlaces) {
			await applyLandmark(newRoots, opts.writtenInput ?? tree.raw, opts.osmPlaces, opts.outcome ?? null, {
				...opts,
				backend: this.#backend,
				includeAncestors: state.includeAncestors,
			})
		}

		// Retry address points when span-rescore added a place node, then check rooftop consistency.
		if (opts.addressPoints) {
			if (rescored) {
				await streetTier.applyAddressPoint(newRoots, opts.addressPoints, ancestorsOf, addressPointOptions)
			}

			await applyRooftopConsistency(newRoots, consistencyThresholdKm, this.#backend)
		}

		await applyStreetResolutionTiers(newRoots, tree.raw, opts, () => applyStreetAsSublocality(newRoots, this.#backend))

		// Optional extent-based selection across coherent street, postcode, and locality candidates.
		if (opts.extentAdminWinner) {
			applyExtentAdminWinner(newRoots)
		}

		// A value no current division answered is accepted when a former division of that name covered the settlement.
		if (state.pendingFormerDivisions?.size && this.#backend.ancestors) {
			acceptFormerDivisions(newRoots, state.pendingFormerDivisions, this.#backend.ancestors.bind(this.#backend))
		}

		// Re-populate ancestors for nodes replaced or newly resolved by post-walk passes.
		if (state.includeAncestors && this.#backend.ancestors) {
			for (const node of collectNodes(newRoots, (n) => n.metadata?.["ancestors"] == null)) {
				const id = sprIDFromPlaceID(node.placeID)

				if (id != null) {
					node.metadata = { ...node.metadata, ancestors: this.#backend.ancestors(id) }
				}
			}
		}

		return { raw: tree.raw, roots: newRoots }
	}

	async #walk(node: AddressNode, parentResolved: ResolvedPlace | null, state: ResolutionState): Promise<AddressNode> {
		// Clone.
		// The caller's nodes stay as they were passed in.
		const decorated: AddressNode = { ...node, children: [] }

		const placetype = state.placetypeMap[node.tag as ComponentTag]

		let resolved: ResolvedPlace | null = null

		// Skip lookup for shape-excluded postcode spans.
		if (placetype && state.lookupsRemaining > 0 && node.value.trim() && !isShapeExcludedPostcode(node)) {
			let picked = await this.#lookupAndPick(node, placetype, parentResolved, state)

			// Compound JP municipality handling with scoped fallback control.
			if (!picked && node.tag === "municipality") {
				picked = await resolveCompoundMunicipality(
					node.value,
					parentResolved,
					() => state.lookupsRemaining > 0,
					async (value, scope, parentFallback) => {
						const prior = state.parentFallback
						state.parentFallback = prior && parentFallback

						try {
							return await this.#lookupAndPick({ ...node, value }, placetype, scope, state)
						} finally {
							state.parentFallback = prior
						}
					}
				)
			}

			if (picked) {
				resolved = picked.top
				decorateNode(decorated, picked.top, picked.alternatives, picked.considered)

				// A landmark that won an outcome-ordered span keeps its own identifier scheme.
				if (picked.top.layer && picked.top.layer !== OutcomeLayer.Candidate) {
					decorated.placeID = landmarkPlaceID(picked.top.id)
				}

				if (picked.metadata) {
					decorated.metadata = { ...decorated.metadata, ...picked.metadata }
				}

				// Retag bare-toponym repicks to the resolved admin type.
				if (decorated.metadata?.["bare_country_repick"]) {
					decorated.tag = "country"
				} else if (decorated.metadata?.["bare_region_repick"]) {
					decorated.tag = "region"
				} else if (decorated.metadata?.["bare_locality_repick"]) {
					decorated.tag = "locality"
				} else if (decorated.metadata?.[COUNTY_DESIGNATOR_FALLBACK]) {
					decorated.tag = "subregion"
				}

				// Optional lineage attachment.
				if (state.includeAncestors && this.#backend.ancestors) {
					decorated.metadata = { ...decorated.metadata, ancestors: this.#backend.ancestors(picked.top.id) }
				}
			} else if (state.formerDivisionLookup && FORMER_DIVISION_TAGS.has(node.tag)) {
				// No current division answered, so the value may name a former one, checked after the walk.
				const country = parentResolved?.country ?? state.defaultCountry?.country ?? null
				const matches = state.formerDivisionLookup.divisionsNamed(node.value, country)

				if (matches.length) {
					state.pendingFormerDivisions!.set(decorated, matches)
				}
			}
		}

		const carryParent =
			node.tag === "country" &&
			state.overseasTerritoryScope != null &&
			resolved?.country?.toUpperCase() === state.overseasTerritoryScope.sovereign
				? null
				: (resolved ?? parentResolved)

		for (const child of node.children) {
			decorated.children.push(await this.#walk(child, carryParent, state))
		}

		return decorated
	}

	/**
	 * A soft scope's own rows merged into an unscoped lookup's candidates, under scope retrieval.
	 *
	 * It returns `candidates` unchanged without a soft country, when the lookup already
	 * has a country, or when the soft scope ranks only.
	 */
	async #withSoftCountryRows(
		query: Parameters<ResolverBackend["findPlace"]>[0],
		candidates: ResolvedPlace[],
		softCountry: string | null,
		state: ResolutionState,
		rec: NodeTraceRecorder
	): Promise<ResolvedPlace[]> {
		if (!softCountry || query.country || !softScopeRetrieves(state)) return candidates

		rec.check("soft_country_retrieval")
		const merged = await retrieveWithSoftCountry(this.#backend, query, candidates, softCountry)

		rec.stage("soft_country", merged)

		return merged
	}

	/**
	 * A hard caller parent's split of the ranked candidates into those its lineage agrees with
	 * and the excluded rest, each marked `outsideScope`.
	 *
	 * Without a hard parent or an ancestors lookup, every candidate is kept.
	 */
	#applyHardParent(
		ranked: ResolvedPlace[],
		qualifierIsParent: boolean,
		state: ResolutionState,
		rec: NodeTraceRecorder
	): { kept: ResolvedPlace[]; excluded: ResolvedPlace[] } {
		const parent = state.parentPlace

		if (parent?.scope.strength !== ScopeStrength.Hard || !this.#backend.ancestors) return { kept: ranked, excluded: [] }

		const ancestors = this.#backend.ancestors.bind(this.#backend)
		const agrees = (c: ResolvedPlace) => agreesWithParent(c, parent, ancestors, qualifierIsParent)
		const kept = ranked.filter(agrees)

		rec.stage("parent_scope", kept)

		return {
			kept,
			excluded: ranked.filter((c) => !agrees(c)).map((c) => ({ ...c, outsideScope: true as const })),
		}
	}

	/**
	 * The same-name places outside a hard default country, for the node's
	 * `considered` list, under scope retrieval.
	 *
	 * The probe changes no pick, so a backend error is traced and answers no places.
	 */
	async #placesOutsideScope(
		query: Parameters<ResolverBackend["findPlace"]>[0],
		state: ResolutionState,
		rec: NodeTraceRecorder
	): Promise<ResolvedPlace[]> {
		if (!state.scopeCountryRetrieval || !query.country) return []

		try {
			const outside = await placesOutsideCountryScope(this.#backend, query, query.country)

			rec.check(`outside_scope: ${outside.length}`)

			return outside
		} catch (error) {
			rec.check(`outside_scope_error: ${(error as Error).message}`)

			return []
		}
	}

	/**
	 * The county of a designated `locality` value's name in its region, when the locality
	 * lookup found no locality known to be inside that region.
	 *
	 * A candidate is known inside when the lookup was scoped by the region and kept it,
	 * or when the qualifier containment partition marked it contained.
	 * A candidate whose containment neither the region scope nor the partition
	 * computed keeps the locality pick.
	 *
	 * A `locality` lookup is region-scoped exactly when its resolved parent has
	 * a numeric id (`applyParentScope`).
	 */
	async #countyDesignatorPick(
		node: AddressNode,
		placetype: string,
		country: string | undefined,
		candidates: readonly ResolvedPlace[],
		parentResolved: ResolvedPlace | null,
		state: ResolutionState,
		rec: NodeTraceRecorder
	): Promise<LookupPick | null> {
		if (!state.countyDesignatorFallback || placetype !== "locality" || node.tag !== "locality" || !country) return null

		const regionScoped = typeof parentResolved?.id === "number"

		const inRegion = candidates.some(
			(c) => c.containedByQualifier === true || (regionScoped && c.regionScopeMiss !== true)
		)

		const unplaced = candidates.some((c) => c.containedByQualifier == null && !regionScoped)

		if (inRegion || unplaced) return null

		const parentIsRegion = parentResolved?.placetype === "region" || parentResolved?.placetype === "macroregion"

		const county = await countyFromDesignatedLocality(this.#backend, node.value, {
			country,
			regionID: parentIsRegion && typeof parentResolved.id === "number" ? parentResolved.id : null,
			regionQualifier: state.regionQualifier ?? null,
			limit: state.candidatesPerLookup,
		})

		if (!county) return null

		rec.check(COUNTY_DESIGNATOR_FALLBACK)
		rec.emit({ id: county.top.id, name: county.top.name, source: COUNTY_DESIGNATOR_FALLBACK })

		return { ...county, metadata: { [COUNTY_DESIGNATOR_FALLBACK]: true } }
	}

	/**
	 * The best per-country winner of an unconstrained postcode probed in each format-implied country,
	 * with the other countries' winners as `considered`, or null when no country holds the code.
	 */
	async #postcodeFormatProbe(
		query: Parameters<ResolverBackend["findPlace"]>[0],
		countries: readonly string[],
		rec: NodeTraceRecorder
	): Promise<(LookupPick & { considered: ResolvedPlace[] }) | null> {
		rec.check("postcode_format_probe")
		let best: ResolvedPlace | null = null
		const countryWinners: ResolvedPlace[] = []

		for (const impliedCountry of countries) {
			try {
				const hits = await this.#backend.findPlace({ ...query, country: impliedCountry })
				const top = hits[0]

				if (top) {
					countryWinners.push(top)
				}

				// Keep the best per-country winner by score.
				if (top && (!best || top.score > best.score)) {
					best = top
				}
			} catch {
				// Treat per-country probe errors as misses.
			}
		}

		if (!best) return null

		rec.emit({ id: best.id, name: best.name, source: "postcode_format_probe" })

		return { top: best, alternatives: [], considered: countryWinners.filter((c) => c !== best) }
	}

	/**
	 * Exact sub-locality candidates for a country-scoped `locality` miss on a multi-node tree.
	 *
	 * Keeps `macrohood`, `neighbourhood`, and `microhood` settlements reachable without a region.
	 */
	async #scopedSublocalityFallback(
		placetype: string,
		node: AddressNode,
		query: Parameters<ResolverBackend["findPlace"]>[0],
		state: ResolutionState,
		candidates: ResolvedPlace[],
		rec: NodeTraceRecorder
	): Promise<ResolvedPlace[]> {
		if (candidates.length || placetype !== "locality" || node === state.bareLocalityNode || query.country == null) {
			return candidates
		}

		const fallback = await scopedSublocalityCandidates(this.#backend, query)

		if (fallback.length) {
			rec.check("scoped_sublocality_fallback")
			rec.stage("sublocality_fallback", fallback)
		}

		return fallback
	}

	#buildLookupQuery(
		node: AddressNode,
		placetype: string,
		parentResolved: ResolvedPlace | null,
		state: ResolutionState
	): {
		query: Parameters<ResolverBackend["findPlace"]>[0]
		parentContainment: boolean
		callerParentQualifies: boolean
		subregionQualifies: boolean
		containmentEligible: boolean
		defaultCountryForLookup: string | undefined
		outcomeSpan: NonNullable<ResolutionState["outcome"]> | null
	} {
		const query: Parameters<ResolverBackend["findPlace"]>[0] = {
			text: node.value,
			placetype,
			limit: lookupLimitFor(node, placetype, state),
		}

		// Optional proximity bias reorders candidates without changing the candidate set.
		if (state.bias && state.bias.length) {
			query.bias = state.bias
		}

		const parentContainment = applyParentScope(query, node, parentResolved)
		const callerParentQualifies = applyCallerParentQualifier(query, state)

		// Country scope precedence: parent -> default -> node hint -> hard country.
		const countryHint = node.metadata?.["country_hint"]

		// Do not apply inferred default-country filtering to country lookups.
		const defaultCountryForLookup =
			placetype === "country" && state.overseasTerritoryScope != null
				? state.overseasTerritoryScope.sovereign
				: scopedCountryFor(placetype, state.defaultCountry)

		const country =
			parentResolved?.country ??
			defaultCountryForLookup ??
			(typeof countryHint === "string" ? countryHint : null) ??
			state.hardCountry

		if (country) {
			query.country = country
		}

		// Optional fuzzy-country hint for typo-fuzzy backend logic.
		if (state.fuzzyCountryScope) {
			query.fuzzyCountry = state.fuzzyCountryScope
		}

		// Optional containment rerank for locality using a resolved subregion or region qualifier.
		const subregionQualifies = applySubregionQualifier(query, node, placetype, parentResolved, state)

		const containmentEligible =
			placetype === "locality" &&
			state.regionQualifier != null &&
			!isCallerScope(state.defaultCountry) &&
			// The caller's parent outranks the parsed region.
			!state.parentPlace

		if (containmentEligible) {
			query.regionQualifier = state.regionQualifier!
		}

		// Optional locality postcode hint.
		if (placetype === "locality" && state.postcode) {
			query.postcode = state.postcode
		}

		// The filter is a predicate of each fetch of the span outcome ordering applies to.
		const outcomeSpan = state.outcome?.target === node ? state.outcome : null

		if (outcomeSpan) {
			query.outcome = filterQuery(outcomeSpan.request)
		}

		return {
			query,
			parentContainment,
			callerParentQualifies,
			subregionQualifies,
			containmentEligible,
			defaultCountryForLookup,
			outcomeSpan,
		}
	}

	async #lookupAndPick(
		node: AddressNode,
		placetype: string,
		parentResolved: ResolvedPlace | null,
		state: ResolutionState
	): Promise<{
		top: ResolvedPlace
		alternatives: ResolvedPlace[]
		/**
		 * The probe winners the pick passed over.
		 * Only the geocode result's candidate list reads them.
		 */
		considered?: ResolvedPlace[]
		metadata?: Record<string, unknown>
	} | null> {
		state.lookupsRemaining--

		const {
			query,
			parentContainment,
			callerParentQualifies,
			subregionQualifies,
			containmentEligible,
			defaultCountryForLookup,
			outcomeSpan,
		} = this.#buildLookupQuery(node, placetype, parentResolved, state)

		// Trace recorder (no-op when no sink).
		const rec = state.traceSink ? createNodeTraceRecorder(state.traceSink) : NOOP_TRACE_RECORDER

		// Bind a snapshot so later query mutations do not affect trace history.
		rec.bind(node, placetype, { ...query }, state.candidatesPerLookup)

		let candidates: ResolvedPlace[]

		// The anchor posterior and both country scopes act on region and locality lookups only.
		const anchorEligible = placetype === "region" || placetype === "locality"

		// A soft scope ranks a lookup no hard country, tree parent or anchor posterior already scopes.
		const softCountry =
			anchorEligible && !state.defaultCountry && !state.anchorPosterior ? (state.softCountry?.country ?? null) : null

		// The places a hard scope excluded, reported on `considered`.
		let outsideScope: ResolvedPlace[] = []

		// For unconstrained postalcodes, probe format-implied countries only.
		if (placetype === "postalcode" && !query.country && state.postcodeFormatCountries?.length) {
			const probed = await this.#postcodeFormatProbe(query, state.postcodeFormatCountries, rec)

			if (probed) return probed

			candidates = []
		} else {
			try {
				candidates = await this.#backend.findPlace(query)
				rec.stage("initial", candidates)
				candidates = await maybeCountryDisplayNameFallback(this.#backend, node, query, placetype, candidates, rec)

				// Surface backend region-scope fallback as a trace check.
				if (candidates[0]?.regionScopeMiss) {
					rec.check("region_scope_miss")
				}

				// If parent scope misses, retry once without parent scope.
				if (!candidates.length && state.parentFallback && query.parentID != null) {
					delete query.parentID
					rec.check("parent_fallback_retry")
					candidates = await this.#backend.findPlace(query)
					rec.stage("parent_fallback", candidates)
				}

				candidates = await this.#withSoftCountryRows(query, candidates, softCountry, state, rec)

				if (outcomeSpan) {
					const bareName =
						(placetype === "locality" && node === state.bareLocalityNode) ||
						(placetype === "region" && node === state.bareRegionNode)

					candidates = await outcomeFetches(this.#backend, query, outcomeSpan, bareName, candidates)
					rec.stage("outcome_fetch", candidates)
				}

				// Only a lookup the default country filtered reports the same-name places outside it.
				const filteredByDefault =
					anchorEligible && !parentResolved && query.country != null && query.country === defaultCountryForLookup

				outsideScope = filteredByDefault ? await this.#placesOutsideScope(query, state, rec) : []

				// Optional diagnostics: record other bands that can resolve this value.
				if (!candidates.length && state.diagnoseUnreachable) {
					rec.reachable(await probeOtherBands(this.#backend, query, placetype))
				}
			} catch (error) {
				// A refused outcome request is the caller's error, and the walk can't answer past it.
				if (error instanceof OutcomeRequestError) throw error

				// Defensive: backend errors shouldn't abort the whole tree walk.
				rec.check(`backend_error: ${(error as Error).message}`)
				rec.emit(null)

				return null
			}
		}

		// A designated county span resolves as its region's county.
		const recovered = await this.#countyDesignatorPick(
			node,
			placetype,
			query.country,
			candidates,
			parentResolved,
			state,
			rec
		)

		if (recovered) return recovered

		candidates = await this.#scopedSublocalityFallback(placetype, node, query, state, candidates, rec)

		// The landmark layers are read for the same span, so their candidates are ordered with the table's.
		const layered = outcomeSpan
			? await spanLayerCandidates(outcomeSpan, node, query.country ?? null, parentResolved)
			: null

		// Bare-toponym race: single-node locality and region spans probe sibling admin bands.
		// Explicit caller outcome hints or filters govern their span.
		// Default head ordering still arbitrates bare region and country spans.
		const hasExplicitOutcome = Boolean(outcomeSpan?.request.hint != null || outcomeSpan?.request.filter?.length)
		const isBareRace = !outcomeSpan && placetype === "locality" && node === state.bareLocalityNode
		const isBareRegionRace = !hasExplicitOutcome && placetype === "region" && node === state.bareRegionNode
		const isBareCountryRace = !hasExplicitOutcome && placetype === "country" && node === state.bareCountryNode

		if (isBareRace || isBareRegionRace) {
			rec.check("bare_race")
		}

		const { bareCountry, bareRegion, bareLocalities } = await probeBareToponymSides(this.#backend, {
			text: node.value,
			scopedCountry: query.country,
			softCountry,
			retrieveSoft: softScopeRetrieves(state),
			limit: state.candidatesPerLookup,
			isBareLocalityRace: isBareRace,
			isBareRegionRace,
		})

		const bareLocalityPromotion = bareLocalities.length
			? rankByPriors(bareLocalities, anchorEligible, softCountry, node, state, NOOP_TRACE_RECORDER)
			: null

		const bareLocality = bareLocalityPromotion?.ranked[0] ?? null

		// The race probes a pick passes over, kept for the geocode result's candidate list.
		const raceLosers = (picked: ResolvedPlace | null): ResolvedPlace[] =>
			[bareCountry, bareRegion, bareLocality].filter(isPresent).filter((probe) => probe !== picked)

		if (!candidates.length && !layered?.candidates.length) {
			// With no primary-band candidates, a bare name takes a sibling admin, locality, or sub-locality namesake.
			const pick = isBareRace
				? await emptyLocalityPick(this.#backend, node.value, query.country, bareCountry, bareRegion)
				: isBareRegionRace
					? await emptyRegionPick(this.#backend, node.value, query.country, bareCountry, bareLocality)
					: null

			if (pick) {
				rec.check(pick.check)
				rec.emit({ id: pick.place.id, name: pick.place.name, source: pick.source })

				return {
					top: pick.place,
					alternatives: [],
					considered: [...raceLosers(pick.place), ...outsideScope],
					metadata: pick.metadata,
				}
			}

			rec.emit(null)

			return null
		}

		const softPromotion = rankByPriors(candidates, anchorEligible, softCountry, node, state, rec)
		let ranked = softPromotion.ranked

		if (outcomeSpan && layered) {
			ranked = orderSpanByOutcome(ranked, outcomeSpan, layered.candidates, state.anchorPosterior)
			rec.stage("outcome", ranked)
		}

		// Final containment partition.
		// It reads the address's own qualifier and preserves the exact-match tier.
		const qualifierPartition = containmentEligible || parentContainment || callerParentQualifies || subregionQualifies

		if (qualifierPartition) {
			ranked = partitionByContainment(
				ranked,
				(c) => c.containedByQualifier === true,
				(c) => c.exactMatch === true
			)

			rec.stage("containment", ranked)
		}

		// Prefer exact requested placetype over macro fallback.
		const hasFallbackCandidate = ranked.some((c) => isPlacetypeFallback(placetype, c.placetype))

		if (hasFallbackCandidate && ranked.length > 1) {
			ranked = [
				...ranked.filter((c) => !isPlacetypeFallback(placetype, c.placetype)),
				...ranked.filter((c) => isPlacetypeFallback(placetype, c.placetype)),
			]

			rec.stage("exact_type", ranked)
		}

		const parentScoped = this.#applyHardParent(ranked, callerParentQualifies, state, rec)

		ranked = parentScoped.kept
		outsideScope = [...parentScoped.excluded, ...outsideScope]

		if (!ranked.length) {
			rec.check("parent_scope_excluded_all")
			rec.emit(null)

			return null
		}

		const top = ranked[0]!

		if (top.score < state.minWinningScore) {
			state.minScoreRefusals++
			rec.check("min_score_reject")
			rec.emit(null)

			return null
		}

		// Bare-toponym admin repick rules.
		const repick = await arbitrateBareToponymRepick(this.#backend, {
			top,
			ranked,
			text: node.value,
			isBareLocalityRace: isBareRace,
			isBareAdminForRegionCheck:
				!hasExplicitOutcome &&
				((placetype === "region" && node === state.bareRegionNode) ||
					(placetype === "locality" && node === state.bareLocalityNode)),
			isBareCountryRace,
			bareCountry,
			bareRegion,
			bareLocalityRanked: bareLocalityPromotion?.ranked ?? [],
			bareLocalityPromoted: bareLocalityPromotion?.promoted ?? null,
			...(state.capitalLevel ? { capitalLevel: state.capitalLevel } : {}),
		})

		if (repick) {
			rec.check(repick.check)
			rec.emit({ id: repick.place.id, name: repick.place.name, source: repick.source })

			return {
				top: repick.place,
				alternatives: ranked,
				considered: [...raceLosers(repick.place), ...outsideScope],
				metadata: { [repick.check]: true },
			}
		}

		// Stamp fallback quality when a macro-type winner stands in.
		if (isPlacetypeFallback(placetype, top.placetype)) {
			top.resolutionQuality = "fallback"
			rec.check("placetype_fallback")
		}

		rec.emit({ id: top.id, name: top.name, source: "ranked" })

		// Trace receipts for mechanism-level observability.
		const pickMetadata = {
			...containmentStamps(qualifierPartition, parentContainment, ranked, top),
			...(top.variantAliasExempted === true ? { variant_alias_exemption: true } : {}),
			// The soft scope's promotion moved this place ahead of a larger namesake.
			...(top === softPromotion.promoted ? { soft_country_promotion: softCountry } : {}),
			...(outcomeSpan ? outcomePickStamps(top, layered?.hits ?? new Map()) : {}),
			// Mark picks admitted outside resolved parent scope.
			...((parentResolved && typeof parentResolved.id === "number" && query.parentID == null) ||
			top.regionScopeMiss === true
				? { parent_fallback: true }
				: {}),
		}

		return {
			top,
			alternatives: ranked.slice(1),
			considered: [...raceLosers(null), ...outsideScope],
			...(Object.keys(pickMetadata).length ? { metadata: pickMetadata } : {}),
		}
	}
}
