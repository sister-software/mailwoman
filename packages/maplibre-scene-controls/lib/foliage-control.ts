// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Headless panel builder and standalone MapLibre `IControl` for live foliage palette editing,
 * drag-and-drop Blender `.glb` archetype hot-swap, density scaling, and 24-tree lineup QA.
 *
 * Keeps `@mailwoman/maplibre-scene-controls` decoupled from private `packages/earth`
 * through injected archetype descriptors and callbacks.
 */

import type { SceneLookStore } from "@mailwoman/cartographer/look"

import {
	BaseSceneControl,
	createColorRow,
	createPanelRoot,
	createSliderRow,
	nextControlID,
	type SceneControlBaseOptions,
	type ScenePanelHandle,
} from "#shell"
import type { SceneControlMap } from "#sync"

/**
 * Metadata for one foliage archetype slot passed by the host map application.
 *
 * @public
 */
export interface FoliageArchetypeDescriptor {
	readonly id: number
	readonly slug: string
	readonly naturalAspect: number
}

/**
 * Stats returned after the host parses and swaps a dropped `.glb` model.
 *
 * @public
 */
export interface FoliageDropResult {
	readonly triangleCount: number
	readonly vertexCount: number
	readonly naturalAspect: number
}

/**
 * Ecosystem camera bookmark for rapid visual spot-checking.
 *
 * @public
 */
export interface FoliageCameraBookmark {
	readonly label: string
	readonly lat: number
	readonly lon: number
	readonly zoom: number
	readonly pitch: number
}

/**
 * Options for mounting a headless foliage Look Dev panel via {@link mountFoliagePanel}.
 *
 * @public
 */
export interface FoliagePanelOptions {
	readonly store: SceneLookStore
	readonly map?: SceneControlMap | null
	readonly archetypes: readonly FoliageArchetypeDescriptor[]
	readonly defaultPaletteHex: readonly string[]
	readonly swatchLabels: readonly string[]
	readonly onDropGLB: (archetypeID: number, bytes: Uint8Array) => Promise<FoliageDropResult>
	readonly onResetArchetype: (archetypeID: number) => void
	readonly onLineupToggle: (enabled: boolean) => void
	/**
	 * Reads current 24-tree lineup state from the host layer so button state stays accurate on remount.
	 */
	readonly getLineupEnabled?: () => boolean
	readonly bookmarks?: readonly FoliageCameraBookmark[]
}

/**
 * Options for standalone {@link FoliageControl}.
 *
 * @public
 */
export interface FoliageControlOptions extends FoliagePanelOptions, SceneControlBaseOptions {}

const DEFAULT_BOOKMARKS: readonly FoliageCameraBookmark[] = [
	{ label: "Central Park", lat: 40.7712, lon: -73.9742, zoom: 16.4, pitch: 58 },
	{ label: "Florida Keys", lat: 24.6615, lon: -81.274, zoom: 16.2, pitch: 60 },
	{ label: "Swiss Alps", lat: 46.5935, lon: 7.9091, zoom: 15.8, pitch: 62 },
	{ label: "Tokyo Ave", lat: 35.6652, lon: 139.7125, zoom: 16.6, pitch: 55 },
]

