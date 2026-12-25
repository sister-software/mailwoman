// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-React MapLibre `IControl` for live Look Dev tuning of building light ramps,
 * ground contact AO, edge crease, glass finish, and OKLab material tone envelopes.
 */

import {
	DEFAULT_BUILDINGS_LOOK,
	type LookBuildingsConfig,
	type ResolvedSceneLook,
	SceneLookStore,
} from "@mailwoman/cartographer/look"
import type { HighKeyToneOptions } from "@mailwoman/cartographer/styles/color"

import { createColorRow, createControlShell, createSliderRow, type SceneControlMap } from "#shell"

/**
 * Options for {@link BuildingsControl}.
 */
export interface BuildingsControlOptions {
	readonly store?: SceneLookStore
	readonly initialOpen?: boolean
}

type MaterialSurface = "wall" | "roof" | "glass" | "trim"

const MATERIAL_SURFACES: ReadonlyArray<{ readonly key: MaterialSurface; readonly label: string }> = [
	{ key: "wall", label: "Wall" },
	{ key: "roof", label: "Roof" },
	{ key: "glass", label: "Glass" },
	{ key: "trim", label: "Trim" },
]

function resolvedBuildingConfig(config: LookBuildingsConfig | undefined): Required<LookBuildingsConfig> {
	return {
		lightRamp: config?.lightRamp ?? DEFAULT_BUILDINGS_LOOK.lightRamp,
		roofLighting: config?.roofLighting ?? DEFAULT_BUILDINGS_LOOK.roofLighting,
		groundAO: config?.groundAO ?? DEFAULT_BUILDINGS_LOOK.groundAO,
		edgeCrease: config?.edgeCrease ?? DEFAULT_BUILDINGS_LOOK.edgeCrease,
		glass: config?.glass ?? DEFAULT_BUILDINGS_LOOK.glass,
		materialTones: {
			...DEFAULT_BUILDINGS_LOOK.materialTones,
			...config?.materialTones,
		},
	}
}

/**
 * MapLibre GL JS `IControl` for interactive Look Dev editing of `LookConfig.buildings`
 * and shared lighting colors.
 */
export class BuildingsControl {
	readonly #store: SceneLookStore
	readonly #initialOpen: boolean
	#container: HTMLDivElement | null = null
	#unsubscribe: (() => void) | null = null

	constructor(options: BuildingsControlOptions = {}) {
		this.#store = options.store ?? new SceneLookStore()
		this.#initialOpen = Boolean(options.initialOpen)
	}

