// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Defers the opaque `land_texture` biome raster until the base geography vector source
 *   has loaded its ocean mask, preventing coastal dilation and `#efede8` ocean padding from
 *   bleeding through transparent continental shelves in `ocean-depth` on initial globe load.
 *
 *   Also houses the declarative reactive rule synchronizing `NatureLandcover` crossfade
 *   opacity whenever the `biome-texture` (`land_texture`) layer hides or shows.
 */

import { LAND_TEXTURE_LAYER_ID, LAND_TEXTURE_OPACITY } from "@mailwoman/cartographer/base/landuse"
import { MailwomanBaseTileSetID } from "@mailwoman/cartographer/base/theme"
import {
	NATURE_LANDCOVER_CROSSFADE_OPACITY,
	NATURE_LANDCOVER_DEFAULT_OPACITY,
	NATURE_LANDCOVER_Z11_CROSSFADE_OPACITY,
	NATURE_LANDCOVER_Z11_DEFAULT_OPACITY,
	NatureLandcoverLayer,
	NatureLandcoverZ11Layer,
} from "@mailwoman/cartographer/base/trees"
import type { MapSourceDataEvent } from "maplibre-gl"

import { getRuntimeStyleCoordinator, type RuntimeStyleMap } from "./runtime-style-coordinator.ts"

/**
 * Fade-in duration in milliseconds once the base ocean mask is ready.
 */
const LAND_TEXTURE_REVEAL_MS = 200

const LAND_TEXTURE_REVEAL_OWNER = "land-texture-reveal"
const BIOME_CROSSFADE_RULE_OWNER = "biome-texture-crossfade"

/**
 * Source-data event payload inspected for the base geography source id.
 */
export type BaseSourceDataEvent = Pick<MapSourceDataEvent, "sourceId">

/**
 * Minimal subset of MapLibre's `Map` used to hide `land_texture` until `ocean-fill` loads.
 */
export interface LandTextureRevealMap extends RuntimeStyleMap {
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
 *
 * Claims only `("land_texture", "raster-opacity")` and `("land_texture", "raster-opacity-transition")`
 * on {@linkcode RuntimeStyleCoordinator}, leaving brightness, contrast, saturation,
 * and hue-rotate free for lighting-coupled surface palette bindings.
 */
export function attachLandTextureReveal(map: LandTextureRevealMap): () => void {
	const coordinator = getRuntimeStyleCoordinator(map)
	coordinator.claimPaintProperty(LAND_TEXTURE_REVEAL_OWNER, LAND_TEXTURE_LAYER_ID, "raster-opacity")
	coordinator.claimPaintProperty(LAND_TEXTURE_REVEAL_OWNER, LAND_TEXTURE_LAYER_ID, "raster-opacity-transition")

	let revealed = false

	const tryReveal = (): void => {
		if (revealed || !isBaseOceanMaskReady(map)) return

		revealed = true

		coordinator.setClaimedPaintProperty(
			LAND_TEXTURE_REVEAL_OWNER,
			LAND_TEXTURE_LAYER_ID,
			"raster-opacity",
			LAND_TEXTURE_OPACITY,
			{ duration: LAND_TEXTURE_REVEAL_MS, delay: 0 }
		)
	}

	const onSourceData = (event: BaseSourceDataEvent): void => {
		if (event.sourceId === MailwomanBaseTileSetID) {
			tryReveal()
		}
	}

	const onStyleLoad = (): void => {
		revealed = false

		if (map.getLayer(LAND_TEXTURE_LAYER_ID)) {
			coordinator.setClaimedPaintProperty(LAND_TEXTURE_REVEAL_OWNER, LAND_TEXTURE_LAYER_ID, "raster-opacity", 0)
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
		coordinator.releaseOwner(LAND_TEXTURE_REVEAL_OWNER)
	}
}

/**
 * Registers the declarative reactive rule linking `land_texture` visibility to
 * `NatureLandcoverZ11Layer` / `NatureLandcoverLayer` crossfade opacity.
 *
 * When `biome-texture` turns off, vector landcover expands down to z7.5 so land never goes blank.
 * When `biome-texture` turns back on, vector landcover restores its z10–z11.2 crossfade.
 */
export function attachBiomeTextureCrossfadeRule(map: RuntimeStyleMap): () => void {
	const coordinator = getRuntimeStyleCoordinator(map)

	const syncCrossfade = (biomeTextureVisible: boolean): void => {
		if (map.getLayer(NatureLandcoverZ11Layer.id)) {
			coordinator.setClaimedPaintProperty(
				BIOME_CROSSFADE_RULE_OWNER,
				NatureLandcoverZ11Layer.id,
				"fill-opacity",
				biomeTextureVisible ? NATURE_LANDCOVER_Z11_CROSSFADE_OPACITY : NATURE_LANDCOVER_Z11_DEFAULT_OPACITY
			)

			return
		}

		if (map.getLayer(NatureLandcoverLayer.id)) {
			coordinator.setClaimedPaintProperty(
				BIOME_CROSSFADE_RULE_OWNER,
				NatureLandcoverLayer.id,
				"fill-opacity",
				biomeTextureVisible ? NATURE_LANDCOVER_CROSSFADE_OPACITY : NATURE_LANDCOVER_DEFAULT_OPACITY
			)
		}
	}

	const unsubscribeVisibility = coordinator.onVisibilityChange(LAND_TEXTURE_LAYER_ID, syncCrossfade)

	const onStyleLoad = (): void => {
		if (!map.getLayer(LAND_TEXTURE_LAYER_ID)) return

		syncCrossfade(coordinator.getEffectiveVisibility(LAND_TEXTURE_LAYER_ID))
	}

	map.on?.("style.load", onStyleLoad)

	return () => {
		unsubscribeVisibility()
		map.off?.("style.load", onStyleLoad)
		coordinator.releaseOwner(BIOME_CROSSFADE_RULE_OWNER)
	}
}
