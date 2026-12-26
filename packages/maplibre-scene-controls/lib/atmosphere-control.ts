// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Headless panel builder and standalone MapLibre `IControl` for atmosphere presets,
 * sky/haze/FOV sliders, and `LookConfig` JSON import and export.
 */

import {
	DEFAULT_VERTICAL_FOV_DEG,
	LookPresetName,
	type ResolvedSceneLook,
	SceneLookStore,
} from "@mailwoman/cartographer/look"

import {
	BaseSceneControl,
	createColorRow,
	createPanelRoot,
	createSliderRow,
	type SceneControlBaseOptions,
	type ScenePanelHandle,
} from "#shell"
import { applyCameraElevation, attachAtmosphereSync, readCameraElevation, type SceneControlMap } from "#sync"

/**
 * Options for mounting a headless atmosphere panel via {@link mountAtmospherePanel}.
 *
 * @public
 */
export interface AtmospherePanelOptions {
	/**
	 * Shared scene look store.
	 */
	readonly store: SceneLookStore
	/**
	 * Optional MapLibre map instance used for camera controls (such as FOV reset).
	 */
	readonly map?: SceneControlMap | null
	/**
	 * Exposes full sky, regional terrain fog, horizon haze, vertical FOV, and JSON import/export controls.
	 */
	readonly lookDev?: boolean
}

/**
 * Options for standalone {@link AtmosphereControl}.
 *
 * @public
 */
export interface AtmosphereControlOptions extends SceneControlBaseOptions {
	/**
	 * Shared scene look store.
	 */
	readonly store?: SceneLookStore
	/**
	 * Exposes full sky, regional terrain fog, horizon haze, vertical FOV, and JSON import/export controls.
	 */
	readonly lookDev?: boolean
}

const PRESET_BUTTONS: ReadonlyArray<{ readonly preset: LookPresetName; readonly label: string }> = [
	{ preset: LookPresetName.GuideDay, label: "Guide Day" },
	{ preset: LookPresetName.GoldenHour, label: "Golden Hour" },
	{ preset: LookPresetName.Twilight, label: "Twilight" },
	{ preset: LookPresetName.Overcast, label: "Overcast" },
]

const ELEVATION_PRESETS: ReadonlyArray<{ readonly label: string; readonly meters: number }> = [
	{ label: "Ground 0 m", meters: 0 },
	{ label: "Rooftop 60 m", meters: 60 },
	{ label: "Skyline 180 m", meters: 180 },
	{ label: "High 400 m", meters: 400 },
]

