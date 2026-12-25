// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-React MapLibre `IControl` for scrubbing solar date and time (or manual sun angles)
 * and synchronizing MapLibre directional lighting and hillshade layers with `SceneLookStore`.
 */

import {
	GUIDE_DAY_SUN_AZIMUTH_DEG,
	GUIDE_DAY_SUN_ELEVATION_DEG,
	LookTemporalMode,
	type ResolvedSceneLook,
	SceneLookStore,
} from "@mailwoman/cartographer/look"

import { createControlShell, createSliderRow, type SceneControlMap } from "#shell"

/**
 * Options for {@link TemporalControl}.
 */
export interface TemporalControlOptions {
	/**
	 * Shared scene look store.
	 *
	 * When omitted, the control creates a private store so it can run standalone.
	 */
	readonly store?: SceneLookStore
	/**
	 * Exposes manual solar azimuth and elevation overrides alongside clock mode.
	 */
	readonly lookDev?: boolean
	/**
	 * Opens the popover panel immediately when added to a map.
	 */
	readonly initialOpen?: boolean
}

const MINUTES_PER_DAY = 1440
const TIMELAPSE_MINUTES_PER_SECOND = 90

function formatMinutesHHMM(totalMinutes: number): string {
	const wrapped = ((Math.round(totalMinutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
	const hours = Math.floor(wrapped / 60)
	const minutes = wrapped % 60

	return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`
}

function isoDatePart(date: Date): string {
	// oxlint-disable-next-line mailwoman/prefer-home -- standalone MapLibre plugin keeps no @mailwoman/core dependency
	return date.toISOString().slice(0, 10)
}

function utcMinutesOf(date: Date): number {
	return date.getUTCHours() * 60 + date.getUTCMinutes()
}

function buildUTCDate(dateStr: string, minutes: number): Date {
	const wrapped = ((Math.round(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
	const hours = Math.floor(wrapped / 60)
	const mins = wrapped % 60

	return new Date(`${dateStr}T${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:00Z`)
}

/**
 * Shortest valid MapLibre `"interpolate"` expression: `[op, curve, input, stopIn, stopOut]`.
 */
const MIN_INTERPOLATE_EXPRESSION_LENGTH = 5

/**
 * Shortest valid MapLibre `"step"` expression: `[op, input, defaultOut]`.
 */
const MIN_STEP_EXPRESSION_LENGTH = 3

function clampUnit(value: number): number {
	return Math.max(0, Math.min(1, value))
}

/**
 * Scales a `hillshade-exaggeration` scalar or MapLibre expression by `weight` in `[0, 1]`.
 *
 * MapLibre permits `["zoom"]` only as the input to a top-level `"interpolate"` or `"step"`
 * expression, so output stops are scaled in place rather than wrapped in `["*", ...]`.
 */
function scaleHillshadeExaggeration(base: unknown, weight: number): unknown {
	if (typeof base === "number") {
		return clampUnit(base * weight)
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
 * MapLibre GL JS `IControl` providing solar date/time scrubbing, timelapse playback,
 * and optional manual sun-angle overrides in Look Dev mode.
 */
export class TemporalControl {
	readonly #store: SceneLookStore
	readonly #lookDev: boolean
	readonly #initialOpen: boolean
	#map: SceneControlMap | null = null
	#container: HTMLDivElement | null = null
	#unsubscribe: (() => void) | null = null
	#moveRAF: number | null = null
	#timelapseRAF: number | null = null
	#lastTimelapseMs = 0
	readonly #baselineHillshadeExaggeration = new Map<string, unknown>()
	#onMapMove: (() => void) | null = null

	constructor(options: TemporalControlOptions = {}) {
		this.#store = options.store ?? new SceneLookStore()
		this.#lookDev = Boolean(options.lookDev)
		this.#initialOpen = Boolean(options.initialOpen)
	}

	/**
	 * Mounts the temporal control DOM onto `map` and starts synchronizing viewport
	 * coordinates and solar lighting.
	 */
	onAdd(map: SceneControlMap): HTMLElement {
		this.#map = map

		const shell = createControlShell({
			buttonLabel: "Sun",
			title: "Solar Time",
			testID: "temporal-control",
			initialOpen: this.#initialOpen,
		})

		const initialDate = this.#store.config.temporal.isoDateTime
			? new Date(this.#store.config.temporal.isoDateTime)
			: new Date()

		let currentDateStr = Number.isNaN(initialDate.getTime()) ? isoDatePart(new Date()) : isoDatePart(initialDate)
		let currentMinutes = Number.isNaN(initialDate.getTime()) ? utcMinutesOf(new Date()) : utcMinutesOf(initialDate)

		const dateRow = document.createElement("div")
		dateRow.className = "mw-scene-ctrl__row"
		const dateLabel = document.createElement("label")
		dateLabel.textContent = "Date (UTC)"
		const dateInput = document.createElement("input")
		dateInput.type = "date"
		dateInput.value = currentDateStr
		dateInput.setAttribute("aria-label", "Solar date UTC")
		dateRow.append(dateLabel, dateInput)

		const pushClock = () => {
			this.#store.update({
				temporal: {
					mode: LookTemporalMode.Clock,
					isoDateTime: buildUTCDate(currentDateStr, currentMinutes).toISOString(),
				},
			})
		}

		dateInput.addEventListener("change", () => {
			if (!dateInput.value) return
			currentDateStr = dateInput.value
			pushClock()
		})

		const timeSlider = createSliderRow({
			label: "Time (UTC)",
			min: 0,
			max: MINUTES_PER_DAY - 1,
			step: 1,
			value: currentMinutes,
			format: formatMinutesHHMM,
			onInput: (minutes) => {
				currentMinutes = minutes
				pushClock()
			},
		})

		const actions = document.createElement("div")
		actions.className = "mw-scene-ctrl__buttons"

		const nowBtn = document.createElement("button")
		nowBtn.type = "button"
		nowBtn.className = "mw-scene-ctrl__btn"
		nowBtn.textContent = "Now"

		nowBtn.addEventListener("click", () => {
			this.#stopTimelapse(playBtn)
			const now = new Date()
			currentDateStr = isoDatePart(now)
			currentMinutes = utcMinutesOf(now)
			dateInput.value = currentDateStr
			timeSlider.setValue(currentMinutes)
			pushClock()
		})

		const playBtn = document.createElement("button")
		playBtn.type = "button"
		playBtn.className = "mw-scene-ctrl__btn"
		playBtn.textContent = "Play"

		playBtn.addEventListener("click", () => {
			if (this.#timelapseRAF != null) {
				this.#stopTimelapse(playBtn)

				return
			}

			playBtn.textContent = "Pause"
			playBtn.classList.add("mw-scene-ctrl__btn--active")
			this.#lastTimelapseMs = performance.now()

			const tick = (nowMs: number) => {
				const dtSec = Math.min(0.25, Math.max(0, (nowMs - this.#lastTimelapseMs) / 1000))
				this.#lastTimelapseMs = nowMs
				currentMinutes = (currentMinutes + dtSec * TIMELAPSE_MINUTES_PER_SECOND) % MINUTES_PER_DAY
				timeSlider.setValue(currentMinutes)
				pushClock()
				this.#timelapseRAF = requestAnimationFrame(tick)
			}

			this.#timelapseRAF = requestAnimationFrame(tick)
		})

		const defaultBtn = document.createElement("button")
		defaultBtn.type = "button"
		defaultBtn.className = "mw-scene-ctrl__btn"
		defaultBtn.textContent = "Default"

		defaultBtn.addEventListener("click", () => {
			this.#stopTimelapse(playBtn)

			this.#store.update({
				temporal: {
					mode: LookTemporalMode.Manual,
					manualAzimuthDeg: GUIDE_DAY_SUN_AZIMUTH_DEG,
					manualElevationDeg: GUIDE_DAY_SUN_ELEVATION_DEG,
				},
			})
		})

		actions.append(nowBtn, playBtn, defaultBtn)
		shell.body.append(dateRow, timeSlider.row, actions)

		let azSlider: ReturnType<typeof createSliderRow> | null = null
		let elSlider: ReturnType<typeof createSliderRow> | null = null

		if (this.#lookDev) {
			const manualSection = document.createElement("div")
			manualSection.className = "mw-scene-ctrl__section"

			azSlider = createSliderRow({
				label: "Azimuth",
				min: 0,
				max: 360,
				step: 0.5,
				value: this.#store.resolved.solar.azimuthDeg,
				format: (v) => `${v.toFixed(0)}°`,
				onInput: (azimuthDeg) => {
					this.#stopTimelapse(playBtn)

					this.#store.update({
						temporal: {
							mode: LookTemporalMode.Manual,
							manualAzimuthDeg: azimuthDeg,
							manualElevationDeg: this.#store.resolved.solar.elevationDeg,
						},
					})
				},
			})

			elSlider = createSliderRow({
				label: "Elevation",
				min: -20,
				max: 89,
				step: 0.5,
				value: this.#store.resolved.solar.elevationDeg,
				format: (v) => `${v.toFixed(1)}°`,
				onInput: (elevationDeg) => {
					this.#stopTimelapse(playBtn)

					this.#store.update({
						temporal: {
							mode: LookTemporalMode.Manual,
							manualAzimuthDeg: this.#store.resolved.solar.azimuthDeg,
							manualElevationDeg: elevationDeg,
						},
					})
				},
			})

			manualSection.append(azSlider.row, elSlider.row)
			shell.body.append(manualSection)
		}

		const syncUI = (resolved: ResolvedSceneLook, applyMap: boolean) => {
			shell.readout.textContent = `Az ${resolved.solar.azimuthDeg.toFixed(0)}° · El ${resolved.solar.elevationDeg.toFixed(1)}°`
			azSlider?.setValue(resolved.solar.azimuthDeg)
			elSlider?.setValue(resolved.solar.elevationDeg)

			if (applyMap && this.#map) {
				applySolarToMapLibre(this.#map, resolved, this.#baselineHillshadeExaggeration)
				this.#map.triggerRepaint()
			}
		}

		const center = map.getCenter()
		this.#store.setCenter(center.lat, center.lng)
		// Initial mount syncs readout without mutating the map's default GuideMapLight until the user edits look state.
		syncUI(this.#store.resolved, false)

		this.#unsubscribe = this.#store.subscribe((resolved) => syncUI(resolved, true))

		this.#onMapMove = () => {
			if (this.#moveRAF != null) return

			this.#moveRAF = requestAnimationFrame(() => {
				this.#moveRAF = null

				if (!this.#map) return
				const nextCenter = this.#map.getCenter()
				this.#store.setCenter(nextCenter.lat, nextCenter.lng)
			})
		}

		map.on("move", this.#onMapMove)
		this.#container = shell.root

		return shell.root
	}

	/**
	 * Detaches listeners, cancels active animation frames, and removes the control DOM element.
	 */
	onRemove(): void {
		if (this.#timelapseRAF != null) {
			cancelAnimationFrame(this.#timelapseRAF)
			this.#timelapseRAF = null
		}

		if (this.#moveRAF != null) {
			cancelAnimationFrame(this.#moveRAF)
			this.#moveRAF = null
		}

		if (this.#map && this.#onMapMove) {
			this.#map.off("move", this.#onMapMove)
		}

		this.#unsubscribe?.()
		this.#unsubscribe = null
		this.#container?.remove()
		this.#container = null
		this.#map = null
	}

	#stopTimelapse(playBtn: HTMLButtonElement): void {
		if (this.#timelapseRAF != null) {
			cancelAnimationFrame(this.#timelapseRAF)
			this.#timelapseRAF = null
		}

		playBtn.textContent = "Play"
		playBtn.classList.remove("mw-scene-ctrl__btn--active")
	}
}
