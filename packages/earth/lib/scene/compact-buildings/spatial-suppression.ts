// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Whole-assembly Mercator spatial suppression for `MWB2` compact building tiles.
 *
 * Tests building centroids against exact landmark circles and polygons in `[0, 1]` Mercator
 * coordinates so suppressed buildings omit all walls, roofs, domes, and shadows atomically.
 */

/**
 * A closed Mercator-space suppression shape (exact circle or polygon in `[0, 1]` coordinates).
 */
export type SpatialSuppressionShape =
	| {
			readonly kind: "circle"
			readonly centerMercX: number
			readonly centerMercY: number
			readonly radiusMerc: number
			readonly bounds: readonly [minX: number, minY: number, maxX: number, maxY: number]
	  }
	| {
			readonly kind: "polygon"
			readonly ring: ReadonlyArray<readonly [number, number]>
			readonly bounds: readonly [minX: number, minY: number, maxX: number, maxY: number]
	  }

interface SpatialSuppressionRecord {
	readonly assemblyID: number
	readonly recordIndex: number
	readonly centroidX: number
	readonly centroidY: number
}

function mercatorBoundsOverlap(
	a: readonly [number, number, number, number],
	b: readonly [number, number, number, number]
): boolean {
	return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
}

function pointInMercatorPolygon(x: number, y: number, ring: ReadonlyArray<readonly [number, number]>): boolean {
	let inside = false

	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i]!
		const [xj, yj] = ring[j]!

		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
			inside = !inside
		}
	}

	return inside
}

function pointInSuppressionShape(x: number, y: number, shape: SpatialSuppressionShape): boolean {
	const [minX, minY, maxX, maxY] = shape.bounds

	if (x < minX || x > maxX || y < minY || y > maxY) return false

	if (shape.kind === "circle") {
		const dx = x - shape.centerMercX
		const dy = y - shape.centerMercY

		return dx * dx + dy * dy <= shape.radiusMerc * shape.radiusMerc
	}

	return pointInMercatorPolygon(x, y, shape.ring)
}

/**
 * Computes `[minX, minY, maxX, maxY]` in `[0, 1]` Mercator space for tile `(z, x, y)`.
 */
export function compactTileMercatorBounds(z: number, x: number, y: number): readonly [number, number, number, number] {
	const span = 1 / 2 ** z
	const minX = x * span
	const minY = y * span

	return [minX, minY, minX + span, minY + span]
}

/**
 * Whether tile `(z, x, y)` overlaps any Mercator bounding box in `boundsList`.
 */
export function tileOverlapsMercatorBounds(
	z: number,
	x: number,
	y: number,
	boundsList: ReadonlyArray<readonly [number, number, number, number]>
): boolean {
	if (!boundsList.length) return false
	const tileBounds = compactTileMercatorBounds(z, x, y)

	return boundsList.some((bounds) => mercatorBoundsOverlap(tileBounds, bounds))
}

/**
 * Serializes a single suppression shape into a deterministic change-detection key.
 */
export function spatialSuppressionShapeKey(shape: SpatialSuppressionShape): string {
	return `${shape.kind}:${shape.bounds.map((v) => v.toFixed(7)).join(",")}`
}

/**
 * Serializes active suppression shapes into a deterministic, order-independent key.
 */
export function spatialSuppressionKey(shapes: readonly SpatialSuppressionShape[]): string {
	return shapes.map(spatialSuppressionShapeKey).toSorted().join("|")
}

/**
 * Omits entire building assemblies whose centroid falls inside any active spatial shape.
 */