function buildAtmospherePanelContent(
	body: HTMLElement,
	readout: HTMLSpanElement,
	options: AtmospherePanelOptions
): () => void {
	const { store, map } = options

	const presetButtons = new Map<LookPresetName, HTMLButtonElement>()
	const presetRow = document.createElement("div")
	presetRow.className = "mw-scene-ctrl__buttons"

	for (const { preset, label } of PRESET_BUTTONS) {
		const btn = document.createElement("button")
		btn.type = "button"
		btn.className = "mw-scene-ctrl__btn"
		btn.textContent = label
		btn.setAttribute("aria-pressed", String(store.config.name === preset))
		btn.addEventListener("click", () => store.applyPreset(preset))
		presetButtons.set(preset, btn)
		presetRow.append(btn)
	}

	body.append(presetRow)

	let elevationCleanup: (() => void) | null = null

	if (map && typeof map.setCenterElevation === "function") {
		const elevSection = document.createElement("div")
		elevSection.className = "mw-scene-ctrl__section"

		const initialElev = readCameraElevation(map)

		const elevRow = createSliderRow({
			label: "Camera Elevation",
			min: 0,
			max: 600,
			step: 5,
			value: initialElev,
			format: (v) => `${Math.round(v)} m`,
			onInput: (meters) => applyCameraElevation(map, meters),
		})

		const elevButtons = document.createElement("div")
		elevButtons.className = "mw-scene-ctrl__buttons"

		for (const item of ELEVATION_PRESETS) {
			const btn = document.createElement("button")
			btn.type = "button"
			btn.className = "mw-scene-ctrl__btn"
			btn.textContent = item.label

			btn.addEventListener("click", () => {
				applyCameraElevation(map, item.meters)
				elevRow.setValue(item.meters)
			})

			elevButtons.append(btn)
		}

		elevSection.append(elevRow.row, elevButtons)
		body.append(elevSection)

		const syncElevation = () => {
			elevRow.setValue(readCameraElevation(map))
		}

		map.on("move", syncElevation)

		elevationCleanup = () => {
			map.off("move", syncElevation)
		}
	}

	let skyColorRow: ReturnType<typeof createColorRow> | null = null
	let horizonColorRow: ReturnType<typeof createColorRow> | null = null
	let fogColorRow: ReturnType<typeof createColorRow> | null = null
	let hazeColorRow: ReturnType<typeof createColorRow> | null = null
	let hazeStrengthRow: ReturnType<typeof createSliderRow> | null = null
	let fovRow: ReturnType<typeof createSliderRow> | null = null

	if (options.lookDev) {
		const atmo = store.config.atmosphere
		const tuneSection = document.createElement("div")
		tuneSection.className = "mw-scene-ctrl__section"

		skyColorRow = createColorRow({
			label: "Sky",
			value: atmo.skyColor,
			onInput: (skyColor) => store.update({ atmosphere: { skyColor } }),
		})

		horizonColorRow = createColorRow({
			label: "Horizon",
			value: atmo.horizonColor,
			onInput: (horizonColor) => store.update({ atmosphere: { horizonColor } }),
		})

		fogColorRow = createColorRow({
			label: "Terrain Fog (z<=13)",
			value: atmo.fogColor,
			onInput: (fogColor) => store.update({ atmosphere: { fogColor } }),
		})

		hazeColorRow = createColorRow({
			label: "Street Haze",
			value: atmo.hazeColor,
			onInput: (hazeColor) => store.update({ atmosphere: { hazeColor } }),
		})

		hazeStrengthRow = createSliderRow({
			label: "Haze Strength",
			min: 0,
			max: 2,
			step: 0.05,
			value: atmo.hazeStrength,
			onInput: (hazeStrength) => store.update({ atmosphere: { hazeStrength } }),
		})

		fovRow = createSliderRow({
			label: "Vertical FOV",
			min: 15,
			max: 60,
			step: 0.5,
			value: atmo.verticalFOVDeg,
			format: (v) => `${v.toFixed(1)}°`,
			onInput: (verticalFOVDeg) => store.update({ atmosphere: { verticalFOVDeg } }),
		})

		const ioSection = document.createElement("div")
		ioSection.className = "mw-scene-ctrl__section"
		const ioButtons = document.createElement("div")
		ioButtons.className = "mw-scene-ctrl__buttons"

		const status = document.createElement("p")
		status.className = "mw-scene-ctrl__status"
		status.setAttribute("role", "status")
		status.setAttribute("aria-live", "polite")

		const setStatus = (message: string, isError = false) => {
			status.textContent = message
			status.classList.toggle("mw-scene-ctrl__status--error", isError)
		}

		const copyBtn = document.createElement("button")
		copyBtn.type = "button"
		copyBtn.className = "mw-scene-ctrl__btn"
		copyBtn.textContent = "Copy Look JSON"

		copyBtn.addEventListener("click", async () => {
			try {
				await navigator.clipboard.writeText(store.toJSON())
				setStatus("Copied LookConfig JSON to clipboard.")
			} catch {
				setStatus("Clipboard write unavailable.", true)
			}
		})

		const fileInput = document.createElement("input")
		fileInput.type = "file"
		fileInput.accept = "application/json,.json"
		fileInput.hidden = true

		const importBtn = document.createElement("button")
		importBtn.type = "button"
		importBtn.className = "mw-scene-ctrl__btn"
		importBtn.textContent = "Import Look JSON"
		importBtn.addEventListener("click", () => fileInput.click())

		fileInput.addEventListener("change", async () => {
			const file = fileInput.files?.[0]

			if (!file) return

			try {
				const raw = await file.text()
				// Lazy-load the zod schema module so default Earth builds never bundle zod.
				const { parseLookConfigJSON } = await import("@mailwoman/cartographer/look/schema")
				const parsed = parseLookConfigJSON(raw)
				store.applyValidatedConfig(parsed)
				setStatus(`Loaded look "${parsed.name}".`)
			} catch (error) {
				setStatus(error instanceof Error ? error.message : "Invalid LookConfig JSON.", true)
			} finally {
				fileInput.value = ""
			}
		})

		const resetBtn = document.createElement("button")
		resetBtn.type = "button"
		resetBtn.className = "mw-scene-ctrl__btn"
		resetBtn.textContent = "Reset"

		resetBtn.addEventListener("click", () => {
			store.reset()
			map?.setVerticalFieldOfView?.(DEFAULT_VERTICAL_FOV_DEG)
			setStatus("Reset to Guide Day.")
		})

		ioButtons.append(copyBtn, importBtn, resetBtn, fileInput)
		ioSection.append(ioButtons, status)

		tuneSection.append(
			skyColorRow.row,
			horizonColorRow.row,
			fogColorRow.row,
			hazeColorRow.row,
			hazeStrengthRow.row,
			fovRow.row
		)

		body.append(tuneSection, ioSection)
	}

	const syncUI = (resolved: ResolvedSceneLook) => {
		const { config } = resolved
		readout.textContent = config.name

		for (const [preset, btn] of presetButtons) {
			const active = config.name === preset
			btn.classList.toggle("mw-scene-ctrl__btn--active", active)
			btn.setAttribute("aria-pressed", String(active))
		}

		skyColorRow?.setValue(config.atmosphere.skyColor)
		horizonColorRow?.setValue(config.atmosphere.horizonColor)
		fogColorRow?.setValue(config.atmosphere.fogColor)
		hazeColorRow?.setValue(config.atmosphere.hazeColor)
		hazeStrengthRow?.setValue(config.atmosphere.hazeStrength)
		fovRow?.setValue(config.atmosphere.verticalFOVDeg)
	}

	syncUI(store.resolved)

	const unsubscribeStore = store.subscribe(syncUI)

	return () => {
		elevationCleanup?.()
		unsubscribeStore()
	}
}

