// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { DEFAULT_VERTICAL_FOV_DEG } from "@mailwoman/cartographer/look"
import { applyCameraElevation, readCameraElevation } from "@mailwoman/maplibre-scene-controls/sync"
import type { ScreenshotContext } from "@mailwoman/react/map"
import { type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import type { MapInstance } from "react-map-gl/maplibre"

import { useSceneLookStore, useSceneLookValue } from "../../scene/look/bridge.tsx"
import { captureMapPNG, downloadBlob } from "./capture.ts"
import {
	AspectPreset,
	buildScreenshotFilename,
	type CameraReadout,
	CompositionGuide,
	computeCropRect,
	computeOutputDimensions,
	type OutputScale,
} from "./presets.ts"
import { buildSceneRequestFilename, serializeSceneRequestBlob } from "./scene-spec.ts"
import { ScreenshotCard } from "./ScreenshotCard.tsx"
import { ScreenshotOverlay } from "./ScreenshotOverlay.tsx"

const FRAME_PADDING_PX = 24

const ZERO_CAMERA: CameraReadout = { lat: 0, lon: 0, zoom: 0, pitch: 0, bearing: 0, elevationM: 0 }

function readCamera(map: MapInstance): CameraReadout {
	const center = map.getCenter()

	return {
		lat: center.lat,
		lon: center.lng,
		zoom: map.getZoom(),
		pitch: map.getPitch(),
		bearing: map.getBearing(),
		elevationM: readCameraElevation(map),
	}
}

function sameCamera(a: CameraReadout, b: CameraReadout): boolean {
	return (
		a.lat === b.lat &&
		a.lon === b.lon &&
		a.zoom === b.zoom &&
		a.pitch === b.pitch &&
		a.bearing === b.bearing &&
		a.elevationM === b.elevationM
	)
}

function useMapCamera(map: MapInstance | null): CameraReadout {
	const cacheRef = useRef<CameraReadout>(ZERO_CAMERA)

	const subscribe = useCallback(
		(onChange: () => void) => {
			if (!map) return () => undefined

			map.on("move", onChange)
			map.on("zoom", onChange)
			map.on("pitch", onChange)
			map.on("rotate", onChange)

			return () => {
				map.off("move", onChange)
				map.off("zoom", onChange)
				map.off("pitch", onChange)
				map.off("rotate", onChange)
			}
		},
		[map]
	)

	const getSnapshot = useCallback((): CameraReadout => {
		if (!map) return ZERO_CAMERA

		const next = readCamera(map)

		if (!sameCamera(cacheRef.current, next)) {
			cacheRef.current = next
		}

		return cacheRef.current
	}, [map])

	return useSyncExternalStore(subscribe, getSnapshot, () => ZERO_CAMERA)
}

function useMapViewportSize(map: MapInstance | null): { width: number; height: number } {
	const [size, setSize] = useState<{ width: number; height: number }>(() => {
		const container = map?.getContainer()

		if (container) {
			return { width: container.clientWidth, height: container.clientHeight }
		}

		return {
			width: typeof window !== "undefined" ? window.innerWidth : 0,
			height: typeof window !== "undefined" ? window.innerHeight : 0,
		}
	})

	useEffect(() => {
		const container = map?.getContainer()

		const measure = () => {
			const nextWidth = container ? container.clientWidth : window.innerWidth
			const nextHeight = container ? container.clientHeight : window.innerHeight

			setSize((current) =>
				current.width === nextWidth && current.height === nextHeight
					? current
					: { width: nextWidth, height: nextHeight }
			)
		}

		measure()

		if (container && typeof ResizeObserver !== "undefined") {
			const observer = new ResizeObserver(measure)

			observer.observe(container)

			return () => observer.disconnect()
		}

		window.addEventListener("resize", measure)

		return () => window.removeEventListener("resize", measure)
	}, [map])

	return size
}

const selectVerticalFOVDeg = (resolved: {
	readonly config: { readonly atmosphere: { readonly verticalFOVDeg: number } }
}) => resolved.config.atmosphere.verticalFOVDeg

/**
 * Interactive screenshot composition overlay and bottom card wired into `GeocoderPanels.screenshot`.
 */
export function ScreenshotMode({ map, cleanChrome, onCleanChromeChange, onClose }: ScreenshotContext): ReactNode {
	const lookStore = useSceneLookStore()
	const [preset, setPreset] = useState<AspectPreset>(AspectPreset.Widescreen)
	const [guide, setGuide] = useState<CompositionGuide>(CompositionGuide.Thirds)
	const [scale, setScale] = useState<OutputScale>(2)
	const verticalFOVDeg = useSceneLookValue(selectVerticalFOVDeg)
	const [capturing, setCapturing] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const handleVerticalFOVChange = useCallback(
		(nextFOV: number) => {
			lookStore.update({ atmosphere: { verticalFOVDeg: nextFOV } })
			map?.setVerticalFieldOfView(nextFOV)
		},
		[lookStore, map]
	)

	const handleResetVerticalFOV = useCallback(() => {
		handleVerticalFOVChange(DEFAULT_VERTICAL_FOV_DEG)
	}, [handleVerticalFOVChange])

	const handleElevationChange = useCallback(
		(meters: number) => {
			if (!map) return

			applyCameraElevation(map, meters)
		},
		[map]
	)

	const handleResetElevation = useCallback(() => {
		handleElevationChange(0)
	}, [handleElevationChange])

	const camera = useMapCamera(map)
	const viewport = useMapViewportSize(map)
	const crop = computeCropRect(viewport.width, viewport.height, preset, FRAME_PADDING_PX)
	const output = computeOutputDimensions(crop, scale)

	const handleCapture = useCallback(() => {
		if (!map || capturing) return

		setCapturing(true)
		setError(null)

		void captureMapPNG(map, { crop, output })
			.then((blob) => {
				downloadBlob(blob, buildScreenshotFilename(readCamera(map), preset))
			})
			.catch((caught: unknown) => {
				setError(caught instanceof Error ? caught.message : "Failed to capture screenshot.")
			})
			.finally(() => {
				setCapturing(false)
			})
	}, [map, capturing, crop, output, preset])

	const handleExportSceneSpec = useCallback(() => {
		if (!map || crop.width <= 0 || crop.height <= 0) return

		const liveCamera = readCamera(map)
		const aspectRatio = Number((crop.width / crop.height).toFixed(4))

		const blob = serializeSceneRequestBlob({
			schemaVersion: 1,
			lat: liveCamera.lat,
			lon: liveCamera.lon,
			zoom: liveCamera.zoom,
			pitch: liveCamera.pitch,
			bearing: liveCamera.bearing,
			verticalFOVDeg,
			aspectRatio,
			elevationM: liveCamera.elevationM ?? 0,
			viewportHeightPx: viewport.height,
			cropHeightPx: crop.height,
			preset,
			look: lookStore.config,
		})

		downloadBlob(blob, buildSceneRequestFilename(liveCamera, preset))
	}, [map, crop.width, crop.height, viewport.height, verticalFOVDeg, preset, lookStore])

	return (
		<>
			<ScreenshotOverlay
				viewportWidth={viewport.width}
				viewportHeight={viewport.height}
				crop={crop}
				preset={preset}
				guide={guide}
			/>

			<ScreenshotCard
				preset={preset}
				onPresetChange={setPreset}
				guide={guide}
				onGuideChange={setGuide}
				scale={scale}
				onScaleChange={setScale}
				cleanChrome={cleanChrome}
				onCleanChromeChange={onCleanChromeChange}
				verticalFOVDeg={verticalFOVDeg}
				onVerticalFOVChange={handleVerticalFOVChange}
				onResetVerticalFOV={handleResetVerticalFOV}
				elevationM={camera.elevationM ?? 0}
				onElevationChange={handleElevationChange}
				onResetElevation={handleResetElevation}
				camera={camera}
				output={output}
				canCapture={map != null && crop.width > 0 && crop.height > 0}
				capturing={capturing}
				error={error}
				onCapture={handleCapture}
				onExportSceneSpec={handleExportSceneSpec}
				onClose={onClose}
			/>
		</>
	)
}
