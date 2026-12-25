// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Router-neutral access-point handoff projection and location serializers.
 *
 * Bridges Mailwoman's multi-position address placements (`entrance`, `access`, `rooftop`, `parcel`)
 * and street-segment side metadata to downstream routing engines without mutating default geocoding.
 */

import type { AddressPosition } from "#geocode/result"
import { AddressPlacement } from "#resolver/lookup-types"

const DISTINCT_POSITION_THRESHOLD_DEG = 0.00001
const DEFAULT_STREET_SIDE_TOLERANCE_M = 5
const DEFAULT_STREET_SIDE_MAX_DISTANCE_M = 1000
const DEFAULT_NODE_SNAP_TOLERANCE_M = 5

/**
 * Classification of the routable coordinate handed to a downstream routing engine.
 */
export const AccessPointKind = {
	Curb: "curb",
	Entrance: "entrance",
	Dock: "dock",
	Terminal: "terminal",
	RooftopFallback: "rooftop_fallback",
} as const

export type AccessPointKind = (typeof AccessPointKind)[keyof typeof AccessPointKind]

/**
 * Side of the approach street where the destination sits.
 */
export const SideOfStreet = {
	Left: "left",
	Right: "right",
	Either: "either",
} as const

export type SideOfStreet = (typeof SideOfStreet)[keyof typeof SideOfStreet]

/**
 * Geographic coordinate pair in WGS-84 decimal degrees.
 */
interface AccessPointCoordinate {
	lat: number
	lon: number
}

/**
 * Router-neutral handoff projection describing where a vehicle should snap and approach.
 */
export interface RoutableAccessHint {
	/**
	 * Coordinate the router should snap onto the road graph.
	 */
	routablePoint: AccessPointCoordinate
	/**
	 * Visual or building centroid coordinate, equal to `routablePoint` on `rooftop_fallback`.
	 */
	displayPoint: AccessPointCoordinate
	/**
	 * Approach street name or route designation used to disambiguate alleys and overpasses.
	 */
	approachStreet: string | null
	/**
	 * Side of the approach street relative to travel direction, when known.
	 */
	sideOfStreet: SideOfStreet
	/**
	 * Semantics of `routablePoint`.
	 */
	accessKind: AccessPointKind
	/**
	 * Provenance label identifying the source of the routable point and street hint.
	 */
	provenance: string
}

/**
 * Subset of a Mailwoman geocode result needed to derive a {@link RoutableAccessHint}.
 */
export interface DeriveAccessHintInput {
	lat: number | null
	lon: number | null
	positions?: readonly AddressPosition[] | null
	/**
	 * Primary street name (for example from `components.road` or `matched_key.matchedStreet`).
	 */
	street?: string | null
	/**
	 * Explicit truck or facility access road name when distinct from the mailing street.
	 */
	accessRoad?: string | null
	/**
	 * TIGER street-segment side (`"L"` or `"R"`) when available from interpolation lookup.
	 */
	streetSegmentSide?: string | null
	/**
	 * Optional caller-supplied provenance override.
	 */
	provenance?: string
}

function pointsAreDistinct(a: AccessPointCoordinate, b: AccessPointCoordinate): boolean {
	return (
		Math.abs(a.lat - b.lat) > DISTINCT_POSITION_THRESHOLD_DEG ||
		Math.abs(a.lon - b.lon) > DISTINCT_POSITION_THRESHOLD_DEG
	)
}

/**
 * Maps a TIGER `StreetSegmentTable.side` value (`"L"` / `"R"`) to a {@link SideOfStreet}.
 */
export function sideOfStreetFromSegment(side: string | null | undefined): SideOfStreet {
	const upper = side?.trim().toUpperCase()

	if (upper === "L" || upper === "LEFT") return SideOfStreet.Left

	if (upper === "R" || upper === "RIGHT") return SideOfStreet.Right

	return SideOfStreet.Either
}

/**
 * Derives an opt-in {@link RoutableAccessHint} from placement positions and street metadata.
 *
 * Returns `null` when no coordinate is available.
 */
