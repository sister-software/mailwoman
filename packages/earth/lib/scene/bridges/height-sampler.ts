// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic runtime bridge-deck elevation sampler combining loaded `MWBR1` bridge tiles
 * and loaded bespoke landmark `deckProfile` polylines, scaled by the active pitch-accordion factor.
 *
 * Turn-by-turn route ribbons, turn chevrons, and vehicle pucks call {@link BridgeHeightSampler.sample}
 * or {@link sampleBridgeElevationM} to sit flush on raised decks.
 */

import type { DeckProfilePoint, Landmark } from "@mailwoman/structures/landmarks"

import type { CompactBridgeSpan } from "./format.ts"

/**
 * Default lateral half-width in meters matched around a landmark `deckProfile` centerline.
 */
export const DEFAULT_LANDMARK_DECK_HALF_WIDTH_M = 18

const METERS_PER_DEGREE_LAT = 110_540
const METERS_PER_DEGREE_LON = 111_320
const DEG_TO_RAD = Math.PI / 180
const MIN_POLYLINE_POINTS = 2
const MIN_SEGMENT_LEN_SQ = 1e-6
const ACCORDION_BASE_HEIGHT_M = 1.8
const ACCORDION_LOG_SCALE = 0.12
const ACCORDION_LOG_WEIGHT = 0.72
const FULL_PITCH_EXPAND = 1

/**
 * Matches the WebGL2 vertex shader `accordionHeight(localZ)` used by `CompactBuildingsLayer`,
 * `LandmarksLayer`, and `CompactBridgesLayer` so overlays stay flush on decks at every pitch.
 */
export function accordionBridgeElevationM(elevationM: number, pitchExpand: number): number {
	if (elevationM <= 0) return elevationM
	const t = Math.max(0, Math.min(FULL_PITCH_EXPAND, pitchExpand))
	const flatZ = ACCORDION_BASE_HEIGHT_M + Math.log2(1 + elevationM * ACCORDION_LOG_SCALE) * ACCORDION_LOG_WEIGHT

	return flatZ + (elevationM - flatZ) * t
}

/**
 * Disambiguation and pitch options for {@link sampleBridgeElevationM}.
 */
export interface BridgeElevationQueryOptions {
	/**
	 * Optional OSM way ID selecting a specific deck in stacked highway interchanges.
	 */
	readonly osmWayID?: number
	/**
	 * Optional OSM `layer` tag selecting a vertical deck level when way IDs differ.
	 */
	readonly layer?: number
	/**
	 * Active pitch-accordion factor in `[0, 1]`.
	 * Defaults to `1` (full pitched elevation).
	 */
	readonly pitchExpand?: number
	/**
	 * Additional lateral tolerance in meters beyond a span's carriageway half-width.
	 */
	readonly maxLateralPaddingM?: number
}

/**
 * One resolved bridge-deck height sample at `(lon, lat)`.
 */
export interface BridgeElevationSample {
	/**
	 * Unscaled metric deck elevation in meters above sea level.
	 */
	readonly elevationM: number
	/**
	 * Rendered deck elevation in meters after applying `pitchExpand`.
	 */
	readonly renderedElevationM: number
	/**
	 * Horizontal distance in meters from the queried coordinate to the matched centerline.
	 */
	readonly lateralDistanceM: number
	/**
	 * OSM vertical stack layer (`1` for single-level bridges, higher for upper interchange ramps).
	 */
	readonly layer: number
	readonly osmWayID?: number
	readonly landmarkID?: string
	readonly source: "landmark" | "bridge-tile"
}

/**
 * Active bridge elevation sources queried by {@link sampleBridgeElevationM}.
 */
export interface BridgeElevationSources {
	readonly landmarks?: readonly Landmark[]
	readonly spans?: readonly CompactBridgeSpan[]
}

interface PolylineProjection {
	readonly elevationM: number
	readonly lateralDistanceM: number
}

function projectOntoPolyline(
	lon: number,
	lat: number,
	points: readonly Pick<DeckProfilePoint, "lon" | "lat" | "elevationM">[]
): PolylineProjection | null {
	if (points.length < MIN_POLYLINE_POINTS) return null

	const cosLat = Math.cos(lat * DEG_TO_RAD)
	const lonToM = METERS_PER_DEGREE_LON * cosLat
	let bestDistSq = Number.POSITIVE_INFINITY
	let bestElevM = 0

	for (let i = 0; i + 1 < points.length; i++) {
		const a = points[i]!
		const b = points[i + 1]!
		const ax = (a.lon - lon) * lonToM
		const ay = (a.lat - lat) * METERS_PER_DEGREE_LAT
		const bx = (b.lon - lon) * lonToM
		const by = (b.lat - lat) * METERS_PER_DEGREE_LAT
		const dx = bx - ax
		const dy = by - ay
		const lenSq = dx * dx + dy * dy

		let t = 0

		if (lenSq > MIN_SEGMENT_LEN_SQ) {
			t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq))
		}

		const px = ax + dx * t
		const py = ay + dy * t
		const distSq = px * px + py * py

		if (distSq < bestDistSq) {
			bestDistSq = distSq
			bestElevM = a.elevationM + (b.elevationM - a.elevationM) * t
		}
	}

	return {
		elevationM: bestElevM,
		lateralDistanceM: Math.sqrt(bestDistSq),
	}
}

