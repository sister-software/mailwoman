// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Headless panel builder and MapLibre `IControl` for zoom/pitch timelines and road palettes.
 */

import {
	DEFAULT_ROADS_LOOK,
	DEFAULT_TRANSITIONS_LOOK,
	type LookRoadColorPair,
	type LookRoadsConfig,
	type LookTransitionsConfig,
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
	setSceneControlDragging,
} from "#shell"
import { createTransitionsSweep, type SceneControlMap, type TransitionsSweepController } from "#sync"

/**
 * Options for mounting a headless transitions Look Dev panel via {@link mountTransitionsPanel}.
 *
 * @public
 */
export interface TransitionsPanelOptions {
	readonly store: SceneLookStore
	readonly map?: SceneControlMap | null
	/**
	 * Optional shared sweep controller so looping camera sweeps survive panel close and reopen.
	 */
	readonly sweep?: TransitionsSweepController
}

/**
 * Options for standalone {@link TransitionsControl}.
 *
 * @public
 */
export interface TransitionsControlOptions extends SceneControlBaseOptions {
	readonly store?: SceneLookStore
	readonly sweep?: TransitionsSweepController
}

type ZoomRangeKey =
	| "oceanShelfCrossfade"
	| "isobathFadeIn"
	| "isobathFadeOut"
	| "buildingPop"
	| "buildingOpacity"
	| "buildingMaterialMix"
	| "buildingWindowMix"
	| "buildingLightsFadeIn"
	| "buildingGroundShadow"
	| "roadAsphaltCrossfade"
	| "railFadeIn"
	| "treeFadeIn"

type RoadTierKey = "expressway" | "national" | "prefectural" | "local" | "service"

const ZOOM_MIN = 0
const ZOOM_MAX = 20
const PITCH_MIN = 0
const PITCH_MAX = 80
const NATIVE_TILE_TICKS = [11, 14, 15] as const

const ZOOM_TRACKS: ReadonlyArray<{ readonly key: ZoomRangeKey; readonly label: string }> = [
	{ key: "oceanShelfCrossfade", label: "Ocean Shelf" },
	{ key: "isobathFadeIn", label: "Isobath In" },
	{ key: "isobathFadeOut", label: "Isobath Out" },
	{ key: "buildingPop", label: "Bldg Pop" },
	{ key: "buildingOpacity", label: "Bldg Opacity" },
	{ key: "buildingMaterialMix", label: "Bldg Facade" },
	{ key: "buildingWindowMix", label: "Bldg Windows" },
	{ key: "buildingLightsFadeIn", label: "Bldg Lights" },
	{ key: "buildingGroundShadow", label: "Bldg Shadow" },
	{ key: "roadAsphaltCrossfade", label: "Road Asphalt" },
	{ key: "railFadeIn", label: "Rail Fade" },
	{ key: "treeFadeIn", label: "Tree Fade" },
]

const ROAD_TIERS: ReadonlyArray<{ readonly key: RoadTierKey; readonly label: string }> = [
	{ key: "expressway", label: "Expressway" },
	{ key: "national", label: "National" },
	{ key: "prefectural", label: "Prefectural" },
	{ key: "local", label: "Local" },
	{ key: "service", label: "Service" },
]

function clampRange(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value))
}

