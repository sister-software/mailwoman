// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Defers the opaque `land_texture` biome raster until the base geography vector source
 *   has loaded its ocean mask, preventing coastal dilation and `#efede8` ocean padding from
 *   bleeding through transparent continental shelves in `ocean-depth` on initial globe load.
 */

import { LAND_TEXTURE_LAYER_ID, LAND_TEXTURE_OPACITY } from "@mailwoman/cartographer/base/landuse"
import { MailwomanBaseTileSetID } from "@mailwoman/cartographer/base/theme"
import type { MapSourceDataEvent } from "maplibre-gl"

/**
 * Fade-in duration in milliseconds once the base ocean mask is ready.
 */
const LAND_TEXTURE_REVEAL_MS = 200

/**
 * Source-data event payload inspected for the base geography source id.
 */
export type BaseSourceDataEvent = Pick<MapSourceDataEvent, "sourceId">

/**
 * Minimal subset of MapLibre's `Map` used to hide `land_texture` until `ocean-fill` loads.
 */
export interface LandTextureRevealMap {
	getLayer(id: string): unknown
	isSourceLoaded(id: string): boolean
	querySourceFeatures(sourceID: string, parameters?: { sourceLayer?: string }): readonly unknown[]
	setPaintProperty(layerID: string, name: string, value: unknown): unknown
	on(type: "sourcedata", listener: (event: BaseSourceDataEvent) => void): unknown
	on(type: "idle" | "style.load", listener: () => void): unknown
	off(type: "sourcedata", listener: (event: BaseSourceDataEvent) => void): unknown
	off(type: "idle" | "style.load", listener: () => void): unknown
}

/**
 * Reports whether the base source has loaded land or ocean polygons to mask `land_texture`.
 */
export function isBaseOceanMaskReady(map: LandTextureRevealMap): boolean {
	if (!map.getLayer(LAND_TEXTURE_LAYER_ID)) return false

	if (!map.isSourceLoaded(MailwomanBaseTileSetID)) return false

	return (
		map.querySourceFeatures(MailwomanBaseTileSetID, { sourceLayer: "water" }).length > 0 ||
		map.querySourceFeatures(MailwomanBaseTileSetID, { sourceLayer: "earth" }).length > 0
	)
}

/**
 * Attaches listeners that keep `land_texture` hidden until the base geography vector source
 * loads its ocean mask, then fades the biome raster in over `LAND_TEXTURE_REVEAL_MS`.
 */
export function attachLandTextureReveal(map: LandTextureRevealMap): () => void {
	let revealed = false

	const tryReveal = (): void => {
		if (revealed || !isBaseOceanMaskReady(map)) return

		revealed = true

		map.setPaintProperty(LAND_TEXTURE_LAYER_ID, "raster-opacity-transition", {
			duration: LAND_TEXTURE_REVEAL_MS,
			delay: 0,
		})

		map.setPaintProperty(LAND_TEXTURE_LAYER_ID, "raster-opacity", LAND_TEXTURE_OPACITY)
	}

	const onSourceData = (event: BaseSourceDataEvent): void => {
		if (event.sourceId === MailwomanBaseTileSetID) {
			tryReveal()
		}
	}

	const onStyleLoad = (): void => {
		revealed = false

		if (map.getLayer(LAND_TEXTURE_LAYER_ID)) {
			map.setPaintProperty(LAND_TEXTURE_LAYER_ID, "raster-opacity", 0)
		}

		tryReveal()
	}

	map.on("sourcedata", onSourceData)
	map.on("idle", tryReveal)
	map.on("style.load", onStyleLoad)
	tryReveal()

	return () => {
		map.off("sourcedata", onSourceData)
		map.off("idle", tryReveal)
		map.off("style.load", onStyleLoad)
	}
}
