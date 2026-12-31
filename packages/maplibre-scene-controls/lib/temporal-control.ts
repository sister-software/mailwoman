// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Headless panel builder and standalone MapLibre `IControl` for scrubbing solar date
 * and time (or manual sun angles) with timelapse playback.
 */

import {
	GUIDE_DAY_SUN_AZIMUTH_DEG,
	GUIDE_DAY_SUN_ELEVATION_DEG,
	LookTemporalMode,
	type ResolvedSceneLook,
	SceneLookStore,
} from "@mailwoman/cartographer/look"

import {
	BaseSceneControl,
	createPanelRoot,
	createSliderRow,
	nextControlID,
	type SceneControlBaseOptions,
	type ScenePanelHandle,
} from "#shell"
import {
	attachTemporalSync,
	createTemporalPlayback,
	type SceneControlMap,
	type TemporalPlaybackController,
} from "#sync"

/**
 * Options for mounting a headless solar time panel via {@link mountTemporalPanel}.
 *
 * @public
 */
export interface TemporalPanelOptions {
	/**
	 * Shared scene look store.
	 */
	readonly store: SceneLookStore
	/**
	 * Exposes manual solar azimuth and elevation overrides alongside clock mode.
	 */
	readonly lookDev?: boolean
	/**
	 * Optional shared playback controller so timelapse playback survives panel close and reopen.
	 */
	readonly playback?: TemporalPlaybackController
}

/**
 * Options for standalone {@link TemporalControl}.
 *
 * @public
 */
export interface TemporalControlOptions extends SceneControlBaseOptions {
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
	 * Optional shared playback controller.
	 */
	readonly playback?: TemporalPlaybackController
}

const MINUTES_PER_DAY = 1440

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