function createTimelineTrackRow(options: {
	readonly label: string
	readonly min: number
	readonly max: number
	readonly step: number
	readonly ticks: readonly number[]
	readonly value: readonly [number, number]
	readonly unit: string
	readonly activeDrags: Set<() => void>
	readonly onChange: (range: readonly [number, number]) => void
	readonly onScrubCamera: (pos: number) => void
}): {
	readonly row: HTMLDivElement
	readonly setRange: (range: readonly [number, number]) => void
	readonly setPlayhead: (pos: number) => void
} {
	const row = document.createElement("div")
	row.className = "mw-scene-ctrl__track-row"

	const labelEl = document.createElement("span")
	labelEl.className = "mw-scene-ctrl__track-label"
	labelEl.textContent = options.label
	labelEl.title = options.label

	const track = document.createElement("div")
	track.className = "mw-scene-ctrl__track"

	for (const tickVal of options.ticks) {
		const tick = document.createElement("div")
		tick.className = "mw-scene-ctrl__tick"
		tick.style.left = `${((tickVal - options.min) / (options.max - options.min)) * 100}%`
		tick.title = `Native tile tier ${tickVal}${options.unit}`
		track.append(tick)
	}

	const bar = document.createElement("div")
	bar.className = "mw-scene-ctrl__bar"

	const startHandle = document.createElement("div")
	startHandle.className = "mw-scene-ctrl__handle"
	startHandle.tabIndex = 0
	startHandle.setAttribute("role", "slider")
	startHandle.setAttribute("aria-label", `${options.label} start`)
	startHandle.setAttribute("aria-valuemin", String(options.min))
	startHandle.setAttribute("aria-valuemax", String(options.max))

	const endHandle = document.createElement("div")
	endHandle.className = "mw-scene-ctrl__handle"
	endHandle.tabIndex = 0
	endHandle.setAttribute("role", "slider")
	endHandle.setAttribute("aria-label", `${options.label} end`)
	endHandle.setAttribute("aria-valuemin", String(options.min))
	endHandle.setAttribute("aria-valuemax", String(options.max))

	const playhead = document.createElement("div")
	playhead.className = "mw-scene-ctrl__playhead"

	const readout = document.createElement("span")
	readout.className = "mw-scene-ctrl__readout mw-scene-ctrl__readout--track"

	track.append(bar, startHandle, endHandle, playhead)
	row.append(labelEl, track, readout)

	let range: readonly [number, number] = options.value

	const renderRange = () => {
		const span = options.max - options.min
		const leftPct = clampRange(((range[0] - options.min) / span) * 100, 0, 100)
		const rightPct = clampRange(((range[1] - options.min) / span) * 100, leftPct, 100)
		bar.style.left = `${leftPct}%`
		bar.style.width = `${Math.max(1.5, rightPct - leftPct)}%`
		startHandle.style.left = `${leftPct}%`
		endHandle.style.left = `${rightPct}%`
		startHandle.setAttribute("aria-valuenow", String(range[0]))
		startHandle.setAttribute("aria-valuetext", `${range[0].toFixed(1)}${options.unit}`)
		endHandle.setAttribute("aria-valuenow", String(range[1]))
		endHandle.setAttribute("aria-valuetext", `${range[1].toFixed(1)}${options.unit}`)
		readout.textContent = `${range[0].toFixed(1)}-${range[1].toFixed(1)}`
	}

	const nudgeHandle = (mode: "start" | "end", delta: number) => {
		const nextRaw = clampRange((mode === "start" ? range[0] : range[1]) + delta, options.min, options.max)
		const snapped = Number((Math.round(nextRaw / options.step) * options.step).toFixed(2))

		range =
			mode === "start"
				? [Math.min(snapped, range[1] - options.step), range[1]]
				: [range[0], Math.max(snapped, range[0] + options.step)]

		renderRange()
		options.onChange(range)
	}

	const attachHandleKeyboard = (mode: "start" | "end", handle: HTMLElement) => {
		handle.addEventListener("keydown", (event) => {
			const mult = event.shiftKey ? 5 : 1

			if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
				event.preventDefault()
				nudgeHandle(mode, -options.step * mult)
			} else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
				event.preventDefault()
				nudgeHandle(mode, options.step * mult)
			}
		})
	}

	attachHandleKeyboard("start", startHandle)
	attachHandleKeyboard("end", endHandle)

	const valueFromClientX = (clientX: number): number => {
		const rect = track.getBoundingClientRect()
		const frac = rect.width > 0 ? clampRange((clientX - rect.left) / rect.width, 0, 1) : 0
		const raw = options.min + frac * (options.max - options.min)

		return Number((Math.round(raw / options.step) * options.step).toFixed(2))
	}

	const attachDrag = (mode: "start" | "end" | "playhead", target: HTMLElement) => {
		target.addEventListener("pointerdown", (event) => {
			event.stopPropagation()
			event.preventDefault()

			const applyAt = (clientX: number) => {
				const v = valueFromClientX(clientX)

				if (mode === "playhead") {
					options.onScrubCamera(v)

					return
				}

				range =
					mode === "start"
						? [Math.min(v, range[1] - options.step), range[1]]
						: [range[0], Math.max(v, range[0] + options.step)]

				renderRange()
				options.onChange(range)
			}

			applyAt(event.clientX)
			setSceneControlDragging(true)

			const onMove = (moveEv: PointerEvent) => applyAt(moveEv.clientX)

			let ended = false

			const teardownDrag = () => {
				if (ended) return
				ended = true
				options.activeDrags.delete(teardownDrag)
				setSceneControlDragging(false)
				globalThis.removeEventListener("pointermove", onMove)
				globalThis.removeEventListener("pointerup", teardownDrag)
				globalThis.removeEventListener("pointercancel", teardownDrag)
			}

			options.activeDrags.add(teardownDrag)
			globalThis.addEventListener("pointermove", onMove)
			globalThis.addEventListener("pointerup", teardownDrag)
			globalThis.addEventListener("pointercancel", teardownDrag)
		})
	}

	attachDrag("start", startHandle)
	attachDrag("end", endHandle)
	attachDrag("playhead", track)
	renderRange()

	return {
		row,
		setRange(next) {
			range = next
			renderRange()
		},
		setPlayhead(pos) {
			const pct = clampRange(((pos - options.min) / (options.max - options.min)) * 100, 0, 100)
			playhead.style.left = `${pct}%`
		},
	}
}