/**
 * Mounts a headless atmosphere panel suitable for embedding inside a host sheet or drawer.
 *
 * @public
 */
export function mountAtmospherePanel(options: AtmospherePanelOptions): ScenePanelHandle {
	const { root, readout } = createPanelRoot({ testID: "atmosphere-panel" })
	const disposeContent = buildAtmospherePanelContent(root, readout, options)

	return {
		element: root,
		dispose() {
			disposeContent()
			root.remove()
		},
	}
}

/**
 * Standalone MapLibre GL JS `IControl` providing atmosphere presets, sky and FOV sync,
 * and Look Dev sky, haze, FOV, and `LookConfig` JSON import/export tools.
 *
 * @public
 */
export class AtmosphereControl extends BaseSceneControl {
	readonly #lookDev: boolean

	constructor(options: AtmosphereControlOptions = {}) {
		super(options.store ?? new SceneLookStore(), options)
		this.#lookDev = Boolean(options.lookDev)
	}

	/**
	 * Mounts the atmosphere control onto `map` and binds preset and Look Dev controls to `SceneLookStore`.
	 */
	onAdd(map: SceneControlMap): HTMLElement {
		return this.mountShell({ icon: "sky", title: "Atmosphere", testID: "atmosphere-control" }, (shell) => {
			const syncHandle = attachAtmosphereSync(map, this.getStore())

			const disposeContent = buildAtmospherePanelContent(shell.body, shell.readout, {
				store: this.getStore(),
				map,
				lookDev: this.#lookDev,
			})

			return () => {
				disposeContent()
				syncHandle.dispose()
			}
		})
	}
}
