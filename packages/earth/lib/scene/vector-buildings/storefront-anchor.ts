// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pitch-driven storefront sidewalk projection and street-side label anchor selection.
 *
 * Keeps building POIs on rooftops through 30° pitch and moves visible street-edge
 * storefronts directly onto the sidewalk once pitch exceeds 30°.
 */

import { clamp } from "@mailwoman/core/math/numeric"
import { ConversionFactor } from "@mailwoman/spatial/distance"
import type { ExpressionSpecification, Map as MapLibreMap } from "maplibre-gl"

import {
	type BuildingTileOcclusionIndex,
	isPointOccludedByBuildings,
	type OcclusionRayScratch,
	pointInTileRing,
	type ResolvedRoofAnchor,
} from "./building-label-occlusion.ts"

const STOREFRONT_MIN_PITCH_DEG = 30.5
const STOREFRONT_MIN_ZOOM = 17.6
const STOREFRONT_MAX_WALL_DIST_M = 5.5
const SIDEWALK_OUTSET_M = 1.6
const MIN_FACADE_EDGE_M = 1.5
const NORMAL_PROBE_UNITS = 0.5
const FACADE_CAM_DOT_MIN = 0.02
const STREET_SIDE_THRESHOLD = 0.22
const MIN_RING_VERTICES = 3
const ANTIMERIDIAN_HALF_WORLD = 0.5
const GEOMETRY_EPSILON = 1e-9

const DOT_IMAGE_SIZE_PX = 18
const DOT_IMAGE_PIXEL_RATIO = 2

const DOT_SPRITES: ReadonlyArray<readonly [id: string, fill: string]> = [
	["mw-poi-dot-food", "#e07b28"],
	["mw-poi-dot-nightlife", "#c44d8a"],
	["mw-poi-dot-retail", "#c9941e"],
	["mw-poi-dot-culture", "#b54d42"],
	["mw-poi-dot-transit", "#2e6db4"],
	["mw-poi-dot-park", "#3d8b37"],
	["mw-poi-dot-other", "#6c7a89"],
]

/**
 * Category-colored sprite selector for pitched Apple Maps-style POI dots.
 */
export const PITCHED_DOT_IMAGE_EXPR: ExpressionSpecification = [
	"case",
	["in", ["get", "kind"], ["literal", ["restaurant", "fast_food", "cafe", "bakery"]]],
	"mw-poi-dot-food",
	["in", ["get", "kind"], ["literal", ["bar", "pub"]]],
	"mw-poi-dot-nightlife",
	[
		"in",
		["get", "kind"],
		["literal", ["supermarket", "grocery", "convenience", "pharmacy", "books", "beauty", "electronics", "clothes"]],
	],
	"mw-poi-dot-retail",
	[
		"in",
		["get", "kind"],
		[
			"literal",
			[
				"gallery",
				"arts_centre",
				"theatre",
				"cinema",
				"place_of_worship",
				"library",
				"school",
				"post_office",
				"artwork",
				"monument",
				"memorial",
			],
		],
	],
	"mw-poi-dot-culture",
	["in", ["get", "kind"], ["literal", ["bus_stop", "station", "tram_stop", "halt", "subway_entrance", "subway"]]],
	"mw-poi-dot-transit",
	["in", ["get", "kind"], ["literal", ["park", "garden", "playground", "pitch"]]],
	"mw-poi-dot-park",
	"mw-poi-dot-other",
]