function buildTransitionsPanelContent(
	body: HTMLElement,
	readout: HTMLSpanElement,
	options: TransitionsPanelOptions
): () => void {
	const { store, map } = options
	const ownsSweep = !options.sweep
	const sweep = options.sweep ?? createTransitionsSweep(() => map ?? null)
	const activeDrags = new Set<() => void>()

	const patchZoom = (partial: NonNullable<LookTransitionsConfig["zoom"]>) => {
		store.update({
			transitions: {
				...store.config.transitions,
				zoom: { ...store.config.transitions?.zoom, ...partial },
			},
		})
	}

	const patchPitch = (partial: NonNullable<LookTransitionsConfig["pitch"]>) => {
		store.update({
			transitions: {
				...store.config.transitions,
				pitch: { ...store.config.transitions?.pitch, ...partial },
			},
		})
	}

	const patchRoads = (partial: LookRoadsConfig) => {
		store.update({ roads: { ...store.config.roads, ...partial } })
	}

	const sweepButtons = document.createElement("div")
	sweepButtons.className = "mw-scene-ctrl__buttons"

	const zoomSweepBtn = document.createElement("button")
	zoomSweepBtn.type = "button"
	zoomSweepBtn.className = "mw-scene-ctrl__btn"
	zoomSweepBtn.textContent = "Zoom Sweep"

	const pitchSweepBtn = document.createElement("button")
	pitchSweepBtn.type = "button"
	pitchSweepBtn.className = "mw-scene-ctrl__btn"
	pitchSweepBtn.textContent = "Pitch Sweep"

	const resetBtn = document.createElement("button")
	resetBtn.type = "button"
	resetBtn.className = "mw-scene-ctrl__btn"
	resetBtn.textContent = "Reset"

	const syncSweepButtons = (mode: "zoom" | "pitch" | null) => {
		zoomSweepBtn.classList.toggle("mw-scene-ctrl__btn--active", mode === "zoom")
		zoomSweepBtn.setAttribute("aria-pressed", String(mode === "zoom"))
		pitchSweepBtn.classList.toggle("mw-scene-ctrl__btn--active", mode === "pitch")
		pitchSweepBtn.setAttribute("aria-pressed", String(mode === "pitch"))
	}

	syncSweepButtons(sweep.getMode())

	zoomSweepBtn.addEventListener("click", () => sweep.toggle("zoom"))
	pitchSweepBtn.addEventListener("click", () => sweep.toggle("pitch"))

	resetBtn.addEventListener("click", () => {
		sweep.stop()
		store.update({ roads: DEFAULT_ROADS_LOOK, transitions: DEFAULT_TRANSITIONS_LOOK })
	})

	sweepButtons.append(zoomSweepBtn, pitchSweepBtn, resetBtn)
	body.append(sweepButtons)

	const zoomSection = document.createElement("div")
	zoomSection.className = "mw-scene-ctrl__section mw-scene-ctrl__timeline"

	const zoomHeader = document.createElement("div")
	zoomHeader.className = "mw-scene-ctrl__readout mw-scene-ctrl__section-label"
	zoomHeader.textContent = "Zoom Timeline (z0–z20 · ticks z11/z14/z15)"
	zoomSection.append(zoomHeader)

	const zoomTrackMap = new Map<ZoomRangeKey, ReturnType<typeof createTimelineTrackRow>>()

	for (const item of ZOOM_TRACKS) {
		const initRange = store.config.transitions?.zoom?.[item.key] ?? DEFAULT_TRANSITIONS_LOOK.zoom[item.key]

		const row = createTimelineTrackRow({
			label: item.label,
			min: ZOOM_MIN,
			max: ZOOM_MAX,
			step: 0.05,
			ticks: NATIVE_TILE_TICKS,
			value: initRange,
			unit: "",
			activeDrags,
			onChange: (nextRange) => patchZoom({ [item.key]: nextRange }),
			onScrubCamera: (zoom) => {
				sweep.stop()
				map?.jumpTo?.({ zoom })
			},
		})

		zoomTrackMap.set(item.key, row)
		zoomSection.append(row.row)
	}

	body.append(zoomSection)

	const pitchSection = document.createElement("div")
	pitchSection.className = "mw-scene-ctrl__section mw-scene-ctrl__timeline"

	const pitchHeader = document.createElement("div")
	pitchHeader.className = "mw-scene-ctrl__readout mw-scene-ctrl__section-label"
	pitchHeader.textContent = "Pitch Timeline (0°–80°)"
	pitchSection.append(pitchHeader)

	const initPitch = store.config.transitions?.pitch
	const initAccordion = initPitch?.buildingAccordion ?? DEFAULT_TRANSITIONS_LOOK.pitch.buildingAccordion

	const accordionTrack = createTimelineTrackRow({
		label: "Bldg Pitch",
		min: PITCH_MIN,
		max: PITCH_MAX,
		step: 1,
		ticks: [initAccordion.stageOneEndDeg],
		value: [initAccordion.flatEndDeg, initAccordion.fullDeg],
		unit: "°",
		activeDrags,
		onChange: ([flatEndDeg, fullDeg]) => {
			const cur = store.config.transitions?.pitch?.buildingAccordion ?? DEFAULT_TRANSITIONS_LOOK.pitch.buildingAccordion

			const stageOneEndDeg = clampRange(cur.stageOneEndDeg, flatEndDeg + 1, fullDeg - 1)
			patchPitch({ buildingAccordion: { ...cur, flatEndDeg, stageOneEndDeg, fullDeg } })
		},
		onScrubCamera: (pitch) => {
			sweep.stop()
			map?.jumpTo?.({ pitch })
		},
	})

	const trunkTrack = createTimelineTrackRow({
		label: "Tree Trunks",
		min: PITCH_MIN,
		max: PITCH_MAX,
		step: 1,
		ticks: [],
		value: initPitch?.treeTrunkExpand ?? DEFAULT_TRANSITIONS_LOOK.pitch.treeTrunkExpand,
		unit: "°",
		activeDrags,
		onChange: (treeTrunkExpand) => patchPitch({ treeTrunkExpand }),
		onScrubCamera: (pitch) => {
			sweep.stop()
			map?.jumpTo?.({ pitch })
		},
	})

	const hazeTrack = createTimelineTrackRow({
		label: "Horizon Haze",
		min: PITCH_MIN,
		max: PITCH_MAX,
		step: 1,
		ticks: [],
		value: initPitch?.horizonHaze ?? DEFAULT_TRANSITIONS_LOOK.pitch.horizonHaze,
		unit: "°",
		activeDrags,
		onChange: (horizonHaze) => patchPitch({ horizonHaze }),
		onScrubCamera: (pitch) => {
			sweep.stop()
			map?.jumpTo?.({ pitch })
		},
	})

	pitchSection.append(accordionTrack.row, trunkTrack.row, hazeTrack.row)
	body.append(pitchSection)

	const roadsDetails = document.createElement("details")
	roadsDetails.className = "mw-scene-ctrl__section"

	const roadsSummary = document.createElement("summary")
	roadsSummary.className = "mw-scene-ctrl__summary"
	roadsSummary.textContent = "Road Palette & Weights"
	roadsDetails.append(roadsSummary)

	const pairHeader = document.createElement("div")
	pairHeader.className = "mw-scene-ctrl__pair-row"
	const hdrTier = document.createElement("span")
	hdrTier.textContent = "Tier"
	const hdrGuide = document.createElement("span")
	hdrGuide.textContent = "Guide"
	const hdrAsphalt = document.createElement("span")
	hdrAsphalt.textContent = "Asphalt"
	pairHeader.append(hdrTier, hdrGuide, hdrAsphalt)
	roadsDetails.append(pairHeader)

	const tierInputs = new Map<RoadTierKey, { readonly guide: HTMLInputElement; readonly asphalt: HTMLInputElement }>()

	const updateTier = (tier: RoadTierKey, side: "guide" | "asphalt", hex: string) => {
		const existing: LookRoadColorPair = store.config.roads?.[tier] ?? DEFAULT_ROADS_LOOK[tier]
		patchRoads({ [tier]: { ...existing, [side]: hex } })
	}

	for (const tier of ROAD_TIERS) {
		const row = document.createElement("div")
		row.className = "mw-scene-ctrl__pair-row"
		const name = document.createElement("span")
		name.textContent = tier.label

		const cur = store.config.roads?.[tier.key] ?? DEFAULT_ROADS_LOOK[tier.key]
		const guideInput = document.createElement("input")
		guideInput.type = "color"
		guideInput.value = cur.guide
		guideInput.setAttribute("aria-label", `${tier.label} guide color`)
		guideInput.addEventListener("input", () => updateTier(tier.key, "guide", guideInput.value))

		const asphaltInput = document.createElement("input")
		asphaltInput.type = "color"
		asphaltInput.value = cur.asphalt
		asphaltInput.setAttribute("aria-label", `${tier.label} asphalt color`)
		asphaltInput.addEventListener("input", () => updateTier(tier.key, "asphalt", asphaltInput.value))

		row.append(name, guideInput, asphaltInput)
		tierInputs.set(tier.key, { guide: guideInput, asphalt: asphaltInput })
		roadsDetails.append(row)
	}

	const sidewalkSwatch = createColorRow({
		label: "Sidewalk",
		value: store.config.roads?.sidewalkApron ?? DEFAULT_ROADS_LOOK.sidewalkApron,
		onInput: (sidewalkApron) => patchRoads({ sidewalkApron }),
	})

	const laneSwatch = createColorRow({
		label: "Lane Ink",
		value: store.config.roads?.laneMarking ?? DEFAULT_ROADS_LOOK.laneMarking,
		onInput: (laneMarking) => patchRoads({ laneMarking }),
	})

	const bikeSwatch = createColorRow({
		label: "Bike Lane",
		value: store.config.roads?.bikeLane ?? DEFAULT_ROADS_LOOK.bikeLane,
		onInput: (bikeLane) => patchRoads({ bikeLane }),
	})

	const overviewScaleRow = createSliderRow({
		label: "Overview Width",
		min: 0.5,
		max: 2,
		step: 0.05,
		value: store.config.roads?.overviewWidthScale ?? 1,
		onInput: (overviewWidthScale) => patchRoads({ overviewWidthScale }),
	})

	const streetScaleRow = createSliderRow({
		label: "Street Width",
		min: 0.5,
		max: 2,
		step: 0.05,
		value: store.config.roads?.streetWidthScale ?? 1,
		onInput: (streetWidthScale) => patchRoads({ streetWidthScale }),
	})

	const casingScaleRow = createSliderRow({
		label: "Casing Opacity",
		min: 0,
		max: 1.5,
		step: 0.05,
		value: store.config.roads?.casingOpacityScale ?? 1,
		onInput: (casingOpacityScale) => patchRoads({ casingOpacityScale }),
	})

	roadsDetails.append(
		sidewalkSwatch.row,
		laneSwatch.row,
		bikeSwatch.row,
		overviewScaleRow.row,
		streetScaleRow.row,
		casingScaleRow.row
	)

	body.append(roadsDetails)

	const syncPlayheads = () => {
		if (!map) return

		const z = map.getZoom()
		const p = map.getPitch()
		readout.textContent = `z${z.toFixed(1)} · ${p.toFixed(0)}°`

		for (const track of zoomTrackMap.values()) {
			track.setPlayhead(z)
		}

		accordionTrack.setPlayhead(p)
		trunkTrack.setPlayhead(p)
		hazeTrack.setPlayhead(p)
	}

	const syncStore = (resolved: ResolvedSceneLook) => {
		const tz = resolved.config.transitions?.zoom
		const tp = resolved.config.transitions?.pitch
		const r = resolved.config.roads

		for (const item of ZOOM_TRACKS) {
			zoomTrackMap.get(item.key)?.setRange(tz?.[item.key] ?? DEFAULT_TRANSITIONS_LOOK.zoom[item.key])
		}

		const acc = tp?.buildingAccordion ?? DEFAULT_TRANSITIONS_LOOK.pitch.buildingAccordion
		accordionTrack.setRange([acc.flatEndDeg, acc.fullDeg])
		trunkTrack.setRange(tp?.treeTrunkExpand ?? DEFAULT_TRANSITIONS_LOOK.pitch.treeTrunkExpand)
		hazeTrack.setRange(tp?.horizonHaze ?? DEFAULT_TRANSITIONS_LOOK.pitch.horizonHaze)

		for (const tier of ROAD_TIERS) {
			const pair = r?.[tier.key] ?? DEFAULT_ROADS_LOOK[tier.key]
			const inputs = tierInputs.get(tier.key)

			if (inputs) {
				inputs.guide.value = pair.guide
				inputs.asphalt.value = pair.asphalt
			}
		}

		sidewalkSwatch.setValue(r?.sidewalkApron ?? DEFAULT_ROADS_LOOK.sidewalkApron)
		laneSwatch.setValue(r?.laneMarking ?? DEFAULT_ROADS_LOOK.laneMarking)
		bikeSwatch.setValue(r?.bikeLane ?? DEFAULT_ROADS_LOOK.bikeLane)
		overviewScaleRow.setValue(r?.overviewWidthScale ?? 1)
		streetScaleRow.setValue(r?.streetWidthScale ?? 1)
		casingScaleRow.setValue(r?.casingOpacityScale ?? 1)
	}

	syncStore(store.resolved)
	syncPlayheads()

	const unsubscribeStore = store.subscribe(syncStore)
	const unsubscribeSweep = sweep.subscribe(syncSweepButtons)

	if (map) {
		map.on("move", syncPlayheads)
	}

	return () => {
		for (const teardown of Array.from(activeDrags)) {
			teardown()
		}

		activeDrags.clear()

		if (map) {
			map.off("move", syncPlayheads)
		}

		unsubscribeSweep()
		unsubscribeStore()

		if (ownsSweep) {
			sweep.dispose()
		}
	}
}

