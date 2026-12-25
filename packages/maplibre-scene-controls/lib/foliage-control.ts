// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-React MapLibre `IControl` for live foliage palette editing, drag-and-drop Blender
 * `.glb` archetype hot-swap, density scaling, and 24-tree lineup QA.
 *
 * Keeps `@mailwoman/maplibre-scene-controls` decoupled from private `packages/earth`
 * through injected archetype descriptors and callbacks.
 */

import type { SceneLookStore } from "@mailwoman/cartographer/look"

import { createColorRow, createControlShell, createSliderRow, type SceneControlMap } from "#shell"

/**
 * Metadata for one foliage archetype slot passed by the host map application.
 */
export interface FoliageArchetypeDescriptor {
	readonly id: number
	readonly slug: string
	readonly naturalAspect: number
}

/**
 * Stats returned after the host parses and swaps a dropped `.glb` model.
 */
export interface FoliageDropResult {
	readonly triangleCount: number
	readonly vertexCount: number
	readonly naturalAspect: number
}

/**
 * Ecosystem camera bookmark for rapid visual spot-checking.
 */
export interface FoliageCameraBookmark {
	readonly label: string
	readonly lat: number
	readonly lon: number
	readonly zoom: number
	readonly pitch: number
}

/**
 * Options for {@link FoliageControl}.
 */
export interface FoliageControlOptions {
	readonly store: SceneLookStore
	readonly archetypes: readonly FoliageArchetypeDescriptor[]
	readonly defaultPaletteHex: readonly string[]
	readonly swatchLabels: readonly string[]
	readonly onDropGLB: (archetypeID: number, bytes: Uint8Array) => Promise<FoliageDropResult>
	readonly onResetArchetype: (archetypeID: number) => void
	readonly onLineupToggle: (enabled: boolean) => void
	readonly bookmarks?: readonly FoliageCameraBookmark[]
	readonly initialOpen?: boolean
}

const DEFAULT_BOOKMARKS: readonly FoliageCameraBookmark[] = [
	{ label: "Central Park", lat: 40.7712, lon: -73.9742, zoom: 16.4, pitch: 58 },
	{ label: "Florida Keys", lat: 24.6615, lon: -81.274, zoom: 16.2, pitch: 60 },
	{ label: "Swiss Alps", lat: 46.5935, lon: 7.9091, zoom: 15.8, pitch: 62 },
	{ label: "Tokyo Ave", lat: 35.6652, lon: 139.7125, zoom: 16.6, pitch: 55 },
]

/**
 * MapLibre GL JS `IControl` for Look Dev foliage palette tuning and Blender `.glb` archetype hot-swap.
 */
export class FoliageControl {
	readonly #options: FoliageControlOptions
	#map: SceneControlMap | null = null
	#container: HTMLDivElement | null = null
	#unsubscribe: (() => void) | null = null

	constructor(options: FoliageControlOptions) {
		this.#options = options
	}

