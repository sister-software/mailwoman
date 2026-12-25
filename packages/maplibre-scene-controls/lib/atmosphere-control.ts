// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-React MapLibre `IControl` for atmosphere presets, sky/haze/FOV sliders,
 * and `LookConfig` JSON import and export.
 */

import {
	DEFAULT_VERTICAL_FOV_DEG,
	LookPresetName,
	type ResolvedSceneLook,
	SceneLookStore,
} from "@mailwoman/cartographer/look"

import { createColorRow, createControlShell, createSliderRow, type SceneControlMap } from "#shell"

/**
 * Options for {@link AtmosphereControl}.
 */
export interface AtmosphereControlOptions {
	/**
	 * Shared scene look store.
	 */
	readonly store?: SceneLookStore
	/**
	 * Exposes full sky, regional terrain fog, horizon haze, vertical FOV, and JSON import/export controls.
	 */
	readonly lookDev?: boolean
	/**
	 * Opens the popover panel immediately when added to a map.
	 */
	readonly initialOpen?: boolean
}

const PRESET_BUTTONS: ReadonlyArray<{ readonly preset: LookPresetName; readonly label: string }> = [
	{ preset: LookPresetName.GuideDay, label: "Guide Day" },
	{ preset: LookPresetName.GoldenHour, label: "Golden Hour" },
	{ preset: LookPresetName.Twilight, label: "Twilight" },
	{ preset: LookPresetName.Overcast, label: "Overcast" },
]

/**
 * Applies `LookConfig.atmosphere` to MapLibre's `sky` and vertical camera FOV
 * while preserving `atmosphere-blend` so globe-to-terrain sky transitions remain intact.
 */
export function applyAtmosphereToMapLibre(map: SceneControlMap, resolved: ResolvedSceneLook): void {
	const atmo = resolved.config.atmosphere
	const skyHost = map as { setSky?: (sky: Record<string, unknown>) => unknown }

	if (typeof skyHost.setSky === "function") {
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

		skyHost.setSky(skySpec)
	}

	if (typeof map.setVerticalFieldOfView === "function") {
		map.setVerticalFieldOfView(atmo.verticalFOVDeg)
	}
}

/**
 * MapLibre GL JS `IControl` providing atmosphere presets and Look Dev sky, haze,
 * FOV, and `LookConfig` JSON import/export tools.
 */
export class AtmosphereControl {
	readonly #store: SceneLookStore
	readonly #lookDev: boolean
	readonly #initialOpen: boolean
	#map: SceneControlMap | null = null
	#container: HTMLDivElement | null = null
	#unsubscribe: (() => void) | null = null

	constructor(options: AtmosphereControlOptions = {}) {
		this.#store = options.store ?? new SceneLookStore()
		this.#lookDev = Boolean(options.lookDev)
		this.#initialOpen = Boolean(options.initialOpen)
	}