function buildTemporalPanelContent(
	body: HTMLElement,
	readout: HTMLSpanElement,
	options: TemporalPanelOptions
): () => void {
	const { store } = options
	const ownsPlayback = !options.playback
	const playback = options.playback ?? createTemporalPlayback(store)

	const initialDate = store.config.temporal.isoDateTime ? new Date(store.config.temporal.isoDateTime) : new Date()
	let currentDateStr = Number.isNaN(initialDate.getTime()) ? isoDatePart(new Date()) : isoDatePart(initialDate)
	let currentMinutes = Number.isNaN(initialDate.getTime()) ? utcMinutesOf(new Date()) : utcMinutesOf(initialDate)

	const dateID = nextControlID("date")
	const dateRow = document.createElement("div")
	dateRow.className = "mw-scene-ctrl__row"

	const dateLabel = document.createElement("label")
	dateLabel.htmlFor = dateID
	dateLabel.textContent = "Date (UTC)"

	const dateInput = document.createElement("input")
	dateInput.id = dateID
	dateInput.type = "date"
	dateInput.value = currentDateStr
	dateRow.append(dateLabel, dateInput)

	const pushClock = () => {
		store.update({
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
			playback.stop()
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
		playback.stop()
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

	const syncPlaybackButton = (playing: boolean) => {
		playBtn.textContent = playing ? "Pause" : "Play"
		playBtn.classList.toggle("mw-scene-ctrl__btn--active", playing)
		playBtn.setAttribute("aria-pressed", String(playing))
	}

	syncPlaybackButton(playback.isPlaying())

	playBtn.addEventListener("click", () => {
		if (playback.isPlaying()) {
			playback.stop()
		} else {
			playback.start(currentDateStr, currentMinutes)
		}
	})

	const defaultBtn = document.createElement("button")
	defaultBtn.type = "button"
	defaultBtn.className = "mw-scene-ctrl__btn"
	defaultBtn.textContent = "Default"

	defaultBtn.addEventListener("click", () => {
		playback.stop()

		store.update({
			temporal: {
				mode: LookTemporalMode.Manual,
				manualAzimuthDeg: GUIDE_DAY_SUN_AZIMUTH_DEG,
				manualElevationDeg: GUIDE_DAY_SUN_ELEVATION_DEG,
			},
		})
	})

	actions.append(nowBtn, playBtn, defaultBtn)
	body.append(dateRow, timeSlider.row, actions)

	let azSlider: ReturnType<typeof createSliderRow> | null = null
	let elSlider: ReturnType<typeof createSliderRow> | null = null

	if (options.lookDev) {
		const manualSection = document.createElement("div")
		manualSection.className = "mw-scene-ctrl__section"

		azSlider = createSliderRow({
			label: "Azimuth",
			min: 0,
			max: 360,
			step: 0.5,
			value: store.resolved.solar.azimuthDeg,
			format: (v) => `${v.toFixed(0)}°`,
			onInput: (azimuthDeg) => {
				playback.stop()

				store.update({
					temporal: {
						mode: LookTemporalMode.Manual,
						manualAzimuthDeg: azimuthDeg,
						manualElevationDeg: store.resolved.solar.elevationDeg,
					},
				})
			},
		})

		elSlider = createSliderRow({
			label: "Elevation",
			min: -20,
			max: 89,
			step: 0.5,
			value: store.resolved.solar.elevationDeg,
			format: (v) => `${v.toFixed(1)}°`,
			onInput: (elevationDeg) => {
				playback.stop()

				store.update({
					temporal: {
						mode: LookTemporalMode.Manual,
						manualAzimuthDeg: store.resolved.solar.azimuthDeg,
						manualElevationDeg: elevationDeg,
					},
				})
			},
		})

		manualSection.append(azSlider.row, elSlider.row)
		body.append(manualSection)
	}

	const syncUI = (resolved: ResolvedSceneLook) => {
		readout.textContent = `Az ${resolved.solar.azimuthDeg.toFixed(0)}° · El ${resolved.solar.elevationDeg.toFixed(1)}°`
		azSlider?.setValue(resolved.solar.azimuthDeg)
		elSlider?.setValue(resolved.solar.elevationDeg)

		if (resolved.config.temporal.isoDateTime) {
			const parsed = new Date(resolved.config.temporal.isoDateTime)

			if (!Number.isNaN(parsed.getTime())) {
				currentDateStr = isoDatePart(parsed)
				currentMinutes = utcMinutesOf(parsed)
				dateInput.value = currentDateStr
				timeSlider.setValue(currentMinutes)
			}
		}
	}

	syncUI(store.resolved)

	const unsubscribeStore = store.subscribe(syncUI)

	const unsubscribePlayback = playback.subscribe((playing, minutes) => {
		syncPlaybackButton(playing)

		if (playing) {
			currentMinutes = minutes
			timeSlider.setValue(minutes)
		}
	})

	return () => {
		unsubscribePlayback()
		unsubscribeStore()

		if (ownsPlayback) {
			playback.dispose()
		}
	}
}

/**
 * Mounts a headless solar time panel suitable for embedding inside a host sheet or drawer.
 *
 * @public
 */
export function mountTemporalPanel(options: TemporalPanelOptions): ScenePanelHandle {
	const { root, readout } = createPanelRoot({ testID: "temporal-panel" })
	const disposeContent = buildTemporalPanelContent(root, readout, options)

	return {
		element: root,
		dispose() {
			disposeContent()
			root.remove()
		},
	}
}

/**
 * Standalone MapLibre GL JS `IControl` providing solar date/time scrubbing, timelapse playback,
 * directional light and hillshade sync, and optional manual sun-angle overrides in Look Dev mode.
 *
 * @public
 */
export class TemporalControl extends BaseSceneControl {
	readonly #lookDev: boolean
	readonly #playback?: TemporalPlaybackController

	constructor(options: TemporalControlOptions = {}) {
		super(options.store ?? new SceneLookStore(), options)
		this.#lookDev = Boolean(options.lookDev)
		this.#playback = options.playback
	}

	/**
	 * Mounts the temporal control DOM onto `map` and starts synchronizing viewport
	 * coordinates and solar lighting.
	 */
	onAdd(map: SceneControlMap): HTMLElement {
		return this.mountShell({ icon: "sun", title: "Solar Time", testID: "temporal-control" }, (shell) => {
			const syncHandle = attachTemporalSync(map, this.getStore())

			const disposeContent = buildTemporalPanelContent(shell.body, shell.readout, {
				store: this.getStore(),
				lookDev: this.#lookDev,
				playback: this.#playback,
			})

			return () => {
				disposeContent()
				syncHandle.dispose()
			}
		})
	}
}
