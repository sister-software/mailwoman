// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { matchCountry, matchSubdivision, resolveCountryISO2 } from "@mailwoman/codex/country"
import { overseasTerritoryForCountry } from "@mailwoman/codex/fr/code-postal"
import { PLACETYPE_FILTER_GROUPS } from "@mailwoman/codex/labels/placetype-map"
import { formatPlaceID, type ResolvedPlace, type ResolverBackend, sprIDFromPlaceID } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { isLatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"

import { decorateNode, isResolvedWithCoord, PICK_METADATA_KEYS, placeOfNode } from "#decorate-node"
import { foldName } from "#fold-name"
import { firstPostcodeValue, SUBREGION_CANDIDATES_PER_LOOKUP } from "#resolve/passes"

const REGION_LINEAGE_PLACETYPES: ReadonlySet<string> = new Set(PLACETYPE_FILTER_GROUPS["region"] ?? ["region"])

const ADMIN_ANCESTOR_PLACETYPES: ReadonlySet<string> = new Set([
	...REGION_LINEAGE_PLACETYPES,
	"macroregion",
	"county",
	"macrocounty",
	"dependency",
	"localadmin",
])

function placeIDValue(node: AddressNode): string | null {
	const match = /^[a-z0-9-]+:(.+)$/u.exec(node.placeID ?? "")

	return match?.[1] ?? null
}

function ancestorMatchesRegion(
	node: AddressNode,
	regionHere: AddressNode,
	regionID: string,
	ancestors: ReadonlyArray<{ id: number | string; placetype: string; name?: string }>
): boolean {
	if (ancestors.some((a) => String(a.id) === regionID)) return true

	const regionCountry = regionHere.metadata?.["resolver_country"]
	const nodeCountry = node.metadata?.["resolver_country"]

	if (
		typeof regionCountry === "string" &&
		typeof nodeCountry === "string" &&
		regionCountry.toUpperCase() !== nodeCountry.toUpperCase()
	) {
		return false
	}

	const regionBox = regionHere.metadata?.["resolver_bbox"]

	if (
		isLatLonBounds(regionBox) &&
		node.lat != null &&
		node.lon != null &&
		!latLonBoundsContain(regionBox, node.lat, node.lon)
	) {
		return false
	}

	const regionNames = new Set<string>()
	const resolvedName = regionHere.metadata?.["resolver_name"]

	if (typeof resolvedName === "string" && resolvedName.trim()) {
		regionNames.add(foldName(resolvedName))
	}

	if (regionHere.value.trim()) {
		regionNames.add(foldName(regionHere.value))
	}

	if (!regionNames.size) return false

	return ancestors.some(
		(a) => typeof a.name === "string" && ADMIN_ANCESTOR_PLACETYPES.has(a.placetype) && regionNames.has(foldName(a.name))
	)
}

/**
 * Un-resolves a parent-fallback pick whose stamped ancestors name a different region.
 * Marks the cleared node with `parent_fallback_refused`.
 *
 * A pick whose ancestor chain identifies no region is kept for incomplete hierarchies.
 *
 * A pick whose ancestor chain holds an administrative ancestor matching the resolved
 * region's name in the same country and bounding box is also kept.
 */
export function applyParentFallbackContradiction(roots: readonly AddressNode[]): void {
	const visit = (node: AddressNode, regionAncestor: AddressNode | null): void => {
		const regionHere = node.tag === "region" && placeIDValue(node) ? node : regionAncestor

		if (regionHere && node !== regionHere && node.metadata?.["parent_fallback"] === true) {
			const regionID = placeIDValue(regionHere)

			const ancestors = node.metadata?.["ancestors"] as
				| ReadonlyArray<{ id: number | string; placetype: string; name?: string }>
				| undefined

			const regions = (ancestors ?? []).filter((a) => REGION_LINEAGE_PLACETYPES.has(a.placetype))

			if (regionID && regions.length && !ancestorMatchesRegion(node, regionHere, regionID, ancestors ?? [])) {
				delete node.lat
				delete node.lon
				delete node.placeID
				delete node.alternatives

				const kept: Record<string, unknown> = {}

				for (const [key, value] of Object.entries(node.metadata ?? {})) {
					if (!key.startsWith("resolver_") && key !== "ancestors" && key !== "resolution_quality") {
						kept[key] = value
					}
				}

				node.metadata = { ...kept, parent_fallback_refused: true }
			}
		}

		for (const child of node.children) {
			visit(child, regionHere)
		}
	}

	for (const root of roots) {
		visit(root, null)
	}
}

const SUBLOCALITY_PLACETYPES: ReadonlySet<string> = new Set(["neighbourhood", "macrohood", "microhood"])

/**
 * Scope options passed from the resolver walk into {@link applyAdminCoherence}.
 */
export interface AdminCoherenceOptions {
	/**
	 * Hard country scope chosen by the caller or by an explicit `country` span in the tree.
	 *
	 * Subregion reconciliation never leaves this country when present.
	 */
	callerCountry?: string | null
	/**
	 * Locale-inferred country scope that constrained the walk's initial subregion lookup.
	 *
	 * When present without a caller scope, an unsuccessful subregion lookup can probe
	 * unscoped county candidates and verify geographic containment of the child span.
	 */
	inferredCountry?: string | null
	/**
	 * Candidate window for unscoped subregion county probes during reconciliation.
	 */
	subregionLimit?: number
}

/**
 * Re-picks a region or subregion and its child locality when the parent left
 * the child unresolved or uncontained.
 *
 * Recovers pairs such as "Portland, ME" (region picked in isolation), "La Croix-Rousse, Lyon"
 * (French `Lyon` behind five US counties), and "Georgetown, Penang" (WOF stores `Penang` as a region).
 *
 * Containment comes from the gazetteer's ancestor hierarchy, never from script or locale-head priors.
 * Explicit country and region ancestors in the address remain binding.
 */
export async function applyAdminCoherence(
	roots: readonly AddressNode[],
	backend: ResolverBackend,
	options: AdminCoherenceOptions = {}
): Promise<void> {
	const callerCountry = options.callerCountry ?? null
	const inferredCountry = options.inferredCountry ?? null
	const subregionLimit = options.subregionLimit ?? SUBREGION_CANDIDATES_PER_LOOKUP

	const visit = async (
		node: AddressNode,
		regionAncestor: AddressNode | null,
		subregionAncestor: AddressNode | null,
		countryAncestor: string | null
	): Promise<void> => {
		const nodeCountry =
			node.tag === "country" && node.value.trim()
				? ((node.metadata?.["resolver_country"] as string | undefined) ??
					(node.metadata?.["trailing_country_retagged"] as string | undefined) ??
					resolveCountryISO2(node.value) ??
					null)
				: null

		const countryHere = nodeCountry ?? countryAncestor
		const regionHere = node.tag === "region" && isResolvedWithCoord(node) ? node : regionAncestor
		const subregionHere = node.tag === "subregion" && node.value.trim() ? node : subregionAncestor

		if ((node.tag === "locality" || node.tag === "dependent_locality") && node.value.trim()) {
			if (subregionHere && shouldReconcileSubregionChild(subregionHere, node)) {
				await reconcileSubregionPair(subregionHere, node, backend, {
					hasRegionAncestor: regionHere != null,
					countryScope: countryHere ?? callerCountry,
					inferredCountry,
					subregionLimit,
				})
			}

			if (regionHere && !isResolvedWithCoord(node)) {
				await reconcileAdminPair(regionHere, node, backend)
			}
		}

		for (const child of node.children) {
			await visit(child, regionHere, subregionHere, countryHere)
		}
	}

	for (const root of roots) {
		await visit(root, null, null, null)
	}
}

function shouldReconcileSubregionChild(subregionNode: AddressNode, localityNode: AddressNode): boolean {
	if (!isResolvedWithCoord(subregionNode)) return true

	if (!isResolvedWithCoord(localityNode)) return true

	return (
		localityNode.metadata?.["parent_fallback"] === true &&
		localityNode.metadata?.["admin_containment"] === "no_contained_candidate"
	)
}

/**
 * Whether `candidate` lies inside `parentID`, reading the backend's containment stamp first
 * and falling back to parent/ancestor lineage for backends that don't stamp containment.
 */
function isContainedInParent(candidate: ResolvedPlace, parentID: number, backend: ResolverBackend): boolean {
	if (Number(candidate.id) === parentID) return false

	if (candidate.containedByQualifier === true) return true

	if (candidate.containedByQualifier === false) return false

	if (candidate.parent_id != null && Number(candidate.parent_id) === parentID) return true

	if (backend.ancestors) {
		return backend.ancestors(candidate.id).some((ancestor) => Number(ancestor.id) === parentID)
	}

	return false
}

/**
 * Whether `localityNode` already sits inside an ancestor whose name matches `subregionValue`.
 */
function localityAlreadyInsideNamedAncestor(
	localityNode: AddressNode,
	subregionValue: string,
	backend: ResolverBackend
): boolean {
	const target = foldName(subregionValue)

	if (!target) return false

	const stamped = localityNode.metadata?.["ancestors"] as ReadonlyArray<{ name?: string }> | undefined

	const sprID = sprIDFromPlaceID(localityNode.placeID)
	const ancestors = stamped ?? (sprID != null && backend.ancestors ? backend.ancestors(sprID) : [])

	return ancestors.some((ancestor) => typeof ancestor.name === "string" && foldName(ancestor.name) === target)
}

async function findContainedChild(
	localityValue: string,
	parent: ResolvedPlace,
	backend: ResolverBackend
): Promise<{ hit: ResolvedPlace; others: ResolvedPlace[] } | null> {
	if (typeof parent.id !== "number") return null

	const scoped = await backend.findPlace({
		text: localityValue,
		placetype: "locality",
		parentQualifierID: parent.id,
		...(parent.country ? { country: parent.country } : {}),
		limit: 3,
		exactOnly: true,
	})

	const hit = scoped.find(
		(candidate) =>
			candidate.exactMatch &&
			!(candidate.lat === 0 && candidate.lon === 0) &&
			isContainedInParent(candidate, parent.id as number, backend)
	)

	if (!hit) return null

	return { hit, others: scoped.filter((candidate) => candidate !== hit) }
}

function applySubregionPairPick(
	subregionNode: AddressNode,
	localityNode: AddressNode,
	parent: ResolvedPlace,
	parentAlternatives: ResolvedPlace[],
	child: ResolvedPlace,
	childAlternatives: ResolvedPlace[]
): void {
	decorateNode(subregionNode, parent, parentAlternatives)
	subregionNode.metadata = { ...subregionNode.metadata, admin_coherence_repicked: true }

	decorateNode(localityNode, child, childAlternatives)

	localityNode.metadata = {
		...localityNode.metadata,
		admin_coherence_repicked: true,
		admin_containment: "contained",
		...(SUBLOCALITY_PLACETYPES.has(child.placetype) ? { contained_by_parent: true } : {}),
	}
}

interface SubregionReconcileContext {
	hasRegionAncestor: boolean
	countryScope: string | null
	inferredCountry: string | null
	subregionLimit: number
}

async function reconcileSubregionPair(
	subregionNode: AddressNode,
	localityNode: AddressNode,
	backend: ResolverBackend,
	context: SubregionReconcileContext
): Promise<void> {
	if (
		!isResolvedWithCoord(subregionNode) &&
		isResolvedWithCoord(localityNode) &&
		localityAlreadyInsideNamedAncestor(localityNode, subregionNode.value, backend)
	) {
		return
	}

	const scopeUpper = context.countryScope?.toUpperCase() ?? null

	const admitsCountry = (place: ResolvedPlace): boolean =>
		scopeUpper == null || place.country?.toUpperCase() === scopeUpper

	const prevSub = isResolvedWithCoord(subregionNode) ? placeOfNode(subregionNode) : null
	const seenIDs = new Set<number>()

	if (prevSub && typeof prevSub.id === "number") {
		seenIDs.add(prevSub.id)
	}

	const subCands = ((subregionNode.alternatives as ResolvedPlace[] | null) ?? []).filter(
		(candidate) => candidate.exactMatch && admitsCountry(candidate)
	)

	for (const sub of subCands) {
		if (typeof sub.id === "number") {
			seenIDs.add(sub.id)
		}

		const matched = await findContainedChild(localityNode.value, sub, backend)

		if (matched) {
			const alts = [...(prevSub ? [prevSub] : []), ...subCands.filter((candidate) => candidate !== sub)]

			applySubregionPairPick(subregionNode, localityNode, sub, alts, matched.hit, matched.others)

			return
		}
	}

	// When a locale-inferred country scope restricted the initial county walk and left the child
	// unresolved or uncontained, probe unscoped county candidates before falling back to region.
	if (!context.countryScope && !context.hasRegionAncestor && context.inferredCountry) {
		const unscopedCounties = (
			await backend.findPlace({
				text: subregionNode.value,
				placetype: "county",
				limit: context.subregionLimit,
				exactOnly: true,
			})
		).filter((candidate) => candidate.exactMatch && (typeof candidate.id !== "number" || !seenIDs.has(candidate.id)))

		for (const sub of unscopedCounties) {
			const matched = await findContainedChild(localityNode.value, sub, backend)

			if (matched) {
				const alts = [...(prevSub ? [prevSub] : []), ...unscopedCounties.filter((candidate) => candidate !== sub)]

				applySubregionPairPick(subregionNode, localityNode, sub, alts, matched.hit, matched.others)

				return
			}
		}
	}

	if (context.hasRegionAncestor) return

	const regionCands = (
		await backend.findPlace({
			text: subregionNode.value,
			placetype: "region",
			...(context.countryScope ? { country: context.countryScope } : {}),
			limit: 5,
			exactOnly: true,
		})
	).filter((candidate) => candidate.exactMatch && admitsCountry(candidate))

	for (const region of regionCands) {
		const matched = await findContainedChild(localityNode.value, region, backend)

		if (matched) {
			applySubregionPairPick(
				subregionNode,
				localityNode,
				region,
				regionCands.filter((candidate) => candidate !== region),
				matched.hit,
				matched.others
			)

			return
		}
	}

	if (context.countryScope) return

	const countryCands = (
		await backend.findPlace({
			text: subregionNode.value,
			placetype: "country",
			limit: 3,
			exactOnly: true,
		})
	).filter((candidate) => candidate.exactMatch)

	for (const country of countryCands) {
		const matched = await findContainedChild(localityNode.value, country, backend)

		if (matched) {
			applySubregionPairPick(
				subregionNode,
				localityNode,
				country,
				countryCands.filter((candidate) => candidate !== country),
				matched.hit,
				matched.others
			)

			return
		}
	}
}

async function reconcileAdminPair(
	regionNode: AddressNode,
	localityNode: AddressNode,
	backend: ResolverBackend
): Promise<void> {
	const regionCands = ((regionNode.alternatives as ResolvedPlace[] | null) ?? []).filter((r) => r.exactMatch)

	for (const region of regionCands) {
		const scoped = await backend.findPlace({
			text: localityNode.value,
			placetype: "locality",
			parentID: region.id,
			limit: 3,
			exactOnly: true,
		})

		const lc = scoped.find((l) => l.exactMatch && !(l.lat === 0 && l.lon === 0))

		if (lc) {
			decorateNode(
				regionNode,
				region,
				regionCands.filter((r) => r !== region)
			)

			regionNode.metadata = { ...regionNode.metadata, admin_coherence_repicked: true }

			decorateNode(
				localityNode,
				lc,
				scoped.filter((l) => l !== lc)
			)

			localityNode.metadata = { ...localityNode.metadata, admin_coherence_repicked: true }

			return
		}
	}

	const countryCands = (
		await backend.findPlace({ text: regionNode.value, placetype: "country", limit: 3, exactOnly: true })
	).filter((c) => c.exactMatch)

	for (const country of countryCands) {
		const scoped = await backend.findPlace({
			text: localityNode.value,
			placetype: "locality",
			parentID: country.id,
			limit: 3,
			exactOnly: true,
		})

		const lc = scoped.find((l) => l.exactMatch && !(l.lat === 0 && l.lon === 0))

		if (lc) {
			decorateNode(regionNode, country, regionCands)
			regionNode.metadata = { ...regionNode.metadata, admin_coherence_repicked: true }

			decorateNode(
				localityNode,
				lc,
				scoped.filter((l) => l !== lc)
			)

			localityNode.metadata = { ...localityNode.metadata, admin_coherence_repicked: true }

			return
		}
	}

	const mc = matchCountry(regionNode.value)

	if (mc) {
		const scoped = await backend.findPlace({
			text: localityNode.value,
			placetype: "locality",
			country: mc.iso2,
			limit: 3,
			exactOnly: true,
		})

		const lc = scoped.find((l) => l.exactMatch && !(l.lat === 0 && l.lon === 0))

		if (lc) {
			decorateNode(
				localityNode,
				lc,
				scoped.filter((l) => l !== lc)
			)

			localityNode.metadata = { ...localityNode.metadata, admin_coherence_repicked: true }

			revertResolverDecoration(regionNode)
		}
	}
}

function revertResolverDecoration(node: AddressNode): void {
	const meta = { ...node.metadata }
	const priorSource = meta["classifier_source"]
	const priorSourceID = meta["classifier_source_id"]
	node.source = typeof priorSource === "string" ? priorSource : null
	node.sourceID = typeof priorSourceID === "string" ? priorSourceID : null

	for (const key of ["classifier_source", "classifier_source_id", ...PICK_METADATA_KEYS]) {
		// oxlint-disable-next-line typescript/no-dynamic-delete -- removing one key from a plain record. the object isn't on a hot path
		delete meta[key]
	}

	node.metadata = meta
	node.lat = undefined
	node.lon = undefined
	node.placeID = undefined
	node.alternatives = undefined
}

/**
 * Re-picks a locality to the place with the same name inside the country specified in
 * the address, when that country is the locality's nearest admin context.
 *
 * It leaves the locality unchanged when it already resolved inside that country or
 * when that country has no locality with the same name.
 */
export async function applyExplicitCountryCoherence(
	roots: readonly AddressNode[],
	backend: ResolverBackend
): Promise<void> {
	const postcode = firstPostcodeValue(roots)
	const countryRoots = roots.filter((r) => r.tag === "country" && r.value.trim())
	const rootCountry = countryRoots.length === 1 ? countryRoots[0]! : null

	const visit = async (node: AddressNode, countryToken: AddressNode | null, regionAbove: boolean): Promise<void> => {
		const countryHere = node.tag === "country" && node.value.trim() ? node : countryToken

		const regionHere = regionAbove || ((node.tag === "region" || node.tag === "subregion") && isResolvedWithCoord(node))

		if (countryHere && !regionHere && (node.tag === "locality" || node.tag === "dependent_locality")) {
			await reconcileExplicitCountry(countryHere, node, backend, postcode)
		}

		for (const child of node.children) {
			await visit(child, countryHere, regionHere)
		}
	}

	for (const root of roots) {
		await visit(root, rootCountry, false)
	}
}

async function reconcileExplicitCountry(
	countryNode: AddressNode,
	localityNode: AddressNode,
	backend: ResolverBackend,
	postcode: string | null
): Promise<void> {
	// A span tagged `country` may hold a constituent country such as `England`.
	// That's a subdivision of GB rather than a sovereign state, and it still fixes the country.
	const matchedISO2 =
		(countryNode.metadata?.["trailing_country_retagged"] as string | undefined) ??
		resolveCountryISO2(countryNode.value) ??
		matchSubdivision(countryNode.value)?.country

	if (!matchedISO2) return

	const iso2 = overseasTerritoryForCountry(matchedISO2, postcode) ?? matchedISO2

	// A pick already inside the written country agrees with it, so the pass keeps it.
	// The re-query asks for the locality placetype only.
	// Re-picking would replace a dependent locality's contained neighborhood with
	// a same-name locality elsewhere in the country.
	if (isResolvedWithCoord(localityNode) && localityNode.metadata?.["resolver_country"] === iso2) return

	const scoped = await backend.findPlace({
		text: localityNode.value,
		placetype: "locality",
		country: iso2,
		limit: 3,
		exactOnly: true,
	})

	const lc = scoped.find((l) => l.exactMatch && !(l.lat === 0 && l.lon === 0))

	if (!lc) return

	if (localityNode.placeID === (typeof lc.id === "number" ? formatPlaceID(lc.id) : `wof:${lc.id}`)) return

	decorateNode(
		localityNode,
		lc,
		scoped.filter((l) => l !== lc)
	)

	localityNode.metadata = { ...localityNode.metadata, explicit_country_repicked: true }
}

/**
 * Re-picks the region and locality into a foreign country when the region token is that
 * country's subdivision and the default-country filter left it unresolved.
 *
 * Both the foreign region and a locality with the same name under that country must resolve,
 * so domestic queries whose region resolves are never changed.
 */
export async function applyRegionCountryCoherence(
	roots: readonly AddressNode[],
	backend: ResolverBackend,
	defaultCountry: string | null
): Promise<void> {
	if (!defaultCountry) return

	const visit = async (node: AddressNode, regionAncestor: AddressNode | null): Promise<void> => {
		const regionHere = node.tag === "region" || node.tag === "subregion" ? node : regionAncestor

		if (
			regionHere &&
			!isResolvedWithCoord(regionHere) &&
			(node.tag === "locality" || node.tag === "dependent_locality") &&
			node.value.trim()
		) {
			await reconcileRegionCountry(regionHere, node, backend, defaultCountry)
		}

		for (const child of node.children) {
			await visit(child, regionHere)
		}
	}

	for (const root of roots) {
		await visit(root, null)
	}
}

async function reconcileRegionCountry(
	regionNode: AddressNode,
	localityNode: AddressNode,
	backend: ResolverBackend,
	defaultCountry: string
): Promise<void> {
	const sub = matchSubdivision(regionNode.value)

	if (!sub) return

	if (sub.country.toUpperCase() === defaultCountry.toUpperCase()) return

	const localityCountry = (localityNode.metadata?.["resolver_country"] as string | null)?.toUpperCase()

	if (localityCountry === sub.country.toUpperCase()) return

	const regionScoped = await backend.findPlace({
		text: sub.name,
		placetype: "region",
		country: sub.country,
		limit: 3,
		exactOnly: true,
	})

	const rc = regionScoped.find((r) => r.exactMatch && !(r.lat === 0 && r.lon === 0))

	if (!rc) return

	const scoped = await backend.findPlace({
		text: localityNode.value,
		placetype: "locality",
		country: sub.country,
		limit: 3,
		exactOnly: true,
	})

	const lc = scoped.find((l) => l.exactMatch && !(l.lat === 0 && l.lon === 0))

	if (!lc) return

	decorateNode(
		regionNode,
		rc,
		regionScoped.filter((r) => r !== rc)
	)

	regionNode.metadata = { ...regionNode.metadata, region_country_repicked: true }

	decorateNode(
		localityNode,
		lc,
		scoped.filter((l) => l !== lc)
	)

	localityNode.metadata = { ...localityNode.metadata, region_country_repicked: true }
}
