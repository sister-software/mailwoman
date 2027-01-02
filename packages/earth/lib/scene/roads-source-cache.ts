// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared revision- and camera-keyed cache for `roads` vector-tile feature queries.
 *
 * Multiple street-level custom layers (`CrosswalksLayer`, `LaneDividersLayer`,
 * `InstancedTreesLayer`, and `Scene3D`) read the `roads` source layer during one viewport state.
 * One shared snapshot per map avoids repeating full `querySourceFeatures` scans across tiles.
 */

import { MailwomanBaseTileSetID, MailwomanStreetsTileSetID } from "@mailwoman/cartographer/base/theme"
import type { Map as MapLibreMap, MapGeoJSONFeature, MapSourceDataEvent } from "maplibre-gl"

/**
 * Minimal map surface needed to query and invalidate cached `roads` features.
 */
export interface RoadsQueryMap {
	getSource(id: string): unknown
	querySourceFeatures(
		sourceID: string,
		parameters?: Parameters<MapLibreMap["querySourceFeatures"]>[1]
	): ReadonlyArray<Pick<MapGeoJSONFeature, "geometry" | "properties">>
	getCenter?(): { readonly lng: number; readonly lat: number }
	getZoom?(): number
	getPitch?(): number
	getBearing?(): number
	on?: {
		(type: "sourcedata", listener: (event: MapSourceDataEvent) => void): unknown
		(type: "move" | "resize" | "style.load", listener: () => void): unknown
	}
}

type RoadsFeature = Pick<MapGeoJSONFeature, "geometry" | "properties">

interface RoadsSnapshot {
	readonly sourceID: string
	readonly revision: number
	readonly lng: number
	readonly lat: number
	readonly zoom: number
	readonly pitch: number
	readonly bearing: number
	readonly features: readonly RoadsFeature[]
	crossings?: readonly RoadsFeature[]
	stairways?: readonly RoadsFeature[]
	laneCandidates?: readonly RoadsFeature[]
	bikeLaneCandidates?: readonly RoadsFeature[]
}

interface MapRoadsCacheState {
	revision: number
	snapshot: RoadsSnapshot | null
}

const mapCache = new WeakMap<object, MapRoadsCacheState>()

const LANE_CANDIDATE_KINDS = new Set(["major_road", "minor_road", "highway"])
const DEDICATED_BIKE_LANE_VALUES = new Set(["lane", "track", "opposite_lane", "opposite_track"])

/**
 * Returns the active vector tile source ID supplying the `roads` layer, or `null` when absent.
 */
export function resolveRoadsSourceID(map: Pick<RoadsQueryMap, "getSource">): string | null {
	if (map.getSource(MailwomanStreetsTileSetID)) return MailwomanStreetsTileSetID

	if (map.getSource(MailwomanBaseTileSetID)) return MailwomanBaseTileSetID

	return null
}

/**
 * Computes a deterministic cache key for `sourceData`- and tile-dependent queries.
 */
export function coveringRoadsTileQueryKey(
	map: Pick<RoadsQueryMap, "getSource"> & { coveringTiles?: MapLibreMap["coveringTiles"] },
	revision: number,
	flags: string
): string {
	const sourceID = resolveRoadsSourceID(map) ?? ""

	const tiles =
		typeof map.coveringTiles === "function"
			? map
					.coveringTiles({ tileSize: 256, minzoom: 14, maxzoom: 16 })
					.map((tile) => `${tile.canonical.z}/${tile.canonical.x}/${tile.canonical.y}`)
					.toSorted()
					.join(",")
			: ""

	return `${sourceID}|${revision}|${flags}|${tiles}`
}

function getOrAttachMapState(map: RoadsQueryMap): MapRoadsCacheState | null {
	if (
		typeof map.on !== "function" ||
		typeof map.getCenter !== "function" ||
		typeof map.getZoom !== "function" ||
		typeof map.getPitch !== "function" ||
		typeof map.getBearing !== "function"
	) {
		return null
	}

	let state = mapCache.get(map)

	if (!state) {
		state = { revision: 0, snapshot: null }
		mapCache.set(map, state)

		const invalidate = (): void => {
			state!.revision++
			state!.snapshot = null
		}

		const onSourceData = (event: MapSourceDataEvent): void => {
			if (event.sourceId !== MailwomanStreetsTileSetID && event.sourceId !== MailwomanBaseTileSetID) return

			if (event.isSourceLoaded || event.tile != null) {
				invalidate()
			}
		}

		map.on("sourcedata", onSourceData)
		map.on("move", invalidate)
		map.on("resize", invalidate)
		map.on("style.load", invalidate)
	}

	return state
}