	/**
	 * Mounts the buildings Look Dev control onto `map`.
	 */
	onAdd(_map: SceneControlMap): HTMLElement {
		const shell = createControlShell({
			buttonLabel: "Bldg",
			title: "Buildings Look Dev",
			testID: "buildings-control",
			initialOpen: this.#initialOpen,
		})

		const store = this.#store
		const initial = resolvedBuildingConfig(store.config.buildings)

		const patchBuildings = (partial: Partial<LookBuildingsConfig>) => {
			store.update({ buildings: { ...store.config.buildings, ...partial } })
		}

		// Light ramp section with 3-stop visual gradient bar.
		const rampBar = document.createElement("div")
		rampBar.style.cssText = "height:12px;border-radius:4px;border:1px solid #cbd5e1;margin-bottom:6px;"

		const updateRampBar = (shadowHex: string, midHex: string, keyHex: string) => {
			rampBar.style.background = `linear-gradient(90deg, ${shadowHex} 0%, ${midHex} 50%, ${keyHex} 100%)`
		}

		const shadowSwatch = createColorRow({
			label: "Shadow",
			value: store.config.lighting.shadowColor,
			onInput: (shadowColor) => store.update({ lighting: { shadowColor } }),
		})

		const midtoneSwatch = createColorRow({
			label: "Midtone",
			value: initial.lightRamp.midtoneColor,
			onInput: (midtoneColor) => {
				const cur = resolvedBuildingConfig(store.config.buildings).lightRamp
				patchBuildings({ lightRamp: { ...cur, midtoneColor } })
			},
		})

		const keySwatch = createColorRow({
			label: "Lit Key",
			value: store.config.lighting.keyColor,
			onInput: (keyColor) => store.update({ lighting: { keyColor } }),
		})

		const wrapBiasRow = createSliderRow({
			label: "Shadow Softness",
			min: 0,
			max: 1.2,
			step: 0.02,
			value: initial.lightRamp.wrapBias,
			onInput: (wrapBias) => {
				const cur = resolvedBuildingConfig(store.config.buildings).lightRamp
				patchBuildings({ lightRamp: { ...cur, wrapBias } })
			},
		})

		const rolloffRow = createSliderRow({
			label: "Highlight Rolloff",
			min: 0,
			max: 2,
			step: 0.05,
			value: initial.lightRamp.highlightRolloff,
			onInput: (highlightRolloff) => {
				const cur = resolvedBuildingConfig(store.config.buildings).lightRamp
				patchBuildings({ lightRamp: { ...cur, highlightRolloff } })
			},
		})

		shell.body.append(rampBar, shadowSwatch.row, midtoneSwatch.row, keySwatch.row, wrapBiasRow.row, rolloffRow.row)

		// Roof and ground shadow section.
		const roofSection = document.createElement("div")
		roofSection.className = "mw-scene-ctrl__section"

		const roofShadowSwatch = createColorRow({
			label: "Roof Shadow",
			value: initial.roofLighting.shadowColor,
			onInput: (shadowColor) => {
				const cur = resolvedBuildingConfig(store.config.buildings).roofLighting
				patchBuildings({ roofLighting: { ...cur, shadowColor } })
			},
		})

		const roofLitSwatch = createColorRow({
			label: "Roof Lit",
			value: initial.roofLighting.litColor,
			onInput: (litColor) => {
				const cur = resolvedBuildingConfig(store.config.buildings).roofLighting
				patchBuildings({ roofLighting: { ...cur, litColor } })
			},
		})

		const roofContrastRow = createSliderRow({
			label: "Roof Contrast",
			min: 0.2,
			max: 2,
			step: 0.05,
			value: initial.roofLighting.contrast,
			onInput: (contrast) => {
				const cur = resolvedBuildingConfig(store.config.buildings).roofLighting
				patchBuildings({ roofLighting: { ...cur, contrast } })
			},
		})

		const groundShadowSwatch = createColorRow({
			label: "Cast Shadow",
			value: store.config.lighting.groundShadowColor,
			onInput: (groundShadowColor) => store.update({ lighting: { groundShadowColor } }),
		})

		const groundShadowAlphaRow = createSliderRow({
			label: "Shadow Opacity",
			min: 0,
			max: 0.7,
			step: 0.02,
			value: store.config.lighting.groundShadowAlpha,
			onInput: (groundShadowAlpha) => store.update({ lighting: { groundShadowAlpha } }),
		})

		roofSection.append(
			roofShadowSwatch.row,
			roofLitSwatch.row,
			roofContrastRow.row,
			groundShadowSwatch.row,
			groundShadowAlphaRow.row
		)

		shell.body.append(roofSection)

		// Ground contact AO and edge crease section.
		const aoSection = document.createElement("div")
		aoSection.className = "mw-scene-ctrl__section"

		const aoStrengthRow = createSliderRow({
			label: "Ground AO",
			min: 0,
			max: 1,
			step: 0.05,
			value: initial.groundAO.strength,
			onInput: (strength) => {
				const cur = resolvedBuildingConfig(store.config.buildings).groundAO
				patchBuildings({ groundAO: { ...cur, strength } })
			},
		})

		const aoHeightRow = createSliderRow({
			label: "AO Height (m)",
			min: 1,
			max: 24,
			step: 0.5,
			value: initial.groundAO.heightMeters,
			format: (v) => `${v.toFixed(1)}m`,
			onInput: (heightMeters) => {
				const cur = resolvedBuildingConfig(store.config.buildings).groundAO
				patchBuildings({ groundAO: { ...cur, heightMeters } })
			},
		})

		const aoColorSwatch = createColorRow({
			label: "AO Tint",
			value: initial.groundAO.color,
			onInput: (color) => {
				const cur = resolvedBuildingConfig(store.config.buildings).groundAO
				patchBuildings({ groundAO: { ...cur, color } })
			},
		})

		const creaseStrengthRow = createSliderRow({
			label: "Edge Crease",
			min: 0,
			max: 1.8,
			step: 0.05,
			value: initial.edgeCrease.strength,
			onInput: (strength) => {
				const cur = resolvedBuildingConfig(store.config.buildings).edgeCrease
				patchBuildings({ edgeCrease: { ...cur, strength } })
			},
		})

		const creaseColorSwatch = createColorRow({
			label: "Crease Tint",
			value: initial.edgeCrease.color,
			onInput: (color) => {
				const cur = resolvedBuildingConfig(store.config.buildings).edgeCrease
				patchBuildings({ edgeCrease: { ...cur, color } })
			},
		})

		aoSection.append(
			aoStrengthRow.row,
			aoHeightRow.row,
			aoColorSwatch.row,
			creaseStrengthRow.row,
			creaseColorSwatch.row
		)

		shell.body.append(aoSection)

		// Glass finish section.
		const glassSection = document.createElement("div")
		glassSection.className = "mw-scene-ctrl__section"

		const glassReflectRow = createSliderRow({
			label: "Sky Reflection",
			min: 0,
			max: 1,
			step: 0.02,
			value: initial.glass.skyReflectivity,
			onInput: (skyReflectivity) => {
				const cur = resolvedBuildingConfig(store.config.buildings).glass
				patchBuildings({ glass: { ...cur, skyReflectivity } })
			},
		})

		const glassTintSwatch = createColorRow({
			label: "Glass Sky Tint",
			value: initial.glass.skyTintColor,
			onInput: (skyTintColor) => {
				const cur = resolvedBuildingConfig(store.config.buildings).glass
				patchBuildings({ glass: { ...cur, skyTintColor } })
			},
		})

		const glassSpecRow = createSliderRow({
			label: "Sun Specular",
			min: 0,
			max: 2,
			step: 0.05,
			value: initial.glass.sunSpecularStrength,
			onInput: (sunSpecularStrength) => {
				const cur = resolvedBuildingConfig(store.config.buildings).glass
				patchBuildings({ glass: { ...cur, sunSpecularStrength } })
			},
		})

		const glassRecessRow = createSliderRow({
			label: "Window Recess",
			min: 0,
			max: 0.8,
			step: 0.02,
			value: initial.glass.recessShadowStrength,
			onInput: (recessShadowStrength) => {
				const cur = resolvedBuildingConfig(store.config.buildings).glass
				patchBuildings({ glass: { ...cur, recessShadowStrength } })
			},
		})

		const glassGlowRow = createSliderRow({
			label: "Night Glow",
			min: 0,
			max: 2,
			step: 0.05,
			value: initial.glass.emissiveStrength,
			onInput: (emissiveStrength) => {
				const cur = resolvedBuildingConfig(store.config.buildings).glass
				patchBuildings({ glass: { ...cur, emissiveStrength } })
			},
		})

		const glassGlowSwatch = createColorRow({
			label: "Glow Tint",
			value: initial.glass.emissiveColor,
			onInput: (emissiveColor) => {
				const cur = resolvedBuildingConfig(store.config.buildings).glass
				patchBuildings({ glass: { ...cur, emissiveColor } })
			},
		})

		glassSection.append(
			glassReflectRow.row,
			glassTintSwatch.row,
			glassSpecRow.row,
			glassRecessRow.row,
			glassGlowRow.row,
			glassGlowSwatch.row
		)

		shell.body.append(glassSection)

		// Collapsible OKLab material envelope editor.
		const toneDetails = document.createElement("details")
		toneDetails.className = "mw-scene-ctrl__section"
		const toneSummary = document.createElement("summary")
		toneSummary.textContent = "Material Envelope (OKLab)"
		toneSummary.style.cssText = "cursor:pointer;font-size:11px;font-weight:600;margin-bottom:6px;color:#334155;"
		toneDetails.append(toneSummary)

		let activeSurface: MaterialSurface = "wall"
		const surfaceRow = document.createElement("div")
		surfaceRow.className = "mw-scene-ctrl__row"
		const surfaceLabel = document.createElement("label")
		surfaceLabel.textContent = "Surface"
		const surfaceSelect = document.createElement("select")
		surfaceSelect.setAttribute("aria-label", "Building material surface")

		for (const item of MATERIAL_SURFACES) {
			const opt = document.createElement("option")
			opt.value = item.key
			opt.textContent = item.label
			surfaceSelect.append(opt)
		}

		surfaceRow.append(surfaceLabel, surfaceSelect)

		const readSurfaceTone = (surface: MaterialSurface): HighKeyToneOptions => {
			const tones = resolvedBuildingConfig(store.config.buildings).materialTones

			return tones[surface] ?? DEFAULT_BUILDINGS_LOOK.materialTones[surface]!
		}

		const updateSurfaceTone = (patch: Partial<HighKeyToneOptions>) => {
			const tones = resolvedBuildingConfig(store.config.buildings).materialTones
			const current = readSurfaceTone(activeSurface)

			patchBuildings({
				materialTones: {
					...tones,
					[activeSurface]: { ...current, ...patch },
				},
			})
		}

		const minLRow = createSliderRow({
			label: "Min Lightness",
			min: 0.1,
			max: 0.95,
			step: 0.02,
			value: readSurfaceTone("wall").minL,
			onInput: (minL) => updateSurfaceTone({ minL }),
		})

		const maxLRow = createSliderRow({
			label: "Max Lightness",
			min: 0.2,
			max: 1,
			step: 0.02,
			value: readSurfaceTone("wall").maxL,
			onInput: (maxL) => updateSurfaceTone({ maxL }),
		})

		const chromaScaleRow = createSliderRow({
			label: "Chroma Scale",
			min: 0,
			max: 2.5,
			step: 0.05,
			value: readSurfaceTone("wall").chromaScale,
			onInput: (chromaScale) => updateSurfaceTone({ chromaScale }),
		})

		const maxChromaRow = createSliderRow({
			label: "Max Chroma",
			min: 0,
			max: 0.3,
			step: 0.005,
			value: readSurfaceTone("wall").maxChroma,
			format: (v) => v.toFixed(3),
			onInput: (maxChroma) => updateSurfaceTone({ maxChroma }),
		})

		const syncSurfaceSliders = () => {
			const tone = readSurfaceTone(activeSurface)
			minLRow.setValue(tone.minL)
			maxLRow.setValue(tone.maxL)
			chromaScaleRow.setValue(tone.chromaScale)
			maxChromaRow.setValue(tone.maxChroma)
		}

		surfaceSelect.addEventListener("change", () => {
			activeSurface = surfaceSelect.value as MaterialSurface
			syncSurfaceSliders()
		})

		const resetRow = document.createElement("div")
		resetRow.className = "mw-scene-ctrl__buttons"
		const resetBtn = document.createElement("button")
		resetBtn.type = "button"
		resetBtn.className = "mw-scene-ctrl__btn"
		resetBtn.textContent = "Reset Buildings"

		resetBtn.addEventListener("click", () => {
			store.update({ buildings: DEFAULT_BUILDINGS_LOOK })
		})

		resetRow.append(resetBtn)
		toneDetails.append(surfaceRow, minLRow.row, maxLRow.row, chromaScaleRow.row, maxChromaRow.row, resetRow)
		shell.body.append(toneDetails)

		const syncUI = (resolved: ResolvedSceneLook) => {
			const cfg = resolvedBuildingConfig(resolved.config.buildings)
			const { lighting } = resolved.config
			updateRampBar(lighting.shadowColor, cfg.lightRamp.midtoneColor, lighting.keyColor)
			shadowSwatch.setValue(lighting.shadowColor)
			midtoneSwatch.setValue(cfg.lightRamp.midtoneColor)
			keySwatch.setValue(lighting.keyColor)
			wrapBiasRow.setValue(cfg.lightRamp.wrapBias)
			rolloffRow.setValue(cfg.lightRamp.highlightRolloff)

			roofShadowSwatch.setValue(cfg.roofLighting.shadowColor)
			roofLitSwatch.setValue(cfg.roofLighting.litColor)
			roofContrastRow.setValue(cfg.roofLighting.contrast)
			groundShadowSwatch.setValue(lighting.groundShadowColor)
			groundShadowAlphaRow.setValue(lighting.groundShadowAlpha)

			aoStrengthRow.setValue(cfg.groundAO.strength)
			aoHeightRow.setValue(cfg.groundAO.heightMeters)
			aoColorSwatch.setValue(cfg.groundAO.color)
			creaseStrengthRow.setValue(cfg.edgeCrease.strength)
			creaseColorSwatch.setValue(cfg.edgeCrease.color)

			glassReflectRow.setValue(cfg.glass.skyReflectivity)
			glassTintSwatch.setValue(cfg.glass.skyTintColor)
			glassSpecRow.setValue(cfg.glass.sunSpecularStrength)
			glassRecessRow.setValue(cfg.glass.recessShadowStrength)
			glassGlowRow.setValue(cfg.glass.emissiveStrength)
			glassGlowSwatch.setValue(cfg.glass.emissiveColor)

			syncSurfaceSliders()
			shell.readout.textContent = `glow ${cfg.glass.emissiveStrength.toFixed(1)}`
		}

		syncUI(store.resolved)
		this.#unsubscribe = store.subscribe(syncUI)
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
	}
}