function createDotImageData(fillColor: string): { width: number; height: number; data: Uint8Array } | null {
	if (typeof document === "undefined") return null

	const canvas = document.createElement("canvas")
	canvas.width = DOT_IMAGE_SIZE_PX
	canvas.height = DOT_IMAGE_SIZE_PX
	const ctx = canvas.getContext("2d")

	if (!ctx) return null

	const center = DOT_IMAGE_SIZE_PX * 0.5
	const radius = 5.4

	ctx.clearRect(0, 0, DOT_IMAGE_SIZE_PX, DOT_IMAGE_SIZE_PX)
	ctx.beginPath()
	ctx.arc(center, center, radius + 1.8, 0, Math.PI * 2)
	ctx.fillStyle = "rgba(255, 255, 255, 0.94)"
	ctx.fill()

	ctx.beginPath()
	ctx.arc(center, center, radius, 0, Math.PI * 2)
	ctx.fillStyle = fillColor
	ctx.fill()

	const pixels = ctx.getImageData(0, 0, DOT_IMAGE_SIZE_PX, DOT_IMAGE_SIZE_PX)

	return {
		width: pixels.width,
		height: pixels.height,
		data: new Uint8Array(pixels.data.buffer),
	}
}

/**
 * Registers category-colored POI dot sprites on `map` when absent.
 */
export function ensurePitchedDotSprites(map: MapLibreMap): void {
	for (const [id, fill] of DOT_SPRITES) {
		if (map.hasImage(id)) continue
		const img = createDotImageData(fill)

		if (img) {
			map.addImage(id, img, { pixelRatio: DOT_IMAGE_PIXEL_RATIO })
		}
	}
}

/**
 * Data-driven `text-variable-anchor-offset` expression biasing storefront labels toward the open street.
 */
export const STREET_BIASED_POI_ANCHOR_OFFSET = [
	"match",
	["get", "mw:streetSide"],
	"right",
	["literal", ["right", [-1, 0], "left", [1, 0], "top", [0, 1], "bottom", [0, -1]]],
	["literal", ["left", [1, 0], "right", [-1, 0], "top", [0, 1], "bottom", [0, -1]]],
] as const

/**
 * Preferred MapLibre `text-anchor` side pointing from a storefront icon toward the open street.
 */
export type StreetTextAnchorSide = "left" | "right" | ""

/**
 * Resolved 3D map anchor for one pitched POI feature.
 */
export interface ResolvedStorefrontAnchor {
	readonly lng: number
	readonly lat: number
	readonly heightM: number
	readonly streetSide: StreetTextAnchorSide
	readonly occluded: boolean
}

function mercatorToLngLat(mx: number, my: number): readonly [lng: number, lat: number] {
	const lng = mx * 360 - 180
	const lat = (2 * Math.atan(Math.exp((0.5 - my) * 2 * Math.PI)) - Math.PI * 0.5) * ConversionFactor.RadiansToDegrees

	return [lng, lat]
}

function isInsideOtherBuilding(
	mx: number,
	my: number,
	activeTiles: readonly BuildingTileOcclusionIndex[],
	ownTileKey: string,
	ownBuildingIndex: number
): boolean {
	for (const tile of activeTiles) {
		if (!tile.count) continue
		const scale = 2 ** tile.z
		const tx = mx * scale - tile.x
		const ty = my * scale - tile.y

		if (tx < 0 || tx > 1 || ty < 0 || ty > 1) continue

		const px = tx * tile.extent
		const py = ty * tile.extent
		const gridDim = Math.round(Math.sqrt(tile.gridOffsets.length - 1))
		const cellSize = tile.extent / gridDim
		const cx = clamp(Math.floor(px / cellSize), 0, gridDim - 1)
		const cy = clamp(Math.floor(py / cellSize), 0, gridDim - 1)
		const cell = cy * gridDim + cx
		const start = tile.gridOffsets[cell]!
		const end = tile.gridOffsets[cell + 1]!
		const isOwnTile = tile.key === ownTileKey

		for (let entry = start; entry < end; entry++) {
			const idx = tile.gridEntries[entry]!

			if (isOwnTile && idx === ownBuildingIndex) continue

			const o = idx * 4

			if (px < tile.bounds[o]! || px > tile.bounds[o + 2]! || py < tile.bounds[o + 1]! || py > tile.bounds[o + 3]!) {
				continue
			}

			const startVert = tile.ringOffsets[idx]!
			const vertCount = tile.ringOffsets[idx + 1]! - startVert

			if (pointInTileRing(px, py, tile.ringCoords, startVert, vertCount)) {
				return true
			}
		}
	}

	return false
}