export function deriveRoutableAccessHint(input: DeriveAccessHintInput): RoutableAccessHint | null {
	const positions = input.positions ?? []
	const accessPos = positions.find((p) => p.placement === AddressPlacement.Access)
	const entrancePos = positions.find((p) => p.placement === AddressPlacement.Entrance)

	const rooftopPos =
		positions.find((p) => p.placement === AddressPlacement.Rooftop) ??
		positions.find((p) => p.placement === AddressPlacement.Parcel) ??
		positions.find((p) => p.chosen)

	const fallbackPoint: AccessPointCoordinate | null =
		input.lat != null && input.lon != null ? { lat: input.lat, lon: input.lon } : null

	const approachStreet = input.accessRoad?.trim() || input.street?.trim() || null
	const sideOfStreet = sideOfStreetFromSegment(input.streetSegmentSide)

	if (accessPos) {
		const routablePoint = { lat: accessPos.lat, lon: accessPos.lon }
		const displayPoint = rooftopPos ? { lat: rooftopPos.lat, lon: rooftopPos.lon } : (fallbackPoint ?? routablePoint)

		return {
			routablePoint,
			displayPoint,
			approachStreet,
			sideOfStreet,
			accessKind: AccessPointKind.Entrance,
			provenance: input.provenance ?? `position:access:${accessPos.source}`,
		}
	}

	if (entrancePos) {
		const routablePoint = { lat: entrancePos.lat, lon: entrancePos.lon }
		const displayPoint = rooftopPos ? { lat: rooftopPos.lat, lon: rooftopPos.lon } : (fallbackPoint ?? routablePoint)

		return {
			routablePoint,
			displayPoint,
			approachStreet,
			sideOfStreet,
			accessKind: AccessPointKind.Curb,
			provenance: input.provenance ?? `position:entrance:${entrancePos.source}`,
		}
	}

	const basePoint = rooftopPos ? { lat: rooftopPos.lat, lon: rooftopPos.lon } : fallbackPoint

	if (basePoint == null) return null

	return {
		routablePoint: basePoint,
		displayPoint: basePoint,
		approachStreet,
		sideOfStreet,
		accessKind: AccessPointKind.RooftopFallback,
		provenance:
			input.provenance ??
			(rooftopPos ? `position:${rooftopPos.placement ?? "rooftop"}:${rooftopPos.source}` : "geocode:coordinate"),
	}
}

/**
 * Valhalla `search_filter` object preventing highway overpass, tunnel, and ramp lock-on.
 */
export interface ValhallaSearchFilter {
	exclude_bridge: boolean
	exclude_tunnel: boolean
	exclude_ramp: boolean
	max_road_class?: string
	min_road_class?: string
}

/**
 * Valhalla `/route` location payload derived from a {@link RoutableAccessHint}.
 */
export interface ValhallaLocationPayload {
	lat: number
	lon: number
	display_lat?: number
	display_lon?: number
	street?: string
	preferred_side: "same" | "opposite" | "either"
	street_side_tolerance: number
	street_side_max_distance: number
	node_snap_tolerance: number
	search_filter: ValhallaSearchFilter
}

export interface ValhallaSerializerOptions {
	streetSideToleranceM?: number
	streetSideMaxDistanceM?: number
	nodeSnapToleranceM?: number
	maxRoadClass?: string
	minRoadClass?: string
}

/**
 * Serializes a {@link RoutableAccessHint} into a Valhalla `/route` location object.
 *
 * Emits `display_lat` and `display_lon` only when `displayPoint` differs from `routablePoint`,
 * and sets `street` plus `search_filter` to avoid overpass and ramp lock-on.
 */
