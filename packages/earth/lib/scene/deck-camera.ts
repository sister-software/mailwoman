// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Synchronizes `@deck.gl/mapbox` with MapLibre v6 camera elevation and vertical FOV.
 *
 * `@deck.gl/mapbox` 9.4 reads `map.transform.elevation` only with active terrain.
 * It also omits `map.getVerticalFieldOfView()`.
 *
 * Without this view, interleaved 3D meshes float at the camera elevation above sea level.
 */

import { MapView, type MapViewProps, type MapViewState, type WebMercatorViewport } from "@deck.gl/core"

/**
 * View identifier `@deck.gl/mapbox` assigns to the map-synchronized interleaved view.
 */
const DECK_MAPBOX_VIEW_ID = "mapbox"

/**
 * Minimal MapLibre camera surface read during deck.gl viewport construction.
 */
interface DeckCameraMap {
	getCenterElevation?: () => number
	getVerticalFieldOfView?: () => number
	_camera?: {
		projectedCamera?: {
			elevation?: number
		}
	}
}

/**
 * Reads MapLibre's active rendered camera target elevation in meters above sea level.
 */
function readRenderedCameraElevation(map: DeckCameraMap): number {
	if (typeof map.getCenterElevation === "function") {
		const elevation = map.getCenterElevation()

		if (Number.isFinite(elevation)) return elevation
	}

	const fallback = map._camera?.projectedCamera?.elevation

	return typeof fallback === "number" && Number.isFinite(fallback) ? fallback : 0
}

/**
 * Reads MapLibre's vertical field of view in degrees when available and positive.
 */
function readVerticalFieldOfView(map: DeckCameraMap): number | undefined {
	if (typeof map.getVerticalFieldOfView !== "function") return undefined

	const fovy = map.getVerticalFieldOfView()

	return Number.isFinite(fovy) && fovy > 0 ? fovy : undefined
}

/**
 * `MapView` bound to a MapLibre map so deck.gl inherits camera elevation and vertical FOV.
 */
export class MapLibreSyncedMapView extends MapView {
	readonly #map: DeckCameraMap

	constructor(map: DeckCameraMap, props: MapViewProps = {}) {
		super({ id: DECK_MAPBOX_VIEW_ID, ...props })
		this.#map = map
	}

	override filterViewState(viewState: MapViewState): MapViewState {
		const base = super.filterViewState(viewState)

		return {
			...base,
			position: [0, 0, readRenderedCameraElevation(this.#map)],
		}
	}

	override makeViewport({
		width,
		height,
		viewState,
	}: {
		width: number
		height: number
		viewState: MapViewState
	}): WebMercatorViewport | null {
		const fovy = readVerticalFieldOfView(this.#map)
		const target = fovy == null || fovy === this.props.fovy ? this : this.clone({ fovy })

		return MapView.prototype.makeViewport.call(target, { width, height, viewState }) as WebMercatorViewport | null
	}

	override clone(newProps: Partial<MapViewProps>): this {
		return new MapLibreSyncedMapView(this.#map, { ...this.props, ...newProps }) as this
	}
}