interface StreetFacadeCandidate {
	readonly swMx: number
	readonly swMy: number
	readonly nx: number
	readonly ny: number
	readonly distSq: number
}

function findVisibleStreetFacade(params: {
	readonly mx: number
	readonly my: number
	readonly ownTile: BuildingTileOcclusionIndex
	readonly ownBuildingIndex: number
	readonly activeTiles: readonly BuildingTileOcclusionIndex[]
	readonly camX: number
	readonly camY: number
}): StreetFacadeCandidate | null {
	const { mx, my, ownTile, ownBuildingIndex, activeTiles, camX, camY } = params

	if (ownTile.unitMeters <= 0) return null

	const scale = 2 ** ownTile.z
	const px = (mx * scale - ownTile.x) * ownTile.extent
	const py = (my * scale - ownTile.y) * ownTile.extent
	const maxDistUnits = STOREFRONT_MAX_WALL_DIST_M / ownTile.unitMeters
	const maxDistSq = maxDistUnits * maxDistUnits
	const minEdgeUnits = MIN_FACADE_EDGE_M / ownTile.unitMeters
	const outsetUnits = SIDEWALK_OUTSET_M / ownTile.unitMeters
	const startVert = ownTile.ringOffsets[ownBuildingIndex]!
	const vertCount = ownTile.ringOffsets[ownBuildingIndex + 1]! - startVert
	const coords = ownTile.ringCoords

	if (vertCount < MIN_RING_VERTICES) return null

	let best: StreetFacadeCandidate | null = null

	for (let i = 0, j = vertCount - 1; i < vertCount; j = i++) {
		const ax = coords[(startVert + j) * 2]!
		const ay = coords[(startVert + j) * 2 + 1]!
		const bx = coords[(startVert + i) * 2]!
		const by = coords[(startVert + i) * 2 + 1]!
		const abx = bx - ax
		const aby = by - ay
		const lenSq = abx * abx + aby * aby

		if (lenSq < minEdgeUnits * minEdgeUnits) continue

		const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1)
		const footX = ax + abx * t
		const footY = ay + aby * t
		const dSq = (px - footX) ** 2 + (py - footY) ** 2

		if (dSq > maxDistSq || (best && dSq >= best.distSq)) continue

		const len = Math.sqrt(lenSq)
		let nx = -aby / len
		let ny = abx / len

		// Orient the edge normal strictly outward regardless of exterior ring winding.
		const plusInside = pointInTileRing(
			footX + nx * NORMAL_PROBE_UNITS,
			footY + ny * NORMAL_PROBE_UNITS,
			coords,
			startVert,
			vertCount
		)

		const minusInside = pointInTileRing(
			footX - nx * NORMAL_PROBE_UNITS,
			footY - ny * NORMAL_PROBE_UNITS,
			coords,
			startVert,
			vertCount
		)

		if (plusInside && !minusInside) {
			nx = -nx
			ny = -ny
		} else if (plusInside && minusInside) {
			continue
		}

		const swTx = footX + nx * outsetUnits
		const swTy = footY + ny * outsetUnits
		const swMx = (ownTile.x + swTx / ownTile.extent) / scale
		const swMy = (ownTile.y + swTy / ownTile.extent) / scale

		// Reject shared party walls whose outward sidewalk point lands inside a neighboring building.
		if (isInsideOtherBuilding(swMx, swMy, activeTiles, ownTile.key, ownBuildingIndex)) continue

		let camDx = camX - swMx

		if (camDx > ANTIMERIDIAN_HALF_WORLD) {
			camDx -= 1
		} else if (camDx < -ANTIMERIDIAN_HALF_WORLD) {
			camDx += 1
		}

		const camDy = camY - swMy
		const camDist = Math.hypot(camDx, camDy)

		if (camDist <= GEOMETRY_EPSILON) continue

		if (nx * camDx + ny * camDy <= FACADE_CAM_DOT_MIN * camDist) continue

		best = { swMx, swMy, nx, ny, distSq: dSq }
	}

	return best
}