export function filterSpatiallySuppressedRecords<T extends SpatialSuppressionRecord>(
	records: T[],
	zoom: number,
	tileX: number,
	tileY: number,
	tileExtent: number,
	shapes: readonly SpatialSuppressionShape[]
): T[] {
	if (!shapes.length || !records.length) return records

	const tileBounds = compactTileMercatorBounds(zoom, tileX, tileY)
	const activeShapes = shapes.filter((shape) => mercatorBoundsOverlap(tileBounds, shape.bounds))

	if (!activeShapes.length) return records

	const span = tileBounds[2] - tileBounds[0]
	const hitAssemblies = new Set<number>()
	const hitStandaloneIndices = new Set<number>()

	for (const rec of records) {
		const cx = tileBounds[0] + (rec.centroidX / tileExtent) * span
		const cy = tileBounds[1] + (rec.centroidY / tileExtent) * span

		if (activeShapes.some((shape) => pointInSuppressionShape(cx, cy, shape))) {
			if (rec.assemblyID !== 0) {
				hitAssemblies.add(rec.assemblyID)
			} else {
				hitStandaloneIndices.add(rec.recordIndex)
			}
		}
	}

	if (!hitAssemblies.size && !hitStandaloneIndices.size) return records

	return records.filter((rec) => !hitAssemblies.has(rec.assemblyID) && !hitStandaloneIndices.has(rec.recordIndex))
}

/**
 * Filters parsed `MWB2` records by suppressed assembly IDs and whole-assembly spatial shapes.
 */
export function filterCompactTileRecords<T extends SpatialSuppressionRecord>(
	allRecords: T[],
	zoom: number,
	tileY: number,
	tileExtent: number,
	options?: {
		readonly tileX?: number
		readonly suppressedAssemblyIDs?: ReadonlySet<number>
		readonly suppressedShapes?: readonly SpatialSuppressionShape[]
	}
): T[] {
	const suppressed = options?.suppressedAssemblyIDs
	const byAssembly = suppressed?.size ? allRecords.filter((rec) => !suppressed.has(rec.assemblyID)) : allRecords

	if (!options?.suppressedShapes?.length || options.tileX == null) return byAssembly

	return filterSpatiallySuppressedRecords(byAssembly, zoom, options.tileX, tileY, tileExtent, options.suppressedShapes)
}

/**
 * Mutable landmark suppression state held by `CompactBuildingsLayer`.
 */
export interface CompactSuppressionState {
	watchAssemblyIDs: ReadonlySet<number>
	suppressedAssemblyIDs: ReadonlySet<number>
	watchBounds: ReadonlyArray<readonly [number, number, number, number]>
	mwc1WatchBounds: ReadonlyArray<readonly [number, number, number, number]>
	suppressedShapes: readonly SpatialSuppressionShape[]
	shapesKey: string
}

/**
 * Creates an empty {@link CompactSuppressionState}.
 */
export function createCompactSuppressionState(): CompactSuppressionState {
	return {
		watchAssemblyIDs: new Set(),
		suppressedAssemblyIDs: new Set(),
		watchBounds: [],
		mwc1WatchBounds: [],
		suppressedShapes: [],
		shapesKey: "",
	}
}

/**
 * Builds `decodeBuildingTile` suppression options for tile `tileX`, or `undefined` when inactive.
 */
export function compactDecodeSuppressionOptions(state: CompactSuppressionState, tileX: number) {
	if (!state.suppressedAssemblyIDs.size && !state.suppressedShapes.length) return undefined

	return {
		tileX,
		suppressedAssemblyIDs: state.suppressedAssemblyIDs,
		suppressedShapes: state.suppressedShapes,
	}
}

/**
 * Whether tile `(z, x, y)` should retain raw `MWB2` bytes for suppression updates.
 *
 * `mwc1WatchBounds` applies strictly at `detailZoom` (`14`).
 */
export function shouldRetainCompactTileForSuppression(
	state: CompactSuppressionState,
	z: number,
	x: number,
	y: number,
	assemblyIDs: ReadonlySet<number>,
	detailZoom = 14
): boolean {
	if (state.watchAssemblyIDs.size && [...assemblyIDs].some((id) => state.watchAssemblyIDs.has(id))) {
		return true
	}

	if (tileOverlapsMercatorBounds(z, x, y, state.watchBounds)) {
		return true
	}

	return z === detailZoom && tileOverlapsMercatorBounds(z, x, y, state.mwc1WatchBounds)
}