function buildFoliagePanelContent(
	body: HTMLElement,
	readout: HTMLSpanElement,
	options: FoliagePanelOptions
): () => void {
	const { store, map } = options

	const setSwatch = (index: number, hex: string) => {
		const next = [...(store.config.foliage?.palette ?? options.defaultPaletteHex)]
		next[index] = hex
		store.update({ foliage: { ...store.config.foliage, palette: next } })
	}

	const status = document.createElement("p")
	status.className = "mw-scene-ctrl__status"
	status.setAttribute("role", "status")
	status.setAttribute("aria-live", "polite")

	const setStatus = (text: string, isError = false) => {
		status.textContent = text
		status.classList.toggle("mw-scene-ctrl__status--error", isError)
	}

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

	let lineupOn = Boolean(options.getLineupEnabled?.())
	const lineupBtn = document.createElement("button")
	lineupBtn.type = "button"
	lineupBtn.className = "mw-scene-ctrl__btn"
	lineupBtn.textContent = "24-Tree Lineup"
	lineupBtn.classList.toggle("mw-scene-ctrl__btn--active", lineupOn)
	lineupBtn.setAttribute("aria-pressed", String(lineupOn))

	lineupBtn.addEventListener("click", () => {
		lineupOn = !lineupOn
		lineupBtn.classList.toggle("mw-scene-ctrl__btn--active", lineupOn)
		lineupBtn.setAttribute("aria-pressed", String(lineupOn))
		options.onLineupToggle(lineupOn)
	})

	topButtons.append(lineupBtn)

	for (const bm of options.bookmarks ?? DEFAULT_BOOKMARKS) {
		const bmBtn = document.createElement("button")
		bmBtn.type = "button"
		bmBtn.className = "mw-scene-ctrl__btn"
		bmBtn.textContent = bm.label

		bmBtn.addEventListener("click", () => {
			map?.jumpTo?.({ center: [bm.lon, bm.lat], zoom: bm.zoom, pitch: bm.pitch })
		})

		topButtons.append(bmBtn)
	}

	body.append(densityRow.row, topButtons)

	const glbSection = document.createElement("div")
	glbSection.className = "mw-scene-ctrl__section"

	const archSelectID = nextControlID("archetype")
	const archRow = document.createElement("div")
	archRow.className = "mw-scene-ctrl__row"

	const archLabel = document.createElement("label")
	archLabel.htmlFor = archSelectID
	archLabel.textContent = "Archetype"

	const archSelect = document.createElement("select")
	archSelect.id = archSelectID

	for (const arch of options.archetypes) {
		const opt = document.createElement("option")
		opt.value = String(arch.id)
		opt.textContent = `${arch.slug} (${arch.naturalAspect.toFixed(2)})`
		archSelect.append(opt)
	}

	archRow.append(archLabel, archSelect)

	const dropArea = document.createElement("button")
	dropArea.type = "button"
	dropArea.className = "mw-scene-ctrl__dropzone"
	dropArea.textContent = "Drop Blender .glb here or press Enter to browse"

	const fileInput = document.createElement("input")
	fileInput.type = "file"
	fileInput.accept = ".glb,model/gltf-binary"
	fileInput.hidden = true

	const handleFile = async (file: File) => {
		const targetID = Number(archSelect.value)
		const baseline = options.archetypes.find((a) => a.id === targetID)

		try {
			const bytes = new Uint8Array(await file.arrayBuffer())
			const stats = await options.onDropGLB(targetID, bytes)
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
		dropArea.classList.add("mw-scene-ctrl__dropzone--dragover")
	})

	dropArea.addEventListener("dragleave", () => {
		dropArea.classList.remove("mw-scene-ctrl__dropzone--dragover")
	})

	dropArea.addEventListener("drop", (event) => {
		event.preventDefault()
		dropArea.classList.remove("mw-scene-ctrl__dropzone--dragover")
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
		options.onResetArchetype(targetID)
		setStatus(`Restored baked MWF1 mesh for archetype ${targetID}.`)
	})

	glbButtons.append(resetMeshBtn)
	glbSection.append(archRow, dropArea, fileInput, glbButtons, status)
	body.append(glbSection)

	const paletteSection = document.createElement("div")
	paletteSection.className = "mw-scene-ctrl__section"
	const initialPalette = store.config.foliage?.palette ?? options.defaultPaletteHex

	const swatchRows = options.defaultPaletteHex.map((fallbackHex, idx) => {
		const row = createColorRow({
			label: options.swatchLabels[idx] ?? `Tone ${idx}`,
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
		store.update({ foliage: { ...store.config.foliage, palette: [...options.defaultPaletteHex] } })
		setStatus("Restored default 12-swatch palette.")
	})

	palButtons.append(resetPalBtn)
	paletteSection.append(palButtons)
	body.append(paletteSection)

	readout.textContent = `${options.archetypes.length} meshes`

	return store.subscribe((resolved) => {
		const pal = resolved.config.foliage?.palette ?? options.defaultPaletteHex
		densityRow.setValue(resolved.config.foliage?.densityScale ?? 1)

		for (let i = 0; i < swatchRows.length; i++) {
			swatchRows[i]!.setValue(pal[i] ?? options.defaultPaletteHex[i]!)
		}
	})
}

/**
 * Mounts a headless foliage Look Dev panel suitable for embedding inside a host sheet or drawer.
 *
 * @public
 */
export function mountFoliagePanel(options: FoliagePanelOptions): ScenePanelHandle {
	const { root, readout } = createPanelRoot({ testID: "foliage-panel" })
	const disposeContent = buildFoliagePanelContent(root, readout, options)

	return {
		element: root,
		dispose() {
			disposeContent()
			root.remove()
		},
	}
}

/**
 * Standalone MapLibre GL JS `IControl` for foliage palette and `.glb` archetype hot-swap.
 *
 * @public
 */
export class FoliageControl extends BaseSceneControl {
	readonly #options: FoliageControlOptions

	constructor(options: FoliageControlOptions) {
		super(options.store, options)
		this.#options = options
	}

	/**
	 * Mounts the foliage Look Dev control onto `map`.
	 */
	onAdd(map: SceneControlMap): HTMLElement {
		return this.mountShell({ icon: "trees", title: "Foliage Look Dev", testID: "foliage-control" }, (shell) =>
			buildFoliagePanelContent(shell.body, shell.readout, {
				...this.#options,
				map,
			})
		)
	}
}