	/**
	 * Mounts the atmosphere control onto `map` and binds preset and Look Dev controls to `SceneLookStore`.
	 */
	onAdd(map: SceneControlMap): HTMLElement {
		this.#map = map

		const shell = createControlShell({
			buttonLabel: "Sky",
			title: "Atmosphere",
			testID: "atmosphere-control",
			initialOpen: this.#initialOpen,
		})

		const presetButtons = new Map<LookPresetName, HTMLButtonElement>()
		const presetRow = document.createElement("div")
		presetRow.className = "mw-scene-ctrl__buttons"

		for (const { preset, label } of PRESET_BUTTONS) {
			const btn = document.createElement("button")
			btn.type = "button"
			btn.className = "mw-scene-ctrl__btn"
			btn.textContent = label
			btn.addEventListener("click", () => this.#store.applyPreset(preset))
			presetButtons.set(preset, btn)
			presetRow.append(btn)
		}

		shell.body.append(presetRow)

		let skyColorRow: ReturnType<typeof createColorRow> | null = null
		let horizonColorRow: ReturnType<typeof createColorRow> | null = null
		let fogColorRow: ReturnType<typeof createColorRow> | null = null
		let hazeColorRow: ReturnType<typeof createColorRow> | null = null
		let hazeStrengthRow: ReturnType<typeof createSliderRow> | null = null
		let fovRow: ReturnType<typeof createSliderRow> | null = null

		if (this.#lookDev) {
			const atmo = this.#store.config.atmosphere
			const tuneSection = document.createElement("div")
			tuneSection.className = "mw-scene-ctrl__section"

			skyColorRow = createColorRow({
				label: "Sky",
				value: atmo.skyColor,
				onInput: (skyColor) => this.#store.update({ atmosphere: { skyColor } }),
			})

			horizonColorRow = createColorRow({
				label: "Horizon",
				value: atmo.horizonColor,
				onInput: (horizonColor) => this.#store.update({ atmosphere: { horizonColor } }),
			})

			fogColorRow = createColorRow({
				label: "Terrain Fog (z<=13)",
				value: atmo.fogColor,
				onInput: (fogColor) => this.#store.update({ atmosphere: { fogColor } }),
			})

			hazeColorRow = createColorRow({
				label: "Street Haze",
				value: atmo.hazeColor,
				onInput: (hazeColor) => this.#store.update({ atmosphere: { hazeColor } }),
			})

			hazeStrengthRow = createSliderRow({
				label: "Haze Strength",
				min: 0,
				max: 2,
				step: 0.05,
				value: atmo.hazeStrength,
				onInput: (hazeStrength) => this.#store.update({ atmosphere: { hazeStrength } }),
			})

			fovRow = createSliderRow({
				label: "Vertical FOV",
				min: 15,
				max: 60,
				step: 0.5,
				value: atmo.verticalFOVDeg,
				format: (v) => `${v.toFixed(1)}°`,
				onInput: (verticalFOVDeg) => this.#store.update({ atmosphere: { verticalFOVDeg } }),
			})

			const ioSection = document.createElement("div")
			ioSection.className = "mw-scene-ctrl__section"
			const ioButtons = document.createElement("div")
			ioButtons.className = "mw-scene-ctrl__buttons"

			const status = document.createElement("p")
			status.className = "mw-scene-ctrl__status"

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
					await navigator.clipboard.writeText(this.#store.toJSON())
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
					this.#store.applyValidatedConfig(parsed)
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
				this.#store.reset()
				this.#map?.setVerticalFieldOfView?.(DEFAULT_VERTICAL_FOV_DEG)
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

			shell.body.append(tuneSection, ioSection)
		}

		const syncUI = (resolved: ResolvedSceneLook, applyMap: boolean) => {
			const { config } = resolved
			shell.readout.textContent = config.name

			for (const [preset, btn] of presetButtons) {
				btn.classList.toggle("mw-scene-ctrl__btn--active", config.name === preset)
			}

			skyColorRow?.setValue(config.atmosphere.skyColor)
			horizonColorRow?.setValue(config.atmosphere.horizonColor)
			fogColorRow?.setValue(config.atmosphere.fogColor)
			hazeColorRow?.setValue(config.atmosphere.hazeColor)
			hazeStrengthRow?.setValue(config.atmosphere.hazeStrength)
			fovRow?.setValue(config.atmosphere.verticalFOVDeg)

			if (applyMap && this.#map) {
				applyAtmosphereToMapLibre(this.#map, resolved)
				this.#map.triggerRepaint()
			}
		}

		syncUI(this.#store.resolved, false)
		this.#unsubscribe = this.#store.subscribe((resolved) => syncUI(resolved, true))
		this.#container = shell.root

		return shell.root
	}

	/**
	 * Detaches store listeners and removes the control DOM element.
	 */
	onRemove(): void {
		this.#unsubscribe?.()
		this.#unsubscribe = null
		this.#container?.remove()
		this.#container = null
		this.#map = null
	}
}