function readSnapshot(map: RoadsQueryMap, sourceID: string): RoadsSnapshot {
	const state = getOrAttachMapState(map)

	if (!state) {
		return {
			sourceID,
			revision: 0,
			lng: Number.NaN,
			lat: Number.NaN,
			zoom: Number.NaN,
			pitch: Number.NaN,
			bearing: Number.NaN,
			features: map.querySourceFeatures(sourceID, { sourceLayer: "roads" }),
		}
	}

	const center = map.getCenter!()
	const zoom = map.getZoom!()
	const pitch = map.getPitch!()
	const bearing = map.getBearing!()
	const cached = state.snapshot

	if (
		cached &&
		cached.sourceID === sourceID &&
		cached.revision === state.revision &&
		cached.lng === center.lng &&
		cached.lat === center.lat &&
		cached.zoom === zoom &&
		cached.pitch === pitch &&
		cached.bearing === bearing
	) {
		return cached
	}

	const next: RoadsSnapshot = {
		sourceID,
		revision: state.revision,
		lng: center.lng,
		lat: center.lat,
		zoom,
		pitch,
		bearing,
		features: map.querySourceFeatures(sourceID, { sourceLayer: "roads" }),
	}

	state.snapshot = next

	return next
}

/**
 * Returns loaded `roads` features for the current source revision and viewport, reusing a shared snapshot.
 */
export function queryCachedRoadsFeatures(map: RoadsQueryMap, sourceID?: string | null): readonly RoadsFeature[] {
	const resolved = sourceID ?? resolveRoadsSourceID(map)

	if (!resolved) return []

	return readSnapshot(map, resolved).features
}

/**
 * Returns marked pedestrian crossing features from the shared `roads` snapshot.
 */
export function queryCachedCrossingFeatures(map: RoadsQueryMap, sourceID?: string | null): readonly RoadsFeature[] {
	const resolved = sourceID ?? resolveRoadsSourceID(map)

	if (!resolved) return []

	const snapshot = readSnapshot(map, resolved)

	if (!snapshot.crossings) {
		snapshot.crossings = snapshot.features.filter(
			(feature) =>
				feature.properties["kind_detail"] === "crossing" &&
				feature.properties["crossing"] !== "unmarked" &&
				feature.properties["crossing_markings"] !== "no"
		)
	}

	return snapshot.crossings
}

/**
 * Returns pedestrian stairway features (`kind = "path"`, `kind_detail = "steps"`)
 * from the shared `roads` snapshot.
 */
export function queryCachedStairwayFeatures(map: RoadsQueryMap, sourceID?: string | null): readonly RoadsFeature[] {
	const resolved = sourceID ?? resolveRoadsSourceID(map)

	if (!resolved) return []

	const snapshot = readSnapshot(map, resolved)

	if (!snapshot.stairways) {
		snapshot.stairways = snapshot.features.filter(
			(feature) => feature.properties["kind"] === "path" && feature.properties["kind_detail"] === "steps"
		)
	}

	return snapshot.stairways
}

/**
 * Returns non-tunnel multi-lane road features from the shared `roads` snapshot.
 */
export function queryCachedLaneDividerFeatures(map: RoadsQueryMap, sourceID?: string | null): readonly RoadsFeature[] {
	const resolved = sourceID ?? resolveRoadsSourceID(map)

	if (!resolved) return []

	const snapshot = readSnapshot(map, resolved)

	if (!snapshot.laneCandidates) {
		snapshot.laneCandidates = snapshot.features.filter((feature) => {
			const kind = feature.properties["kind"]

			if (typeof kind !== "string" || !LANE_CANDIDATE_KINDS.has(kind)) return false

			if (feature.properties["is_tunnel"] != null) return false

			return Number(feature.properties["lanes"] ?? 0) >= 2
		})
	}

	return snapshot.laneCandidates
}

function hasDedicatedBikeLaneTag(properties: Readonly<Record<string, unknown>>): boolean {
	for (const key of ["cycleway", "cycleway_left", "cycleway_right"] as const) {
		const value = properties[key]

		if (typeof value === "string" && DEDICATED_BIKE_LANE_VALUES.has(value)) return true
	}

	return false
}

/**
 * Returns non-tunnel, non-path road features with dedicated bike-lane tags from the shared `roads` snapshot.
 */
export function queryCachedBikeLaneFeatures(map: RoadsQueryMap, sourceID?: string | null): readonly RoadsFeature[] {
	const resolved = sourceID ?? resolveRoadsSourceID(map)

	if (!resolved) return []

	const snapshot = readSnapshot(map, resolved)

	if (!snapshot.bikeLaneCandidates) {
		snapshot.bikeLaneCandidates = snapshot.features.filter((feature) => {
			const kind = feature.properties["kind"]

			if (typeof kind !== "string" || !LANE_CANDIDATE_KINDS.has(kind)) return false

			if (feature.properties["is_tunnel"] != null) return false

			return hasDedicatedBikeLaneTag(feature.properties)
		})
	}

	return snapshot.bikeLaneCandidates
}
