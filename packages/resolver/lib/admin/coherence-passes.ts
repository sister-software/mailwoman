// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { matchCountry, matchSubdivision } from "@mailwoman/codex/country"
import { overseasTerritoryForCountry } from "@mailwoman/codex/fr/code-postal"
import { PLACETYPE_FILTER_GROUPS } from "@mailwoman/codex/labels/placetype-map"
import type { AddressNode } from "@mailwoman/core/decoder"
import { formatPlaceID, type ResolvedPlace, type ResolverBackend } from "@mailwoman/core/resolver"
import { isLatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"

import { decorateNode, isResolvedWithCoord, PICK_METADATA_KEYS } from "#decorate-node"
import { foldName } from "#fold-name"
import { firstPostcodeValue } from "#resolve/passes"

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

/**
 * Re-picks a resolved region and its unresolved child locality as a pair,
 * choosing the region candidate that contains a locality with the same name.
 *
 * This recovers cases such as "Portland, ME" where the region was picked in isolation
 * before the locality was known.
 * It leaves trees with a resolved locality untouched.
 */
export async function applyAdminCoherence(roots: readonly AddressNode[], backend: ResolverBackend): Promise<void> {
	const visit = async (node: AddressNode, regionAncestor: AddressNode | null): Promise<void> => {
		const regionHere = node.tag === "region" && isResolvedWithCoord(node) ? node : regionAncestor

		if (
			regionHere &&
			(node.tag === "locality" || node.tag === "dependent_locality") &&
			!isResolvedWithCoord(node) &&
			node.value.trim()
		) {
			await reconcileAdminPair(regionHere, node, backend)
		}

		for (const child of node.children) {
			await visit(child, regionHere)
		}
	}

	for (const root of roots) {
		await visit(root, null)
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

	const countryCands = (await backend.findPlace({ text: regionNode.value, placetype: "country", limit: 3 })).filter(
		(c) => c.exactMatch
	)

	for (const country of countryCands) {
		const scoped = await backend.findPlace({
			text: localityNode.value,
			placetype: "locality",
			parentID: country.id,
			limit: 3,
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
		await visit(root, null, false)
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
	const matchedISO2 = matchCountry(countryNode.value)?.iso2 ?? matchSubdivision(countryNode.value)?.country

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
	})

	const rc = regionScoped.find((r) => r.exactMatch && !(r.lat === 0 && r.lon === 0))

	if (!rc) return

	const scoped = await backend.findPlace({
		text: localityNode.value,
		placetype: "locality",
		country: sub.country,
		limit: 3,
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