function resolveStreetTextAnchorSide(nx: number, ny: number, bearingDeg: number): StreetTextAnchorSide {
	const bearingRad = bearingDeg * ConversionFactor.DegreesToRadians
	const screenRightX = nx * Math.cos(bearingRad) + ny * Math.sin(bearingRad)

	if (screenRightX >= STREET_SIDE_THRESHOLD) {
		// Street lies to screen-right of the storefront icon, so anchor text on its left edge.
		return "left"
	}

	if (screenRightX <= -STREET_SIDE_THRESHOLD) {
		// Street lies to screen-left of the storefront icon, so anchor text on its right edge.
		return "right"
	}

	return ""
}

/**
 * Resolves whether a pitched POI anchors on a rooftop or moves onto a sidewalk entrance.
 */
export function resolvePitchedPOIAnchor(params: {
	readonly lng: number
	readonly lat: number
	readonly mx: number
	readonly my: number
	readonly roof: ResolvedRoofAnchor
	readonly roofClearanceM: number
	readonly groundClearanceM: number
	readonly zoom: number
	readonly pitchDeg: number
	readonly bearingDeg: number
	readonly camX: number
	readonly camY: number
	readonly camAltM: number
	readonly activeTiles: readonly BuildingTileOcclusionIndex[]
	readonly sceneMaxTopM: number
	readonly pitchExpand: number
	readonly heightScale: number
	readonly scratch: OcclusionRayScratch
}): ResolvedStorefrontAnchor {
	const {
		lng,
		lat,
		mx,
		my,
		roof,
		roofClearanceM,
		groundClearanceM,
		zoom,
		pitchDeg,
		bearingDeg,
		camX,
		camY,
		camAltM,
		activeTiles,
		sceneMaxTopM,
		pitchExpand,
		heightScale,
		scratch,
	} = params

	const sidewalkMode = pitchDeg > STOREFRONT_MIN_PITCH_DEG && zoom >= STOREFRONT_MIN_ZOOM

	if (sidewalkMode && roof.roofM > 0 && roof.ownTileKey != null && roof.ownBuildingIndex >= 0) {
		const ownTile = activeTiles.find((tile) => tile.key === roof.ownTileKey)

		if (ownTile) {
			const facade = findVisibleStreetFacade({
				mx,
				my,
				ownTile,
				ownBuildingIndex: roof.ownBuildingIndex,
				activeTiles,
				camX,
				camY,
			})

			if (facade) {
				const sidewalkOccluded = isPointOccludedByBuildings({
					mx: facade.swMx,
					my: facade.swMy,
					anchorZ: groundClearanceM,
					camX,
					camY,
					camAltM,
					activeTiles,
					sceneMaxTopM,
					pitchExpand,
					heightScale,
					ownTileKey: null,
					ownBuildingIndex: -1,
					scratch,
				})

				if (!sidewalkOccluded) {
					const [swLng, swLat] = mercatorToLngLat(facade.swMx, facade.swMy)

					return {
						lng: swLng,
						lat: swLat,
						heightM: Math.round(groundClearanceM * 10) / 10,
						streetSide: resolveStreetTextAnchorSide(facade.nx, facade.ny, bearingDeg),
						occluded: false,
					}
				}
			}
		}
	}

	const anchorZ = roof.roofM > 0 ? roof.roofM + roofClearanceM : groundClearanceM

	const occluded = isPointOccludedByBuildings({
		mx,
		my,
		anchorZ,
		camX,
		camY,
		camAltM,
		activeTiles,
		sceneMaxTopM,
		pitchExpand,
		heightScale,
		ownTileKey: roof.ownTileKey,
		ownBuildingIndex: roof.ownBuildingIndex,
		scratch,
	})

	return {
		lng,
		lat,
		heightM: roof.roofM > 0 ? Math.round((roof.roofM + roofClearanceM) * 10) / 10 : 0,
		streetSide: "",
		occluded,
	}
}
