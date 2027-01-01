// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Headless panel builder and standalone MapLibre `IControl` for live landmark inspection,
 * drag-and-drop Blender `.glb` hot-swap, before/after toggling, LOD forcing, and budget validation.
 */

import type { SceneLookStore } from "@mailwoman/cartographer/look"

import {
	BaseSceneControl,
	createPanelRoot,
	nextControlID,
	type SceneControlBaseOptions,
	type ScenePanelHandle,
} from "#shell"
import type { SceneControlMap } from "#sync"

/**
 * Metadata for one catalog landmark selectable in the Landmarks Look Dev panel.
 *
 * @public
 */
export interface LandmarkPreviewDescriptor {
	readonly id: string
	readonly name: string
	readonly lon: number
	readonly lat: number
	readonly heightM: number
	readonly lodCount: number
}

/**
 * Validation metrics returned after the host parses and uploads a dropped `.glb` landmark.
 *
 * @public
 */
export interface LandmarkDropResult {
	readonly triangleCount: number
	readonly vertexCount: number
	readonly widthM: number
	readonly depthM: number
	readonly heightM: number
	readonly minZM: number
	readonly hasVertexColor: boolean
	readonly warnings: readonly string[]
}

/**
 * Options for mounting a headless Landmarks Look Dev panel via {@link mountLandmarksPanel}.
 *
 * @public
 */
export interface LandmarksPanelOptions {
	readonly store: SceneLookStore
	readonly map?: SceneControlMap | null
	readonly landmarks: readonly LandmarkPreviewDescriptor[]
	readonly onDropGLB: (landmarkID: string, bytes: Uint8Array) => Promise<LandmarkDropResult>
	readonly onToggleOverride: (landmarkID: string, visible: boolean) => void
	readonly onResetLandmark: (landmarkID: string) => void
	readonly onSelectLOD: (landmarkID: string, lodIndex: number | null) => void
}

/**
 * Options for standalone {@link LandmarksControl}.
 *
 * @public
 */
export interface LandmarksControlOptions extends LandmarksPanelOptions, SceneControlBaseOptions {}

const HERO_PITCH_DEG = 55
const TOPDOWN_PITCH_DEG = 0
const DEFAULT_HERO_ZOOM = 16.4
const TALL_LANDMARK_ZOOM = 15.6
const TALL_LANDMARK_THRESHOLD_M = 140