/**
 * Samples the raised deck height at `(lon, lat)` across loaded landmark `deckProfile` tables
 * and loaded `MWBR1` spans, returning `null` when `(lon, lat)` lies off every loaded bridge deck.
 */
export function sampleBridgeElevationM(
	lon: number,
	lat: number,
	sources: BridgeElevationSources,
	options: BridgeElevationQueryOptions = {}
): BridgeElevationSample | null {
	const pitchExpand = options.pitchExpand ?? FULL_PITCH_EXPAND
	const paddingM = Math.max(0, options.maxLateralPaddingM ?? 0)
	let best: BridgeElevationSample | null = null

	const consider = (candidate: BridgeElevationSample, exactMatch: boolean) => {
		if (!best) {
			best = candidate

			return
		}

		if (exactMatch && best.source !== "landmark" && candidate.source === "bridge-tile") {
			if (candidate.lateralDistanceM <= best.lateralDistanceM) {
				best = candidate
			}

			return
		}

		// Bespoke landmark deckProfile takes precedence over generic spans inside the same corridor.
		if (candidate.source === "landmark" && best.source === "bridge-tile" && options.osmWayID == null) {
			best = candidate

			return
		}

		if (candidate.source === best.source && candidate.lateralDistanceM < best.lateralDistanceM) {
			best = candidate
		}
	}

	for (const landmark of sources.landmarks ?? []) {
		if (!landmark.deckProfile || landmark.deckProfile.length < MIN_POLYLINE_POINTS) continue

		const projected = projectOntoPolyline(lon, lat, landmark.deckProfile)

		if (!projected || projected.lateralDistanceM > DEFAULT_LANDMARK_DECK_HALF_WIDTH_M + paddingM) continue

		consider(
			{
				elevationM: projected.elevationM,
				renderedElevationM: accordionBridgeElevationM(projected.elevationM, pitchExpand),
				lateralDistanceM: projected.lateralDistanceM,
				layer: 1,
				landmarkID: landmark.id,
				source: "landmark",
			},
			false
		)
	}

	for (const span of sources.spans ?? []) {
		if (options.osmWayID != null && span.osmWayID !== options.osmWayID) continue

		if (options.layer != null && span.layer !== options.layer) continue

		const projected = projectOntoPolyline(lon, lat, span.points)

		if (!projected || projected.lateralDistanceM > span.halfWidthM + paddingM) continue

		consider(
			{
				elevationM: projected.elevationM,
				renderedElevationM: accordionBridgeElevationM(projected.elevationM, pitchExpand),
				lateralDistanceM: projected.lateralDistanceM,
				layer: span.layer,
				osmWayID: span.osmWayID,
				source: "bridge-tile",
			},
			options.osmWayID != null || options.layer != null
		)
	}

	return best
}

/**
 * Stateful runtime registry combining loaded landmark `deckProfile`s and active `MWBR1` tile spans.
 */
export class BridgeHeightSampler {
	#landmarks: readonly Landmark[] = []
	readonly #tileSpans = new Map<string, readonly CompactBridgeSpan[]>()
	#pitchExpand = FULL_PITCH_EXPAND

	setLoadedLandmarks(landmarks: readonly Landmark[]): void {
		this.#landmarks = landmarks.filter((entry) => (entry.deckProfile?.length ?? 0) >= MIN_POLYLINE_POINTS)
	}

	setTileSpans(tileKey: string, spans: readonly CompactBridgeSpan[]): void {
		if (!spans.length) {
			this.#tileSpans.delete(tileKey)

			return
		}

		this.#tileSpans.set(tileKey, spans)
	}

	deleteTile(tileKey: string): void {
		this.#tileSpans.delete(tileKey)
	}

	clearTiles(): void {
		this.#tileSpans.clear()
	}

	setPitchExpand(pitchExpand: number): void {
		this.#pitchExpand = Math.max(0, Math.min(FULL_PITCH_EXPAND, pitchExpand))
	}

	get activeLandmarkCount(): number {
		return this.#landmarks.length
	}

	get activeSpanCount(): number {
		let total = 0

		for (const spans of this.#tileSpans.values()) {
			total += spans.length
		}

		return total
	}

	sample(lon: number, lat: number, options: BridgeElevationQueryOptions = {}): BridgeElevationSample | null {
		const spans: CompactBridgeSpan[] = []

		for (const list of this.#tileSpans.values()) {
			spans.push(...list)
		}

		return sampleBridgeElevationM(
			lon,
			lat,
			{ landmarks: this.#landmarks, spans },
			{
				...options,
				pitchExpand: options.pitchExpand ?? this.#pitchExpand,
			}
		)
	}
}
