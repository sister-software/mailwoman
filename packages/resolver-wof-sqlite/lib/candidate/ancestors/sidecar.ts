// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Pass 3b of the candidate build — the containment sidecar (closure rows + interval labels).
 */

import { isOverturePartID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"

import { placetypeDepth } from "#ancestry"
import { discoverSecondaryCountyAncestors, type SecondaryCountyOverlap } from "#candidate/ancestors/county-overlaps"
import { applyConflatedParentRepairs } from "#candidate/ancestors/repairs"
import {
	CANDIDATE_ANCESTOR_COLUMNS,
	CANDIDATE_ANCESTOR_TABLE,
	CANDIDATE_INTERVAL_TABLE,
	createCandidateAncestorTable,
	createCandidateIntervalTable,
	MAX_ANCESTOR_DEPTH,
} from "#candidate/ancestors/schema"
import type { PlaceAttrs } from "#candidate/place-attrs"
import type { CandidateDatabase } from "#candidate/schema"
import type { WOFDatabase } from "#schema"
import { hasColumn } from "#sqlite-utils"

interface CountryLookup {
	overture: Map<number, number | null>
	rest: Map<number, number | null>
}

/**
 * Indexes each country code that has a unique current `country` row per part.
 *
 * A code shared by multiple `country` rows in a part (such as `XX`) maps to null.
 */
function indexUniqueCountries(attrs: ReadonlyMap<number, PlaceAttrs>, countryPtID: number): CountryLookup {
	const overture = new Map<number, number | null>()
	const rest = new Map<number, number | null>()

	for (const [sid, place] of attrs) {
		if (place.ptid !== countryPtID) continue

		const target = isOverturePartID(sid) ? overture : rest
		target.set(place.cid, target.has(place.cid) ? null : sid)
	}

	return { overture, rest }
}

interface AncestorEdge {
	aid: number
	apt: string
	recorded: boolean
	overlapShare: number
}

/**
 * Enforces {@link MAX_ANCESTOR_DEPTH} without allowing secondary polygon-overlap
 * edges to evict primary hierarchy edges.
 *
 * A metropolis such as Seoul, Busan, London, or Istanbul can overlap more than 15 secondary counties.
 * This pass keeps the first (primary) edge for every distinct placetype first.
 *
 * It then fills remaining slots in canonical sorted order, preferring recorded
 * edges ahead of unrecorded polygon overlaps.
 */
function capAncestorEdges(sortedEdges: AncestorEdge[], maxDepth: number): AncestorEdge[] {
	if (sortedEdges.length <= maxDepth) return sortedEdges

	const keep = new Set<number>()
	const seenPlacetypes = new Set<string>()

	for (const [index, edge] of sortedEdges.entries()) {
		if (seenPlacetypes.has(edge.apt)) continue
		seenPlacetypes.add(edge.apt)
		keep.add(index)

		if (keep.size >= maxDepth) break
	}

	if (keep.size < maxDepth) {
		for (const [index, edge] of sortedEdges.entries()) {
			if (keep.has(index) || !edge.recorded) continue
			keep.add(index)

			if (keep.size >= maxDepth) break
		}
	}

	if (keep.size < maxDepth) {
		for (const [index] of sortedEdges.entries()) {
			if (keep.has(index)) continue
			keep.add(index)

			if (keep.size >= maxDepth) break
		}
	}

	return sortedEdges.filter((_, index) => keep.has(index))
}

/**
 * Build the ancestors sidecar (closure rows and interval labels) from `ancestors`.
 *
 * Excludes self rows and placetypes outside the containment ladder.
 * An edge to a parent with no current `spr` row is dropped and counted.
 *
 * WOF files territories such as Puerto Rico under `dependency` with no `spr` row.
 * A place with a `dependency` edge links to its part's unique `country` row.
 *
 * When `boundariesPath` is given, localities whose polygons straddle additional same-region
 * counties receive those counties as secondary closure rows after the primary county.
 */
export async function buildAncestorsSidecar(ctx: {
	src: DatabaseClient<WOFDatabase>
	out: DatabaseClient<CandidateDatabase>
	attrs: Map<number, PlaceAttrs>
	ptID: (pt: string | null) => number
	placetypeByID?: ReadonlyMap<number, string>
	boundariesPath?: PathBuilderLike
	minSecondaryCountyShare?: number
	progress: (phase: string, message: string) => void
}): Promise<{
	ancestorRows: number
	ancestorPlaces: number
	intervalPlaces: number
	secondaryCountyPlaces: number | null
	secondaryCountyRows: number | null
}> {
	const { src, out, attrs, ptID, progress } = ctx

	progress("ancestors", "building containment sidecar (closure rows + interval labels)")
	await createCandidateAncestorTable(ctx.out)
	await createCandidateIntervalTable(ctx.out)

	const countryPtID = ptID("country")
	const countryDepth = placetypeDepth("country")
	const countriesByPart = indexUniqueCountries(attrs, countryPtID)

	const isSubCountryPlace = (place: PlaceAttrs): boolean => {
		if (place.ptid === countryPtID) return false

		const pt = ctx.placetypeByID?.get(place.ptid)

		if (!pt) return true

		return placetypeDepth(pt) > countryDepth
	}

	const primaryParentOf = new Map<number, number>()

	if (hasColumn(src, "spr", "parent_id")) {
		for (const r of src.prepare("SELECT id, parent_id FROM spr WHERE parent_id > 0").iterate()) {
			const id = Number(r.id)

			if (attrs.has(id)) {
				primaryParentOf.set(id, Number(r.parent_id))
			}
		}
	}

	let secondaryByLocality: Map<number, SecondaryCountyOverlap[]> | null = null
	let secondaryCountyPlaces: number | null = null
	let secondaryCountyRows: number | null = null

	if (ctx.boundariesPath) {
		const countyPtID = ptID("county")
		const localityPtID = ptID("locality")
		const existingCountiesByLocality = new Map<number, Set<number>>()

		for (const r of src
			.prepare("SELECT id, ancestor_id FROM ancestors WHERE ancestor_placetype = 'county' AND ancestor_id != id")
			.iterate()) {
			const id = Number(r.id)

			if (attrs.get(id)?.ptid !== localityPtID) continue

			let set = existingCountiesByLocality.get(id)

			if (!set) {
				set = new Set()
				existingCountiesByLocality.set(id, set)
			}

			set.add(Number(r.ancestor_id))
		}

		const discovered = discoverSecondaryCountyAncestors({
			boundariesPath: ctx.boundariesPath,
			attrs,
			existingCountiesByLocality,
			countyPtID,
			localityPtID,
			...(typeof ctx.minSecondaryCountyShare === "number" ? { minShare: ctx.minSecondaryCountyShare } : {}),
		})

		secondaryByLocality = discovered.byLocality
		secondaryCountyPlaces = discovered.secondaryCountyPlaces
		secondaryCountyRows = discovered.secondaryCountyRows
	}

	const resolveDependencyCountry = (id: number): number | null => {
		const child = attrs.get(id)

		if (!child || !isSubCountryPlace(child)) return null

		const countryID = isOverturePartID(id)
			? countriesByPart.overture.has(child.cid)
				? countriesByPart.overture.get(child.cid)
				: countriesByPart.rest.get(child.cid)
			: countriesByPart.rest.get(child.cid)

		return typeof countryID === "number" && countryID !== id ? countryID : null
	}

	// Same-part fallback for sub-country places whose `ancestors` rows omit `country`.
	// Strict part isolation preserves the Collective Database boundary.
	// An Overture row links only to an Overture country row and a non-Overture
	// row links only to a non-Overture one.
	const resolveSamePartCountry = (id: number): number | null => {
		const child = attrs.get(id)

		if (!child || !isSubCountryPlace(child)) return null

		const countryID = isOverturePartID(id)
			? countriesByPart.overture.get(child.cid)
			: countriesByPart.rest.get(child.cid)

		return typeof countryID === "number" && countryID !== id ? countryID : null
	}

	const insAncestor = out.prepare(
		`INSERT INTO ${CANDIDATE_ANCESTOR_TABLE} VALUES (${CANDIDATE_ANCESTOR_COLUMNS.map(() => "?").join(", ")})`
	)

	// One parent per place (finest tier, primary parent first, then lowest ancestor id)
	// canonicalizes the interval tree.
	// All parents stay in the closure rows.
	const canonicalParentOf = new Map<number, number>()
	const childrenOf = new Map<number, number[]>()
	const forest = new Set<number>()

	let ancestorRows = 0
	let ancestorPlaces = 0
	let dependencyFallbacks = 0
	let countryFallbacks = 0
	let repairedParents = 0
	let droppedParents = 0

	// The stream is grouped by child id, so each flush owns one place.
	let childID = -1
	let edges: AncestorEdge[] = []
	let hasDependency = false
	const flushedIDs = new Set<number>()

	const flush = (): void => {
		if (childID < 0) return

		const child = attrs.get(childID)

		if (!child) return

		flushedIDs.add(childID)

		if (edges.length) {
			const repairResult = applyConflatedParentRepairs(child, edges, attrs)

			if (repairResult.repaired) {
				edges = repairResult.edges

				repairedParents++
			}
		}

		if (!edges.some((edge) => edge.apt === "country")) {
			if (hasDependency) {
				const countryID = resolveDependencyCountry(childID)

				if (typeof countryID === "number") {
					edges.push({ aid: countryID, apt: "country", recorded: true, overlapShare: 0 })

					dependencyFallbacks++
				}
			} else {
				const countryID = resolveSamePartCountry(childID)

				if (typeof countryID === "number") {
					edges.push({ aid: countryID, apt: "country", recorded: true, overlapShare: 0 })

					countryFallbacks++
				}
			}
		}

		const seenIDs = new Set<number>()

		edges = edges.filter((edge) => {
			if (seenIDs.has(edge.aid)) return false
			seenIDs.add(edge.aid)

			return true
		})

		const secondary = secondaryByLocality?.get(childID)

		if (secondary) {
			for (const overlap of secondary) {
				if (!seenIDs.has(overlap.countyID) && attrs.has(overlap.countyID)) {
					edges.push({
						aid: overlap.countyID,
						apt: "county",
						recorded: false,
						overlapShare: overlap.exclusiveShare,
					})

					seenIDs.add(overlap.countyID)
				}
			}
		}

		if (!edges.length) return

		const primaryParent = primaryParentOf.get(childID)

		// Sort nearest-first by placetype depth, then recorded edges before polygon-discovered
		// counties, WOF `parent_id` first, descending overlap share, and ascending ancestor id.
		edges.sort(
			(a, b) =>
				placetypeDepth(b.apt) - placetypeDepth(a.apt) ||
				Number(b.recorded) - Number(a.recorded) ||
				Number(b.aid === primaryParent) - Number(a.aid === primaryParent) ||
				b.overlapShare - a.overlapShare ||
				a.aid - b.aid
		)

		edges = capAncestorEdges(edges, MAX_ANCESTOR_DEPTH)

		ancestorPlaces++

		const seenPlacetypes = new Set<string>()

		for (const [i, edge] of edges.entries()) {
			const parent = attrs.get(edge.aid)!
			const isPrimary = seenPlacetypes.has(edge.apt) ? 0 : 1
			seenPlacetypes.add(edge.apt)

			insAncestor.run(childID, i + 1, edge.aid, ptID(edge.apt), parent.name, parent.pkey, isPrimary)

			ancestorRows++
		}

		// The gazetteer is a Collective Database whose Overture Divisions part is ODbL.
		// The interval tree links a place only to a parent of its own part, so an Overture division
		// under a WOF record leaves that record's labels as they are without the Overture divisions.
		// The closure rows above keep every edge, and containment across the parts
		// reads them instead of the labels.
		const childOverture = isOverturePartID(childID)
		const canonical = edges.find((edge) => isOverturePartID(edge.aid) === childOverture)?.aid

		if (typeof canonical !== "number") return

		canonicalParentOf.set(childID, canonical)

		const siblings = childrenOf.get(canonical)

		if (siblings) {
			siblings.push(childID)
		} else {
			childrenOf.set(canonical, [childID])
		}

		forest.add(childID)
		forest.add(canonical)
	}

	out.exec("BEGIN")

	for (const r of src
		.prepare("SELECT id, ancestor_id, ancestor_placetype FROM ancestors WHERE ancestor_id != id ORDER BY id")
		.iterate()) {
		const id = Number(r.id)

		if (id !== childID) {
			flush()
			childID = id
			edges = []
			hasDependency = false
		}

		if (!attrs.has(id)) continue

		const apt = String(r.ancestor_placetype ?? "")

		if (apt === "dependency") {
			hasDependency = true

			continue
		}

		if (placetypeDepth(apt) === 0) continue

		const aid = Number(r.ancestor_id)

		if (!attrs.has(aid)) {
			droppedParents++

			continue
		}

		edges.push({ aid, apt, recorded: true, overlapShare: 0 })
	}

	flush()

	// Emit country fallback and polygon-discovered county edges for places absent from `ancestors`.
	// This covers localities storing only a self row and supplemented postal island regions.
	for (const id of attrs.keys()) {
		if (flushedIDs.has(id)) continue
		childID = id
		edges = []
		hasDependency = false
		flush()
	}

	out.exec("COMMIT")

	flushedIDs.clear()
	primaryParentOf.clear()
	secondaryByLocality?.clear()

	// Interval labels are a pre/post-order DFS over the canonical-parent forest, with root
	// and child order id-ascending so labels stay stable across rebuilds.
	const preOf = new Map<number, number>()
	const postOf = new Map<number, number>()

	for (const kids of childrenOf.values()) {
		// oxlint-disable-next-line unicorn/no-array-sort -- sorts an array this pass built
		kids.sort((a, b) => a - b)
	}

	const roots = [...forest].filter((id) => !canonicalParentOf.has(id))

	// The Overture part's trees are numbered after every other tree, so the other parts' labels
	// are the labels a build without the Overture divisions gives them.
	// oxlint-disable-next-line unicorn/no-array-sort -- sorts an array this pass built
	roots.sort((a, b) => Number(isOverturePartID(a)) - Number(isOverturePartID(b)) || a - b)

	let counter = 0

	for (const root of roots) {
		preOf.set(root, counter++)
		const stack: Array<{ id: number; next: number }> = [{ id: root, next: 0 }]

		while (stack.length) {
			const top = stack.at(-1)!
			const kids = childrenOf.get(top.id)

			if (kids && top.next < kids.length) {
				const kid = kids[top.next++]!

				// Each child holds exactly one canonical parent, so a labeled node means upstream grouping broke.
				// Skip rather than corrupt the numbering.
				if (preOf.has(kid)) continue

				preOf.set(kid, counter++)
				stack.push({ id: kid, next: 0 })
			} else {
				postOf.set(top.id, counter++)
				stack.pop()
			}
		}
	}

	// A canonical-parent cycle leaves its members unreachable from any root,
	// so they receive no label and containment against them reads unverifiable.
	const cycleSkipped = forest.size - preOf.size

	const insInterval = out.prepare(`INSERT INTO ${CANDIDATE_INTERVAL_TABLE} VALUES (?, ?, ?)`)
	const labeled = [...preOf.keys()]

	// oxlint-disable-next-line unicorn/no-array-sort -- sorts an array this pass built
	labeled.sort((a, b) => a - b)

	out.exec("BEGIN")

	for (const id of labeled) {
		insInterval.run(id, preOf.get(id)!, postOf.get(id)!)
	}

	out.exec("COMMIT")

	progress(
		"ancestors",
		`${ancestorRows.toLocaleString()} closure rows across ${ancestorPlaces.toLocaleString()} places; ` +
			`${preOf.size.toLocaleString()} interval labels` +
			(secondaryCountyRows != null
				? `; ${secondaryCountyRows.toLocaleString()} secondary county rows across ${secondaryCountyPlaces!.toLocaleString()} multi-county localities`
				: "") +
			(dependencyFallbacks
				? `; ${dependencyFallbacks.toLocaleString()} dependency ancestors resolved to territory country rows`
				: "") +
			(countryFallbacks ? `; ${countryFallbacks.toLocaleString()} places received same-part country fallback` : "") +
			(repairedParents
				? `; ${repairedParents.toLocaleString()} places repaired from conflated intermediate parents`
				: "") +
			(droppedParents ? `; ${droppedParents.toLocaleString()} edges dropped (parent has no current spr row)` : "") +
			(cycleSkipped ? `; ${cycleSkipped.toLocaleString()} places skipped (canonical-parent cycle)` : "")
	)

	return {
		ancestorRows,
		ancestorPlaces,
		intervalPlaces: preOf.size,
		secondaryCountyPlaces,
		secondaryCountyRows,
	}
}
