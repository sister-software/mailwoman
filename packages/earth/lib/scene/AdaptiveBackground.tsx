// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<AdaptiveBackground>` updates the style's `background` layer color when the map settles to
 *   match the viewport's dominant surface (land cream, coastal shelf blue, or deep ocean blue).
 */

import { MailwomanBaseTileSetID } from "@mailwoman/cartographer/base/theme"
import type { Map as MapLibreMap, MapSourceDataEvent } from "maplibre-gl"
import type React from "react"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { ADAPTIVE_BACKGROUND_MIN_ZOOM, chooseAdaptiveBackgroundColor } from "./adaptive-background.ts"
import { attachBiomeTextureCrossfadeRule, attachLandTextureReveal } from "./land-texture-reveal.ts"
import { getRuntimeStyleCoordinator } from "./runtime-style-coordinator.ts"

const ADAPTIVE_BACKGROUND_OWNER = "adaptive-background"

const BACKGROUND_LAYER_ID = "background"
const EARTH_LAYER_ID = "earth"
const OCEAN_FILL_LAYER_ID = `${MailwomanBaseTileSetID}/ocean-fill`
const INLAND_WATER_LAYER_ID = "water"
const SAMPLE_GRID_AXIS = 3
const SAMPLE_MARGIN_RATIO = 0.15
const TRANSITION_DURATION_MS = 300

function sampleViewportBackground(map: MapLibreMap): string {
	const zoom = map.getZoom()

	if (zoom < ADAPTIVE_BACKGROUND_MIN_ZOOM) {
		return chooseAdaptiveBackgroundColor({ zoom, landHits: 0, oceanHits: 0, inlandWaterHits: 0 })
	}

	const queryLayers = [EARTH_LAYER_ID, OCEAN_FILL_LAYER_ID, INLAND_WATER_LAYER_ID].filter((id) => map.getLayer(id))

	if (!queryLayers.length) {
		return chooseAdaptiveBackgroundColor({ zoom, landHits: 0, oceanHits: 0, inlandWaterHits: 0 })
	}

	const canvas = map.getCanvas()
	const width = canvas.clientWidth || canvas.width
	const height = canvas.clientHeight || canvas.height

	if (width <= 0 || height <= 0) {
		return chooseAdaptiveBackgroundColor({ zoom, landHits: 0, oceanHits: 0, inlandWaterHits: 0 })
	}

	let landHits = 0
	let oceanHits = 0
	let inlandWaterHits = 0

	for (let gy = 0; gy < SAMPLE_GRID_AXIS; gy++) {
		const y = height * (SAMPLE_MARGIN_RATIO + ((1 - 2 * SAMPLE_MARGIN_RATIO) * gy) / (SAMPLE_GRID_AXIS - 1))

		for (let gx = 0; gx < SAMPLE_GRID_AXIS; gx++) {
			const x = width * (SAMPLE_MARGIN_RATIO + ((1 - 2 * SAMPLE_MARGIN_RATIO) * gx) / (SAMPLE_GRID_AXIS - 1))
			const features = map.queryRenderedFeatures([x, y], { layers: queryLayers })

			// `queryRenderedFeatures` returns topmost layer first: ocean/inland water draws over `earth`.
			const topLayerID = features[0]?.layer?.id

			if (topLayerID === OCEAN_FILL_LAYER_ID) {
				oceanHits++
			} else if (topLayerID === INLAND_WATER_LAYER_ID) {
				inlandWaterHits++
			} else if (topLayerID === EARTH_LAYER_ID) {
				landHits++
			}
		}
	}

	return chooseAdaptiveBackgroundColor({ zoom, landHits, oceanHits, inlandWaterHits })
}

/**
 * Keeps MapLibre's unloaded-tile background color aligned with whether the viewport shows land or ocean.
 */
export const AdaptiveBackground: React.FC = () => {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		const coordinator = getRuntimeStyleCoordinator(map)
		coordinator.claimPaintProperty(ADAPTIVE_BACKGROUND_OWNER, BACKGROUND_LAYER_ID, "background-color")
		coordinator.claimPaintProperty(ADAPTIVE_BACKGROUND_OWNER, BACKGROUND_LAYER_ID, "background-color-transition")

		let frame = 0
		let lastColor: string | null = null
		let lastSampleKey = ""
		let baseSourceRevision = 0
		let transitionApplied = false

		const update = (): void => {
			frame = 0

			if (!map.getLayer(BACKGROUND_LAYER_ID)) return

			const center = map.getCenter()
			const sampleKey = `${baseSourceRevision}:${center.lng.toFixed(4)},${center.lat.toFixed(4)},${map.getZoom().toFixed(2)},${map.getPitch().toFixed(1)},${map.getBearing().toFixed(1)}`

			if (sampleKey === lastSampleKey) return
			lastSampleKey = sampleKey

			const nextColor = sampleViewportBackground(map)

			if (nextColor === lastColor) return

			coordinator.setClaimedPaintProperty(
				ADAPTIVE_BACKGROUND_OWNER,
				BACKGROUND_LAYER_ID,
				"background-color",
				nextColor,
				!transitionApplied ? { duration: TRANSITION_DURATION_MS, delay: 0 } : undefined
			)

			transitionApplied = true
			lastColor = nextColor
		}

		const schedule = (): void => {
			if (frame) return
			frame = requestAnimationFrame(update)
		}

		const onSourceData = (event: MapSourceDataEvent): void => {
			if (event.sourceId === MailwomanBaseTileSetID && (event.isSourceLoaded || event.tile != null)) {
				baseSourceRevision++
			}
		}

		const onStyleLoad = (): void => {
			lastColor = null
			lastSampleKey = ""
			transitionApplied = false
			schedule()
		}

		const detachLandTexture = attachLandTextureReveal(map)
		const detachBiomeCrossfade = attachBiomeTextureCrossfadeRule(map)

		map.on("idle", schedule)
		map.on("sourcedata", onSourceData)
		map.on("style.load", onStyleLoad)
		schedule()

		return () => {
			cancelAnimationFrame(frame)
			detachBiomeCrossfade()
			detachLandTexture()
			coordinator.releaseOwner(ADAPTIVE_BACKGROUND_OWNER)
			map.off("idle", schedule)
			map.off("sourcedata", onSourceData)
			map.off("style.load", onStyleLoad)
		}
	}, [map])

	return null
}