/**
 * Mounts a headless roads and transitions panel suitable for embedding inside a host sheet or drawer.
 *
 * @public
 */
export function mountTransitionsPanel(options: TransitionsPanelOptions): ScenePanelHandle {
	const { root, readout } = createPanelRoot({ testID: "transitions-panel" })
	const disposeContent = buildTransitionsPanelContent(root, readout, options)

	return {
		element: root,
		dispose() {
			disposeContent()
			root.remove()
		},
	}
}

/**
 * Standalone MapLibre GL JS `IControl` for live zoom/pitch choreography timelines,
 * road palette styling, and looping camera sweep previews.
 *
 * @public
 */
export class TransitionsControl extends BaseSceneControl {
	readonly #sweep?: TransitionsSweepController

	constructor(options: TransitionsControlOptions = {}) {
		super(options.store ?? new SceneLookStore(), options)
		this.#sweep = options.sweep
	}

	/**
	 * Mounts the roads and transitions timeline control onto `map`.
	 */
	onAdd(map: SceneControlMap): HTMLElement {
		return this.mountShell({ icon: "roads", title: "Roads & Transitions", testID: "transitions-control" }, (shell) =>
			buildTransitionsPanelContent(shell.body, shell.readout, {
				store: this.getStore(),
				map,
				sweep: this.#sweep,
			})
		)
	}
}