function buildLandmarksPanelContent(
	body: HTMLElement,
	readout: HTMLSpanElement,
	options: LandmarksPanelOptions
): () => void {
	const { map, landmarks } = options
	const sorted = [...landmarks].toSorted((a, b) => a.name.localeCompare(b.name))
	const hasOverride = new Set<string>()
	const overrideVisible = new Map<string, boolean>()

	const status = document.createElement("p")
	status.className = "mw-scene-ctrl__status"
	status.setAttribute("role", "status")
	status.setAttribute("aria-live", "polite")

	const setStatus = (text: string, isError = false) => {
		status.textContent = text
		status.classList.toggle("mw-scene-ctrl__status--error", isError)
	}

	const selectID = nextControlID("landmark")
	const selectRow = document.createElement("div")
	selectRow.className = "mw-scene-ctrl__row"

	const selectLabel = document.createElement("label")
	selectLabel.htmlFor = selectID
	selectLabel.textContent = "Landmark"

	const select = document.createElement("select")
	select.id = selectID

	for (const lm of sorted) {
		const opt = document.createElement("option")
		opt.value = lm.id
		opt.textContent = `${lm.name} (${Math.round(lm.heightM)} m)`
		select.append(opt)
	}

	selectRow.append(selectLabel, select)

	const currentLandmark = () => sorted.find((lm) => lm.id === select.value) ?? sorted[0]

	const cameraButtons = document.createElement("div")
	cameraButtons.className = "mw-scene-ctrl__buttons"

	const flyToSelected = (pitch: number) => {
		const lm = currentLandmark()

		if (!lm) return

		const zoom = lm.heightM >= TALL_LANDMARK_THRESHOLD_M ? TALL_LANDMARK_ZOOM : DEFAULT_HERO_ZOOM
		map?.jumpTo?.({ center: [lm.lon, lm.lat], zoom, pitch })
	}

	const heroBtn = document.createElement("button")
	heroBtn.type = "button"
	heroBtn.className = "mw-scene-ctrl__btn"
	heroBtn.textContent = "Fly 55°"
	heroBtn.addEventListener("click", () => flyToSelected(HERO_PITCH_DEG))

	const topBtn = document.createElement("button")
	topBtn.type = "button"
	topBtn.className = "mw-scene-ctrl__btn"
	topBtn.textContent = "Top 0°"
	topBtn.addEventListener("click", () => flyToSelected(TOPDOWN_PITCH_DEG))

	cameraButtons.append(heroBtn, topBtn)

	const lodSelectID = nextControlID("landmark-lod")
	const lodRow = document.createElement("div")
	lodRow.className = "mw-scene-ctrl__row"

	const lodLabel = document.createElement("label")
	lodLabel.htmlFor = lodSelectID
	lodLabel.textContent = "LOD"

	const lodSelect = document.createElement("select")
	lodSelect.id = lodSelectID

	const syncLODOptions = () => {
		const lm = currentLandmark()
		const count = Math.max(1, lm?.lodCount ?? 1)
		lodSelect.replaceChildren()

		const autoOpt = document.createElement("option")
		autoOpt.value = "auto"
		autoOpt.textContent = "Auto (projected size)"
		lodSelect.append(autoOpt)

		for (let i = 0; i < count; i++) {
			const opt = document.createElement("option")
			opt.value = String(i)
			opt.textContent = `LOD ${i}`
			lodSelect.append(opt)
		}
	}

	lodSelect.addEventListener("change", () => {
		const lm = currentLandmark()

		if (!lm) return

		const forced = lodSelect.value === "auto" ? null : Number(lodSelect.value)
		options.onSelectLOD(lm.id, forced)
		setStatus(forced === null ? `${lm.name}: auto LOD active.` : `${lm.name}: locked to LOD ${forced}.`)
	})

	lodRow.append(lodLabel, lodSelect)

	const dropArea = document.createElement("button")
	dropArea.type = "button"
	dropArea.className = "mw-scene-ctrl__dropzone"
	dropArea.textContent = "Drop Blender .glb here or press Enter to browse"

	const fileInput = document.createElement("input")
	fileInput.type = "file"
	fileInput.accept = ".glb,model/gltf-binary"
	fileInput.hidden = true

	const compareBtn = document.createElement("button")
	compareBtn.type = "button"
	compareBtn.className = "mw-scene-ctrl__btn"
	compareBtn.textContent = "Showing Proposed"
	compareBtn.disabled = true
	compareBtn.setAttribute("aria-pressed", "true")

	const resetBtn = document.createElement("button")
	resetBtn.type = "button"
	resetBtn.className = "mw-scene-ctrl__btn"
	resetBtn.textContent = "Restore Original"
	resetBtn.disabled = true

	const syncActionButtons = () => {
		const lm = currentLandmark()
		const active = lm ? hasOverride.has(lm.id) : false
		const showing = lm ? (overrideVisible.get(lm.id) ?? true) : false
		compareBtn.disabled = !active
		resetBtn.disabled = !active
		compareBtn.textContent = showing ? "Showing Proposed" : "Showing Original"
		compareBtn.classList.toggle("mw-scene-ctrl__btn--active", active && showing)
		compareBtn.setAttribute("aria-pressed", String(active && showing))
		readout.textContent = lm ? `${lm.name}` : "No landmarks"
	}

	const handleFile = async (file: File) => {
		const lm = currentLandmark()

		if (!lm) return

		try {
			const bytes = new Uint8Array(await file.arrayBuffer())
			const stats = await options.onDropGLB(lm.id, bytes)
			hasOverride.add(lm.id)
			overrideVisible.set(lm.id, true)
			syncActionButtons()

			const dims = `${stats.widthM.toFixed(1)}×${stats.depthM.toFixed(1)}×${stats.heightM.toFixed(1)} m`
			const colorTag = stats.hasVertexColor ? "COLOR_0" : "no COLOR_0"
			const warnText = stats.warnings.length ? ` Warnings: ${stats.warnings.join(" ")}` : ""

			setStatus(
				`${lm.name}: ${stats.triangleCount} tris, ${stats.vertexCount} verts, ${dims}, minZ ${stats.minZM.toFixed(2)} m (${colorTag}).${warnText}`,
				stats.warnings.length > 0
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

	compareBtn.addEventListener("click", () => {
		const lm = currentLandmark()

		if (!lm || !hasOverride.has(lm.id)) return

		const nextVisible = !(overrideVisible.get(lm.id) ?? true)
		overrideVisible.set(lm.id, nextVisible)
		options.onToggleOverride(lm.id, nextVisible)
		syncActionButtons()
		setStatus(`${lm.name}: showing ${nextVisible ? "proposed GLB" : "original catalog model"}.`)
	})

	resetBtn.addEventListener("click", () => {
		const lm = currentLandmark()

		if (!lm) return

		hasOverride.delete(lm.id)
		overrideVisible.delete(lm.id)
		options.onResetLandmark(lm.id)
		options.onSelectLOD(lm.id, null)
		lodSelect.value = "auto"
		syncActionButtons()
		setStatus(`${lm.name}: restored original catalog model.`)
	})

	select.addEventListener("change", () => {
		syncLODOptions()
		syncActionButtons()
	})

	const actionButtons = document.createElement("div")
	actionButtons.className = "mw-scene-ctrl__buttons"
	actionButtons.append(compareBtn, resetBtn)

	const section = document.createElement("div")
	section.className = "mw-scene-ctrl__section"
	section.append(selectRow, cameraButtons, lodRow, dropArea, fileInput, actionButtons, status)
	body.append(section)

	syncLODOptions()
	syncActionButtons()

	return () => {
		for (const id of hasOverride) {
			options.onResetLandmark(id)
			options.onSelectLOD(id, null)
		}
	}
}

/**
 * Mounts the headless Landmarks Look Dev panel into a bare DOM root without a MapLibre wrapper.
 *
 * @public
 */
export function mountLandmarksPanel(options: LandmarksPanelOptions): ScenePanelHandle {
	const { root, readout } = createPanelRoot({ testID: "landmarks-panel" })
	const disposeContent = buildLandmarksPanelContent(root, readout, options)

	return {
		element: root,
		dispose() {
			disposeContent()
			root.remove()
		},
	}
}

/**
 * Standalone MapLibre `IControl` for live landmark `.glb` hot-swap and LOD inspection.
 *
 * @public
 */
export class LandmarksControl extends BaseSceneControl {
	readonly #options: LandmarksControlOptions

	constructor(options: LandmarksControlOptions) {
		super(options.store, options)
		this.#options = options
	}

	/**
	 * Mounts the Landmarks Look Dev control onto `map`.
	 */
	onAdd(map: SceneControlMap): HTMLElement {
		return this.mountShell({ icon: "buildings", title: "Landmarks Look Dev", testID: "landmarks-control" }, (shell) =>
			buildLandmarksPanelContent(shell.body, shell.readout, {
				...this.#options,
				map,
			})
		)
	}
}
