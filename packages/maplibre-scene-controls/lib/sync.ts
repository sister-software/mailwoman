// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure, CSS-free imperative MapLibre synchronization binders for solar lighting,
 * hillshade, sky, and vertical camera FOV.
 *
 * Host apps (such as Mailwoman Earth) can import `@mailwoman/maplibre-scene-controls/sync`
 * inside `<MapCanvas>` without bundling DOM panel builders or stylesheets.
 */

import { LookTemporalMode, type ResolvedSceneLook, type SceneLookStore } from "@mailwoman/cartographer/look"

const MINUTES_PER_DAY = 1440
const TIMELAPSE_MINUTES_PER_SECOND = 90
const MAX_CAMERA_ELEVATION_METERS = 600
const GROUND_ELEVATION_EPSILON_METERS = 0.5
const ZOOM_SWEEP_START = 13
const ZOOM_SWEEP_END = 17.5
const ZOOM_SWEEP_PERIOD_MS = 6000
const PITCH_SWEEP_START = 0
const PITCH_SWEEP_END = 78
const PITCH_SWEEP_PERIOD_MS = 4000

/**
 * Formats a UTC date string and minute offset into a `Date`.
 */
export function buildUTCDate(dateStr: string, minutes: number): Date {
	const wrapped = ((Math.round(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
	const hours = Math.floor(wrapped / 60)
	const mins = wrapped % 60

	return new Date(`${dateStr}T${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:00Z`)
}

/**
 * Map events observed by scene-control sync binders and timeline playheads.
 *
 * @public
 */
export type SceneControlMapEvent = "move" | "mousedown" | "touchstart" | "wheel" | "style.load"

/**
 * Minimal MapLibre `Map` surface read and mutated by scene controls.
 *
 * Uses structural typing so controls work across MapLibre GL JS v4, v5,
 * and v6 without tight version coupling.
 *
 * @public
 */
export interface SceneControlMap {
	getCenter(): { lng: number; lat: number }
	getZoom(): number
	getPitch(): number
	getBearing(): number
	getStyle(): { layers?: ReadonlyArray<{ id: string; type: string; paint?: unknown }> } | undefined
	getLayer(id: string): unknown
	getPaintProperty?(layerID: string, name: string): unknown
	setPaintProperty(layerID: string, name: string, value: unknown): unknown
	setLayoutProperty?(layerID: string, name: string, value: unknown): unknown
	setLayerZoomRange?(layerID: string, minzoom: number, maxzoom: number): unknown
	setLight?(light: {
		anchor?: "map" | "viewport"
		color?: string
		intensity?: number
		position?: [number, number, number]
	}): unknown
	setSky?(sky: Record<string, unknown>): unknown
	setVerticalFieldOfView?(fovDeg: number): unknown
	getVerticalFieldOfView?(): number
	getCenterElevation?(): number
	setCenterElevation?(elevation: number): unknown
	getCenterClampedToGround?(): boolean
	setCenterClampedToGround?(clamped: boolean): void
	jumpTo?(options: {
		zoom?: number
		pitch?: number
		bearing?: number
		center?: [number, number]
		elevation?: number
	}): unknown
	triggerRepaint(): void
	on(event: SceneControlMapEvent, listener: () => void): unknown
	off(event: SceneControlMapEvent, listener: () => void): unknown
}

/**
 * Disposable handle returned by headless MapLibre sync binders.
 *
 * @public
 */
export interface SceneSyncHandle {
	dispose(): void
}

/**
 * Continuous solar timelapse playback state that survives panel close and reopen.
 *
 * @public
 */
export interface TemporalPlaybackController {
	isPlaying(): boolean
	getMinutes(): number
	start(dateStr: string, startMinutes: number): void
	stop(): void
	subscribe(listener: (playing: boolean, minutes: number) => void): () => void
	dispose(): void
}

/**
 * Active camera sweep axis for transitions preview playback.
 *
 * @public
 */
export type TransitionsSweepMode = "zoom" | "pitch"

/**
 * Continuous zoom or pitch sweep playback state that survives panel close and reopen.
 *
 * @public
 */
export interface TransitionsSweepController {
	getMode(): TransitionsSweepMode | null
	start(mode: TransitionsSweepMode): void
	stop(): void
	toggle(mode: TransitionsSweepMode): void
	subscribe(listener: (mode: TransitionsSweepMode | null) => void): () => void
	dispose(): void
}

/**
 * Shortest valid MapLibre `"interpolate"` expression: `[op, curve, input, stopIn, stopOut]`.
 */
const MIN_INTERPOLATE_EXPRESSION_LENGTH = 5

/**
 * Shortest valid MapLibre `"step"` expression: `[op, input, defaultOut]`.
 */
const MIN_STEP_EXPRESSION_LENGTH = 3

/**
 * Scales a `hillshade-exaggeration` scalar or MapLibre expression by `weight` in `[0, 1]`.
 *
 * MapLibre permits `["zoom"]` only as the input to a top-level `"interpolate"` or `"step"`
 * expression, so output stops are scaled in place rather than wrapped in `["*", ...]`.
 */
function scaleHillshadeExaggeration(base: unknown, weight: number): unknown {
	if (typeof base === "number") {
		return Math.max(0, Math.min(1, base * weight))
	}

	if (!Array.isArray(base) || !base.length) return base

	const op = base[0]

	if (op === "interpolate" && base.length >= MIN_INTERPOLATE_EXPRESSION_LENGTH) {
		const out: unknown[] = [base[0], base[1], base[2]]

		for (let i = 3; i < base.length; i += 2) {
			out.push(base[i])

			if (i + 1 < base.length) {
				out.push(scaleHillshadeExaggeration(base[i + 1], weight))
			}
		}

		return out
	}

	if (op === "step" && base.length >= MIN_STEP_EXPRESSION_LENGTH) {
		const out: unknown[] = [base[0], base[1], scaleHillshadeExaggeration(base[2], weight)]

		for (let i = 3; i < base.length; i += 2) {
			out.push(base[i])

			if (i + 1 < base.length) {
				out.push(scaleHillshadeExaggeration(base[i + 1], weight))
			}
		}

		return out
	}

	return ["*", base, weight]
}

/**
 * Applies resolved solar angles to MapLibre's directional light and any
 * hillshade layers in the active style.
 *
 * Handles both `"multidirectional"` (3-element arrays, e.g. `HillsLayer`)
 * and scalar (`"combined"` / `"standard"`, e.g. `HillsSlopeLayer`) hillshade layers
 * while clamping altitude to MapLibre's `[0, 90]` domain.
 *
 * @public
 */
export function applySolarToMapLibre(
	map: SceneControlMap,
	resolved: ResolvedSceneLook,
	baselineExaggeration: Map<string, unknown>
): void {
	const { solar, config } = resolved

	if (typeof map.setLight === "function") {
		map.setLight({
			anchor: "map",
			color: config.lighting.keyColor,
			intensity: Math.max(0.05, config.lighting.keyIntensity * (0.2 + 0.8 * solar.hillshadeWeight)),
			position: [...solar.mapLibreLightPosition],
		})
	}

	const layers = map.getStyle()?.layers

	if (!layers) return

	const az = solar.azimuthDeg
	const alt = solar.hillshadeAltitudeDeg

	for (const layer of layers) {
		if (layer.type !== "hillshade") continue

		const paint = layer.paint && typeof layer.paint === "object" ? (layer.paint as Record<string, unknown>) : undefined

		const method = paint?.["hillshade-method"]

		if (method === "multidirectional") {
			map.setPaintProperty(layer.id, "hillshade-illumination-direction", [az, (az + 315) % 360, (az + 65) % 360])
			map.setPaintProperty(layer.id, "hillshade-illumination-altitude", [alt, alt, alt])
		} else {
			map.setPaintProperty(layer.id, "hillshade-illumination-direction", az)
			map.setPaintProperty(layer.id, "hillshade-illumination-altitude", alt)
		}

		if (!baselineExaggeration.has(layer.id)) {
			const existing =
				typeof map.getPaintProperty === "function"
					? map.getPaintProperty(layer.id, "hillshade-exaggeration")
					: paint?.["hillshade-exaggeration"]

			baselineExaggeration.set(layer.id, existing ?? 0.5)
		}

		const baseExag = baselineExaggeration.get(layer.id)

		if (typeof baseExag === "number" || Array.isArray(baseExag)) {
			map.setPaintProperty(
				layer.id,
				"hillshade-exaggeration",
				scaleHillshadeExaggeration(baseExag, solar.hillshadeWeight)
			)
		}
	}
}

/**
 * Applies `LookConfig.atmosphere` to MapLibre's `sky` and vertical camera FOV
 * while preserving `atmosphere-blend` so globe-to-terrain sky transitions remain intact.
 *
 * @public
 */
export function applyAtmosphereToMapLibre(map: SceneControlMap, resolved: ResolvedSceneLook): void {
	const atmo = resolved.config.atmosphere

	if (typeof map.setSky === "function") {
		const skySpec: Record<string, unknown> = {
			"sky-color": atmo.skyColor,
			"horizon-color": atmo.horizonColor,
			"fog-color": atmo.fogColor,
			"sky-horizon-blend": atmo.skyHorizonBlend,
			"horizon-fog-blend": atmo.horizonFogBlend,
			"fog-ground-blend": atmo.fogGroundBlend,
		}

		if (atmo.atmosphereBlend != null) {
			skySpec["atmosphere-blend"] = atmo.atmosphereBlend
		}

		map.setSky(skySpec)
	}

	if (typeof map.setVerticalFieldOfView === "function") {
		map.setVerticalFieldOfView(atmo.verticalFOVDeg)
	}
}

/**
 * Applies a target camera center elevation in meters using MapLibre v6's call order.
 *
 * Unclamps the center from ground before lifting above 0 m, and re-clamps before zeroing.
 *
 * @public
 */
export function applyCameraElevation(map: SceneControlMap, elevationMeters: number): void {
	const clamped = Math.max(0, Math.min(MAX_CAMERA_ELEVATION_METERS, elevationMeters))

	if (clamped > GROUND_ELEVATION_EPSILON_METERS) {
		map.setCenterClampedToGround?.(false)
		map.setCenterElevation?.(clamped)
	} else {
		map.setCenterClampedToGround?.(true)
		map.setCenterElevation?.(0)
	}

	map.triggerRepaint()
}

/**
 * Reads the active aerial camera elevation in meters, returning `0` while clamped to ground.
 *
 * @public
 */
export function readCameraElevation(map: SceneControlMap): number {
	if (map.getCenterClampedToGround?.() !== false) return 0

	const value = map.getCenterElevation?.() ?? 0

	return Number.isFinite(value) ? Math.max(0, value) : 0
}

/**
 * Synchronizes MapLibre directional lighting, hillshade layers, and center coordinates.
 *
 * Leaves initial `GuideMapLight` untouched until look state changes.
 * Clears cached hillshade baselines on `style.load`.
 *
 * @public
 */
export function attachTemporalSync(map: SceneControlMap, store: SceneLookStore): SceneSyncHandle {
	const baselineExaggeration = new Map<string, unknown>()
	let hasAppliedLook = false
	let moveRAF: number | null = null

	const center = map.getCenter()
	store.setCenter(center.lat, center.lng)

	const unsubscribe = store.subscribe((resolved) => {
		hasAppliedLook = true
		applySolarToMapLibre(map, resolved, baselineExaggeration)
		map.triggerRepaint()
	})

	const onMove = () => {
		if (moveRAF != null) return

		moveRAF = requestAnimationFrame(() => {
			moveRAF = null
			const nextCenter = map.getCenter()
			store.setCenter(nextCenter.lat, nextCenter.lng)
		})
	}

	const onStyleLoad = () => {
		baselineExaggeration.clear()

		if (hasAppliedLook) {
			applySolarToMapLibre(map, store.resolved, baselineExaggeration)
			map.triggerRepaint()
		}
	}

	map.on("move", onMove)
	map.on("style.load", onStyleLoad)

	return {
		dispose() {
			if (moveRAF != null) {
				cancelAnimationFrame(moveRAF)
				moveRAF = null
			}

			map.off("move", onMove)
			map.off("style.load", onStyleLoad)
			unsubscribe()
			baselineExaggeration.clear()
		},
	}
}

/**
 * Synchronizes MapLibre `sky` and vertical camera FOV with `store`.
 *
 * Leaves initial style values untouched until look state changes.
 * Re-applies active overrides on `style.load`.
 *
 * @public
 */
export function attachAtmosphereSync(map: SceneControlMap, store: SceneLookStore): SceneSyncHandle {
	let hasAppliedLook = false

	const unsubscribe = store.subscribe((resolved) => {
		hasAppliedLook = true
		applyAtmosphereToMapLibre(map, resolved)
		map.triggerRepaint()
	})

	const onStyleLoad = () => {
		if (hasAppliedLook) {
			applyAtmosphereToMapLibre(map, store.resolved)
			map.triggerRepaint()
		}
	}

	map.on("style.load", onStyleLoad)

	return {
		dispose() {
			map.off("style.load", onStyleLoad)
			unsubscribe()
		},
	}
}

/**
 * Creates a persistent solar timelapse controller backed by `requestAnimationFrame`.
 *
 * Host sheets can share one instance so timelapse playback continues after close.
 *
 * @public
 */
export function createTemporalPlayback(store: SceneLookStore): TemporalPlaybackController {
	const listeners = new Set<(playing: boolean, minutes: number) => void>()
	let rafID: number | null = null
	let lastMs = 0
	let activeDateStr = ""
	let activeMinutes = 0

	const notify = () => {
		const playing = rafID != null

		for (const listener of listeners) {
			listener(playing, activeMinutes)
		}
	}

	const stop = () => {
		const wasPlaying = rafID != null

		if (rafID != null) {
			cancelAnimationFrame(rafID)
			rafID = null
		}

		if (wasPlaying) {
			notify()
		}
	}

	const start = (dateStr: string, startMinutes: number) => {
		stop()
		activeDateStr = dateStr
		activeMinutes = startMinutes
		lastMs = performance.now()

		const tick = (nowMs: number) => {
			const dtSec = Math.min(0.25, Math.max(0, (nowMs - lastMs) / 1000))
			lastMs = nowMs
			activeMinutes = (activeMinutes + dtSec * TIMELAPSE_MINUTES_PER_SECOND) % MINUTES_PER_DAY

			store.update({
				temporal: {
					mode: LookTemporalMode.Clock,
					isoDateTime: buildUTCDate(activeDateStr, activeMinutes).toISOString(),
				},
			})

			notify()
			rafID = requestAnimationFrame(tick)
		}

		rafID = requestAnimationFrame(tick)
		notify()
	}

	return {
		isPlaying: () => rafID != null,
		getMinutes: () => activeMinutes,
		start,
		stop,
		subscribe(listener) {
			listeners.add(listener)

			return () => {
				listeners.delete(listener)
			}
		},
		dispose() {
			stop()
			listeners.clear()
		},
	}
}

/**
 * Creates a persistent zoom or pitch camera sweep controller backed by `requestAnimationFrame`.
 *
 * Stops automatically when the user interacts with the map via mouse, touch, or wheel.
 *
 * @public
 */
export function createTransitionsSweep(getMap: () => SceneControlMap | null): TransitionsSweepController {
	const listeners = new Set<(mode: TransitionsSweepMode | null) => void>()
	let rafID: number | null = null
	let activeMode: TransitionsSweepMode | null = null
	let startMs = 0
	let boundMap: SceneControlMap | null = null

	const notify = () => {
		for (const listener of listeners) {
			listener(activeMode)
		}
	}

	const detachCancelListeners = () => {
		if (!boundMap) return

		boundMap.off("mousedown", onUserCancel)
		boundMap.off("touchstart", onUserCancel)
		boundMap.off("wheel", onUserCancel)
		boundMap = null
	}

	const stop = () => {
		const hadMode = activeMode !== null || rafID != null

		if (rafID != null) {
			cancelAnimationFrame(rafID)
			rafID = null
		}

		activeMode = null
		detachCancelListeners()

		if (hadMode) {
			notify()
		}
	}

	const onUserCancel = () => {
		stop()
	}

	const start = (mode: TransitionsSweepMode) => {
		const map = getMap()

		if (!map) return

		stop()
		activeMode = mode
		startMs = performance.now()
		boundMap = map
		map.on("mousedown", onUserCancel)
		map.on("touchstart", onUserCancel)
		map.on("wheel", onUserCancel)

		const tick = (nowMs: number) => {
			const currentMap = getMap()

			if (!currentMap || activeMode !== mode) {
				stop()

				return
			}

			const elapsed = nowMs - startMs

			if (mode === "zoom") {
				const phase = (elapsed % ZOOM_SWEEP_PERIOD_MS) / ZOOM_SWEEP_PERIOD_MS
				const tri = phase < 0.5 ? phase * 2 : (1 - phase) * 2
				currentMap.jumpTo?.({ zoom: ZOOM_SWEEP_START + (ZOOM_SWEEP_END - ZOOM_SWEEP_START) * tri })
			} else {
				const phase = (elapsed % PITCH_SWEEP_PERIOD_MS) / PITCH_SWEEP_PERIOD_MS
				const tri = phase < 0.5 ? phase * 2 : (1 - phase) * 2
				currentMap.jumpTo?.({ pitch: PITCH_SWEEP_START + (PITCH_SWEEP_END - PITCH_SWEEP_START) * tri })
			}

			rafID = requestAnimationFrame(tick)
		}

		rafID = requestAnimationFrame(tick)
		notify()
	}

	return {
		getMode: () => activeMode,
		start,
		stop,
		toggle(mode) {
			if (activeMode === mode) {
				stop()
			} else {
				start(mode)
			}
		},
		subscribe(listener) {
			listeners.add(listener)

			return () => {
				listeners.delete(listener)
			}
		},
		dispose() {
			stop()
			listeners.clear()
		},
	}
}
