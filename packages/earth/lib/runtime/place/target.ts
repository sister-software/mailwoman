// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tiered resolution for a structured {@link PlaceTarget} passed from a clicked map label,
 *   ambient viewport card, or permalink (`?place=wof:...` / `?place=wd:...`).
 *
 *   Resolution avoids bare-name homonym collisions (such as "Faroe Islands" resolving
 *   to "Islands" in Ireland) by trying exact IDs and Wikidata concordances first,
 *   then coordinate-constrained gazetteer candidates, and finally the clicked feature itself.
 */

import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import type { LandmarkLookup } from "@mailwoman/core/resolver"
import { isOverturePartID, isSyntheticPostcodeID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import type { PlaceTarget } from "@mailwoman/react/map"
import type { PlaceHierarchyStep } from "@mailwoman/react/pipeline/ResolvedPlace"
import { type LandmarkSource, RemoteLandmarkLookup } from "@mailwoman/resolver-wof-wasm/remote/landmark"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import {
	ancestorsOf,
	type Gazetteer,
	nameKeyOf,
	placesNamed,
	sprIDsMatchingWikidata,
	wikidataIDFor,
} from "#explorers/Gazette/gazetteer"
import type { PlaceRow } from "#explorers/Gazette/helpers"
import { loadUnderseaIndex, underseaPlaceView } from "#runtime/undersea"

/**
 * The `kindResult.kind` of a place-target result.
 */
const PLACE_TARGET_KIND = "place"

/**
 * Side-channel Wikidata QID attached to resolved places so summary lookups skip an extra DB probe.
 *
 * WeakMap entries collect automatically when a result leaves React state.
 */
const wikidataByPlace = new WeakMap<ResolvedPlaceView, string>()

/**
 * Records a known Wikidata QID alongside `place`.
 */
function recordWikidataID(place: ResolvedPlaceView, qid: string | null | undefined): void {
	if (qid) {
		wikidataByPlace.set(place, qid)
	}
}

/**
 * Reads any Wikidata QID recorded on `place` during resolution, or `null`.
 */
function wikidataIDForPlace(place: ResolvedPlaceView | null | undefined): string | null {
	return place ? (wikidataByPlace.get(place) ?? null) : null
}

/**
 * Distance radius in kilometers allowed when matching a clicked map feature to a gazetteer row.
 */
function maxDistanceKmFor(placetype: string | null): number {
	switch (placetype) {
		case "country":
		case "dependency":
		case "ocean":
		case "sea":
			return 600
		case "region":
		case "state":
		case "macroregion":
			return 250
		case "county":
		case "locality":
		case "city":
		case "town":
			return 60
		default:
			return 20
	}
}

const ADMIN_PLACETYPE_ALIASES: Readonly<Record<string, readonly string[]>> = {
	country: ["country", "dependency", "disputed"],
	dependency: ["dependency", "country", "region"],
	region: ["region", "macroregion", "dependency", "county"],
	state: ["region", "macroregion"],
	locality: ["locality", "localadmin", "borough", "neighbourhood", "county"],
	city: ["locality", "localadmin", "borough"],
	town: ["locality", "localadmin", "neighbourhood"],
	village: ["locality", "neighbourhood", "localadmin"],
	subplace: ["neighbourhood", "borough", "macrohood", "microhood", "locality"],
	neighbourhood: ["neighbourhood", "borough", "macrohood", "microhood", "locality"],
}

function placetypeCompatible(targetType: string | null, rowType: string): boolean {
	if (!targetType) return true

	const normalized = targetType.toLowerCase()
	const allowed = ADMIN_PLACETYPE_ALIASES[normalized]

	if (allowed) return allowed.includes(rowType)

	return rowType === normalized
}

function rowToPlaceView(row: PlaceRow): ResolvedPlaceView {
	return {
		id: row.sprID,
		name: row.name,
		placetype: row.placetype,
		lat: row.latitude ?? 0,
		lon: row.longitude ?? 0,
		score: 1,
		bbox: row.bbox ? { minLon: row.bbox[0], minLat: row.bbox[1], maxLon: row.bbox[2], maxLat: row.bbox[3] } : null,
		tier: null,
		uncertaintyM: null,
	}
}

/**
 * Picks the strongest row from candidates sharing a Wikidata QID, preferring Overture
 * canonical records and compatible placetypes over legacy duplicates.
 */
function pickBestWikidataRow(rows: readonly PlaceRow[], target: PlaceTarget): PlaceRow {
	const scored = rows.toSorted((a, b) => {
		const aType = placetypeCompatible(target.placetype, a.placetype) ? 1 : 0
		const bType = placetypeCompatible(target.placetype, b.placetype) ? 1 : 0

		if (aType !== bType) return bType - aType

		const aOverture = isOverturePartID(a.sprID) ? 1 : 0
		const bOverture = isOverturePartID(b.sprID) ? 1 : 0

		if (aOverture !== bOverture) return bOverture - aOverture

		return (b.population ?? 0) - (a.population ?? 0)
	})

	return scored[0]!
}

export interface PlaceTargetDependencies {
	/**
	 * Opens the browser gazetteer on demand, or returns `null` when unavailable.
	 */
	getGazetteer: () => Promise<Gazetteer | null>
	/**
	 * Resolves a known Who's On First or Overture id directly.
	 */
	readWOF: (id: number) => Promise<ResolvedPlaceView>
	/**
	 * URL of the undersea features JSON asset.
	 */
	underseaFeaturesURL: URL
}

/**
 * Resolves a structured {@link PlaceTarget} through concordances, coordinate-scoped
 * gazetteer probes, or direct feature construction.
 *
 * Returns `null` when the target lacks coordinates and no ID or concordance matched,
 * letting the caller fall back to text parsing.
 */
export async function resolvePlaceTarget(
	input: string,
	target: PlaceTarget,
	deps: PlaceTargetDependencies
): Promise<ResolvedPlaceView | null> {
	// Tier 1a: direct Who's On First or Overture id.
	if (target.wofID != null && Number.isSafeInteger(target.wofID) && target.wofID > 0) {
		try {
			const place = await deps.readWOF(target.wofID)

			const named: ResolvedPlaceView = {
				...place,
				...(target.name ? { name: target.name } : {}),
				...(target.placetype ? { placetype: target.placetype } : {}),
			}

			recordWikidataID(named, target.wikidataID)

			return named
		} catch (error) {
			// A small or point-only WOF place may lack a boundary polygon.
			// Fall back to the target's coordinates or a matching gazetteer candidate row
			// so autocomplete and ancestor clicks still place the feature on the map.
			if (target.lngLat) {
				const [lon, lat] = target.lngLat

				const bbox = target.bbox
					? { minLon: target.bbox[0], minLat: target.bbox[1], maxLon: target.bbox[2], maxLat: target.bbox[3] }
					: null

				const fallback: ResolvedPlaceView = {
					id: target.wofID,
					name: target.name ?? input.trim(),
					placetype: target.placetype ?? "place",
					lat,
					lon,
					score: 1,
					bbox,
					tier: null,
					uncertaintyM: null,
				}

				recordWikidataID(fallback, target.wikidataID)

				return fallback
			}

			const key = nameKeyOf(target.name ?? input)
			const gazetteer = key ? await deps.getGazetteer().catch(() => null) : null
			const rows = key && gazetteer ? await placesNamed(gazetteer, key).catch(() => []) : []
			const exact = rows.find((row) => row.sprID === target.wofID && row.latitude != null && row.longitude != null)

			if (exact) {
				const place = rowToPlaceView(exact)

				recordWikidataID(place, target.wikidataID)

				return place
			}

			throw error
		}
	}

	// Tier 1b: direct GEBCO undersea feature id.
	if (target.underseaID) {
		const undersea = await loadUnderseaIndex(deps.underseaFeaturesURL).catch(() => null)
		const matched = undersea?.match(target.name ?? input)[0] ?? null

		if (matched) {
			const place = underseaPlaceView(matched)

			recordWikidataID(place, target.wikidataID)

			return place
		}
	}

	const key = nameKeyOf(target.name ?? input)
	const gazetteer = key ? await deps.getGazetteer().catch(() => null) : null
	const rows = key && gazetteer ? await placesNamed(gazetteer, key).catch(() => []) : []

	// Tier 1c: Wikidata concordance match among candidates under the label's name key.
	if (target.wikidataID && gazetteer && rows.length) {
		const matchedIDs = new Set(
			await sprIDsMatchingWikidata(
				gazetteer,
				rows.map((row) => row.sprID),
				target.wikidataID
			)
		)

		const matchedRows = rows.filter((row) => matchedIDs.has(row.sprID))

		if (matchedRows.length) {
			const chosen = pickBestWikidataRow(matchedRows, target)
			const place = rowToPlaceView(chosen)

			recordWikidataID(place, target.wikidataID)

			return place
		}
	}

	// Tier 2: coordinate and placetype constrained gazetteer match for features without concordances.
	if (target.lngLat && rows.length) {
		const [targetLon, targetLat] = target.lngLat
		const limitKm = maxDistanceKmFor(target.placetype)

		const nearby = rows
			.filter(
				(row) => row.latitude != null && row.longitude != null && placetypeCompatible(target.placetype, row.placetype)
			)
			.map((row) => ({
				row,
				distanceKm: haversine(targetLat, targetLon, row.latitude!, row.longitude!),
			}))
			.filter((entry) => entry.distanceKm <= limitKm)
			.toSorted((a, b) => a.distanceKm - b.distanceKm)

		if (nearby[0]) {
			const place = rowToPlaceView(nearby[0].row)

			recordWikidataID(place, target.wikidataID)

			return place
		}
	}

	// Tier 3: clicked-feature fallback so OSM-only islands, seas, or POIs stay anchored to their coordinates.
	if (target.lngLat) {
		const [lon, lat] = target.lngLat

		const bbox = target.bbox
			? { minLon: target.bbox[0], minLat: target.bbox[1], maxLon: target.bbox[2], maxLat: target.bbox[3] }
			: null

		const fallback: ResolvedPlaceView = {
			id: 0,
			name: target.name ?? input.trim(),
			placetype: target.placetype ?? "place",
			lat,
			lon,
			score: 1,
			bbox,
			tier: null,
			uncertaintyM: null,
		}

		recordWikidataID(fallback, target.wikidataID)

		return fallback
	}

	return null
}

/**
 * Wraps a target-resolved place as a {@link ParseResult} so the standard result panel
 * and map overlays render it.
 */
export function placeTargetResult(input: string, place: ResolvedPlaceView, lookupMs: number): ParseResult {
	return {
		input,
		tree: { roots: [] },
		nodes: [
			{
				tag: place.placetype || "place",
				value: place.name,
				confidence: 1,
				start: 0,
				end: input.length,
			},
		],
		kindResult: { kind: PLACE_TARGET_KIND, confidence: 1, alternatives: [] },
		timing: { shape: 0, classify: 0, resolve: lookupMs },
		resolved: place,
		candidates: [place],
		fstActive: false,
		fstProvenance: null,
	}
}

/**
 * Resolves a Wikidata QID for `place`, preferring any side-channel QID before probing `concordances`.
 */
export async function lookupPlaceWikidataID(
	place: ResolvedPlaceView,
	getGazetteer: () => Promise<Gazetteer | null>
): Promise<string | null> {
	const recorded = wikidataIDForPlace(place)

	if (recorded) return recorded

	if (place.id <= 0 || isSyntheticPostcodeID(place.id)) return null

	const gazetteer = await getGazetteer()

	return gazetteer ? wikidataIDFor(gazetteer, place.id) : null
}

/**
 * Reads the WOF containment chain of `sprID` from its immediate parent upward.
 */
export async function lookupPlaceAncestors(
	sprID: number,
	getGazetteer: () => Promise<Gazetteer | null>
): Promise<ReadonlyArray<PlaceHierarchyStep>> {
	if (!Number.isSafeInteger(sprID) || sprID <= 0 || isSyntheticPostcodeID(sprID)) return []

	const gazetteer = await getGazetteer()

	if (!gazetteer) return []

	const rows = await ancestorsOf(gazetteer, sprID).catch(() => [])

	return rows
		.filter((row) => row.sprID !== sprID && row.name.trim().length > 0)
		.map((row) => ({
			id: row.sprID,
			name: row.name,
			placetype: row.placetype,
			depth: row.depth,
		}))
}

/**
 * Reads one landmark layer, and keeps a search working when the Worker doesn't answer.
 *
 * The layers improve a bare place name, and the page geocodes offline without them.
 * A failed read goes to the console with its layer, and the gazetteer's own answer stands.
 */
export function landmarkLayer(baseURL: URL, source: LandmarkSource): LandmarkLookup {
	const lookup = new RemoteLandmarkLookup(baseURL, source)

	return {
		find: (name) =>
			lookup.find(name).catch((error: unknown) => {
				console.warn(`The ${source} landmark layer did not answer for the name "${name}"`, error)

				return []
			}),
	}
}