export function toValhallaLocation(
	hint: RoutableAccessHint,
	options: ValhallaSerializerOptions = {}
): ValhallaLocationPayload {
	const hasDistinctDisplay = pointsAreDistinct(hint.routablePoint, hint.displayPoint)

	const searchFilter: ValhallaSearchFilter = {
		exclude_bridge: true,
		exclude_tunnel: true,
		exclude_ramp: true,
		...(options.maxRoadClass ? { max_road_class: options.maxRoadClass } : {}),
		...(options.minRoadClass ? { min_road_class: options.minRoadClass } : {}),
	}

	return {
		lat: hint.routablePoint.lat,
		lon: hint.routablePoint.lon,
		...(hasDistinctDisplay ? { display_lat: hint.displayPoint.lat, display_lon: hint.displayPoint.lon } : {}),
		...(hint.approachStreet ? { street: hint.approachStreet } : {}),
		preferred_side: hasDistinctDisplay || hint.sideOfStreet !== SideOfStreet.Either ? "same" : "either",
		street_side_tolerance: options.streetSideToleranceM ?? DEFAULT_STREET_SIDE_TOLERANCE_M,
		street_side_max_distance: options.streetSideMaxDistanceM ?? DEFAULT_STREET_SIDE_MAX_DISTANCE_M,
		node_snap_tolerance: options.nodeSnapToleranceM ?? DEFAULT_NODE_SNAP_TOLERANCE_M,
		search_filter: searchFilter,
	}
}

/**
 * GraphHopper per-waypoint hint fields for GET (`point_hint`) or POST (`point_hints`).
 */
export interface GraphHopperWaypointHint {
	/**
	 * `[longitude, latitude]` as required by GraphHopper POST `/route`.
	 */
	point: [number, number]
	pointHint: string
	curbside: "right" | "left" | "any"
	snapPrevention: string[]
}

/**
 * GraphHopper POST `/route` JSON snippet assembled from ordered waypoints.
 */
export interface GraphHopperRoutePayload {
	points: Array<[number, number]>
	point_hints: string[]
	curbsides: Array<"right" | "left" | "any">
	snap_prevention: string[]
}

const DEFAULT_GRAPHHOPPER_SNAP_PREVENTION = ["bridge", "tunnel", "ferry", "motorway"]

/**
 * Serializes one {@link RoutableAccessHint} into GraphHopper waypoint fields.
 */
export function toGraphHopperHint(
	hint: RoutableAccessHint,
	snapPrevention: readonly string[] = DEFAULT_GRAPHHOPPER_SNAP_PREVENTION
): GraphHopperWaypointHint {
	const curbside =
		hint.sideOfStreet === SideOfStreet.Right ? "right" : hint.sideOfStreet === SideOfStreet.Left ? "left" : "any"

	return {
		point: [hint.routablePoint.lon, hint.routablePoint.lat],
		pointHint: hint.approachStreet ?? "",
		curbside,
		snapPrevention: [...snapPrevention],
	}
}

/**
 * Serializes a list of {@link RoutableAccessHint} waypoints into GraphHopper POST `/route` JSON fields.
 */
export function toGraphHopperRoutePayload(
	hints: readonly RoutableAccessHint[],
	snapPrevention: readonly string[] = DEFAULT_GRAPHHOPPER_SNAP_PREVENTION
): GraphHopperRoutePayload {
	const waypoints = hints.map((h) => toGraphHopperHint(h, snapPrevention))

	return {
		points: waypoints.map((w) => w.point),
		point_hints: waypoints.map((w) => w.pointHint),
		curbsides: waypoints.map((w) => w.curbside),
		snap_prevention: [...snapPrevention],
	}
}

/**
 * OSRM waypoint parameters derived from a {@link RoutableAccessHint}.
 *
 * OSRM doesn't support street-name snapping hints, so `supportsStreetHint` is always `false`.
 */
export interface OSRMWaypointHint {
	/**
	 * `[longitude, latitude]` in OSRM URL coordinate order.
	 */
	coordinate: [number, number]
	approach: "curb" | "unrestricted"
	supportsStreetHint: false
}

/**
 * Serializes a {@link RoutableAccessHint} into OSRM waypoint options.
 */
export function toOSRMHint(hint: RoutableAccessHint): OSRMWaypointHint {
	return {
		coordinate: [hint.routablePoint.lon, hint.routablePoint.lat],
		approach: hint.sideOfStreet !== SideOfStreet.Either ? "curb" : "unrestricted",
		supportsStreetHint: false,
	}
}