	/**
	 * Mounts the foliage Look Dev control onto `map`.
	 */
	onAdd(map: SceneControlMap): HTMLElement {
		this.#map = map

		const shell = createControlShell({
			buttonLabel: "Trees",
			title: "Foliage Look Dev",
			testID: "foliage-control",
			initialOpen: this.#options.initialOpen,
		})

		const store = this.#options.store

		const setSwatch = (index: number, hex: string) => {
			const next = [...(store.config.foliage?.palette ?? this.#options.defaultPaletteHex)]
			next[index] = hex
			store.update({ foliage: { ...store.config.foliage, palette: next } })
		}

		const status = document.createElement("p")
		status.className = "mw-scene-ctrl__status"

		const setStatus = (text: string, isError = false) => {
			status.textContent = text
			status.classList.toggle("mw-scene-ctrl__status--error", isError)
		}

		// Density and 24-tree lineup controls.
		const densityRow = createSliderRow({
			label: "Density",
			min: 0.1,
			max: 2,
			step: 0.05,
			value: store.config.foliage?.densityScale ?? 1,
			onInput: (densityScale) => {
				store.update({ foliage: { ...store.config.foliage, densityScale } })
			},
		})

		const topButtons = document.createElement("div")
		topButtons.className = "mw-scene-ctrl__buttons"

		let lineupOn = false
		const lineupBtn = document.createElement("button")
		lineupBtn.type = "button"
		lineupBtn.className = "mw-scene-ctrl__btn"
		lineupBtn.textContent = "24-Tree Lineup"

		lineupBtn.addEventListener("click", () => {
			lineupOn = !lineupOn
			lineupBtn.classList.toggle("mw-scene-ctrl__btn--active", lineupOn)
			this.#options.onLineupToggle(lineupOn)
		})

		topButtons.append(lineupBtn)

		for (const bm of this.#options.bookmarks ?? DEFAULT_BOOKMARKS) {
			const bmBtn = document.createElement("button")
			bmBtn.type = "button"
			bmBtn.className = "mw-scene-ctrl__btn"
			bmBtn.textContent = bm.label

			bmBtn.addEventListener("click", () => {
				this.#map?.jumpTo?.({ center: [bm.lon, bm.lat], zoom: bm.zoom, pitch: bm.pitch })
			})

			topButtons.append(bmBtn)
		}

		shell.body.append(densityRow.row, topButtons)

		// Blender .glb drag-and-drop hot-swap section.
		const glbSection = document.createElement("div")
		glbSection.className = "mw-scene-ctrl__section"

		const archRow = document.createElement("div")
		archRow.className = "mw-scene-ctrl__row"
		const archLabel = document.createElement("label")
		archLabel.textContent = "Archetype"
		const archSelect = document.createElement("select")
		archSelect.setAttribute("aria-label", "Target foliage archetype")

		for (const arch of this.#options.archetypes) {
			const opt = document.createElement("option")
			opt.value = String(arch.id)
			opt.textContent = `${arch.slug} (${arch.naturalAspect.toFixed(2)})`
			archSelect.append(opt)
		}

		archRow.append(archLabel, archSelect)

		const dropArea = document.createElement("div")

		dropArea.style.cssText =
			"border:1px dashed #94a3b8;border-radius:6px;padding:8px;text-align:center;cursor:pointer;margin-top:4px;font-size:11px;color:#475569;"

		dropArea.textContent = "Drop Blender .glb here or click to browse"

		const fileInput = document.createElement("input")
		fileInput.type = "file"
		fileInput.accept = ".glb,model/gltf-binary"
		fileInput.hidden = true

		const handleFile = async (file: File) => {
			const targetID = Number(archSelect.value)
			const baseline = this.#options.archetypes.find((a) => a.id === targetID)

			try {
				const bytes = new Uint8Array(await file.arrayBuffer())
				const stats = await this.#options.onDropGLB(targetID, bytes)
				const baselineText = baseline ? ` (base ${baseline.naturalAspect.toFixed(2)})` : ""

				setStatus(
					`Swapped ${baseline?.slug ?? targetID}: ${stats.triangleCount} tris, ${stats.vertexCount} verts, aspect ${stats.naturalAspect.toFixed(2)}${baselineText}.`
				)
			} catch (error) {
				setStatus(error instanceof Error ? error.message : "Failed to load GLB.", true)
			}
		}

		dropArea.addEventListener("click", () => fileInput.click())

		dropArea.addEventListener("dragover", (event) => {
			event.preventDefault()
			dropArea.style.borderColor = "#1d4ed8"
		})

		dropArea.addEventListener("dragleave", () => {
			dropArea.style.borderColor = "#94a3b8"
		})

		dropArea.addEventListener("drop", (event) => {
			event.preventDefault()
			dropArea.style.borderColor = "#94a3b8"
			const file = event.dataTransfer?.files[0]

			if (file) {
				void handleFile(file)
			}
		})

		fileInput.addEventListener("change", () => {
			const file = fileInput.files?.[0]

			if (file) {
				void handleFile(file)
			}

			fileInput.value = ""
		})

		const glbButtons = document.createElement("div")
		glbButtons.className = "mw-scene-ctrl__buttons"
		const resetMeshBtn = document.createElement("button")
		resetMeshBtn.type = "button"
		resetMeshBtn.className = "mw-scene-ctrl__btn"
		resetMeshBtn.textContent = "Reset Mesh"

		resetMeshBtn.addEventListener("click", () => {
			const targetID = Number(archSelect.value)
			this.#options.onResetArchetype(targetID)
			setStatus(`Restored baked MWF1 mesh for archetype ${targetID}.`)
		})

		glbButtons.append(resetMeshBtn)
		glbSection.append(archRow, dropArea, fileInput, glbButtons, status)
		shell.body.append(glbSection)

		// 12-swatch foliage palette editor.
		const paletteSection = document.createElement("div")
		paletteSection.className = "mw-scene-ctrl__section"
		const initialPalette = store.config.foliage?.palette ?? this.#options.defaultPaletteHex

		const swatchRows = this.#options.defaultPaletteHex.map((fallbackHex, idx) => {
			const row = createColorRow({
				label: this.#options.swatchLabels[idx] ?? `Tone ${idx}`,
				value: initialPalette[idx] ?? fallbackHex,
				onInput: (hex) => setSwatch(idx, hex),
			})

			paletteSection.append(row.row)

			return row
		})

		const palButtons = document.createElement("div")
		palButtons.className = "mw-scene-ctrl__buttons"

		const resetPalBtn = document.createElement("button")
		resetPalBtn.type = "button"
		resetPalBtn.className = "mw-scene-ctrl__btn"
		resetPalBtn.textContent = "Reset Palette"

		resetPalBtn.addEventListener("click", () => {
			store.update({ foliage: { ...store.config.foliage, palette: [...this.#options.defaultPaletteHex] } })
			setStatus("Restored default 12-swatch palette.")
		})

		palButtons.append(resetPalBtn)
		paletteSection.append(palButtons)
		shell.body.append(paletteSection)

		this.#unsubscribe = store.subscribe((resolved) => {
			const pal = resolved.config.foliage?.palette ?? this.#options.defaultPaletteHex
			densityRow.setValue(resolved.config.foliage?.densityScale ?? 1)

			for (let i = 0; i < swatchRows.length; i++) {
				swatchRows[i]!.setValue(pal[i] ?? this.#options.defaultPaletteHex[i]!)
			}
		})

		shell.readout.textContent = `${this.#options.archetypes.length} meshes`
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
