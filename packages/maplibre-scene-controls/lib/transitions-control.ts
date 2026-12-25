// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-React MapLibre `IControl` for inspecting and editing zoom (`z0–z20`) and pitch (`0°–80°`)
 * choreography transition ranges, road guide-vs-asphalt palettes, and looping camera sweep previews.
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

import { createColorRow, createControlShell, createSliderRow, type SceneControlMap } from "#shell"

/**
 * Options for {@link TransitionsControl}.
 */
export interface TransitionsControlOptions {
	readonly store?: SceneLookStore
	readonly initialOpen?: boolean
}

type ZoomRangeKey =
	| "oceanShelfCrossfade"
	| "isobathFadeIn"
	| "isobathFadeOut"
	| "buildingPop"
	| "buildingOpacity"
	| "buildingMaterialMix"
	| "buildingWindowMix"
	| "buildingGroundShadow"
	| "roadAsphaltCrossfade"
	| "railFadeIn"
	| "treeFadeIn"

type RoadTierKey = "expressway" | "national" | "prefectural" | "local" | "service"

const ZOOM_MIN = 0
const ZOOM_MAX = 20
const PITCH_MIN = 0
const PITCH_MAX = 80
const ZOOM_SWEEP_START = 13
const ZOOM_SWEEP_END = 17.5
const ZOOM_SWEEP_PERIOD_MS = 6000
const PITCH_SWEEP_START = 0
const PITCH_SWEEP_END = 78
const PITCH_SWEEP_PERIOD_MS = 4000
const NATIVE_TILE_TICKS = [11, 14, 15] as const

const ZOOM_TRACKS: ReadonlyArray<{ readonly key: ZoomRangeKey; readonly label: string }> = [
	{ key: "oceanShelfCrossfade", label: "Ocean Shelf" },
	{ key: "isobathFadeIn", label: "Isobath In" },
	{ key: "isobathFadeOut", label: "Isobath Out" },
	{ key: "buildingPop", label: "Bldg Pop" },
	{ key: "buildingOpacity", label: "Bldg Opacity" },
	{ key: "buildingMaterialMix", label: "Bldg Facade" },
	{ key: "buildingWindowMix", label: "Bldg Windows" },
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
	const endHandle = document.createElement("div")
	endHandle.className = "mw-scene-ctrl__handle"
	const playhead = document.createElement("div")
	playhead.className = "mw-scene-ctrl__playhead"

	const readout = document.createElement("span")
	readout.className = "mw-scene-ctrl__readout"
	readout.style.width = "54px"
	readout.style.textAlign = "right"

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
		readout.textContent = `${range[0].toFixed(1)}-${range[1].toFixed(1)}`
	}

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

			const onMove = (moveEv: PointerEvent) => applyAt(moveEv.clientX)

			const onUp = () => {
				globalThis.removeEventListener("pointermove", onMove)
				globalThis.removeEventListener("pointerup", onUp)
			}

			globalThis.addEventListener("pointermove", onMove)
			globalThis.addEventListener("pointerup", onUp)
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

/**
 * MapLibre GL JS `IControl` for live zoom/pitch choreography timelines,
 * road palette styling, and looping camera sweep previews.
 */
export class TransitionsControl {
	readonly #store: SceneLookStore
	readonly #initialOpen: boolean
	#map: SceneControlMap | null = null
	#container: HTMLDivElement | null = null
	#unsubscribe: (() => void) | null = null
	#sweepRAF: number | null = null
	#sweepMode: "zoom" | "pitch" | null = null
	#sweepStartMs = 0
	#onMapMove: (() => void) | null = null
	#onUserCancel: (() => void) | null = null

	constructor(options: TransitionsControlOptions = {}) {
		this.#store = options.store ?? new SceneLookStore()
		this.#initialOpen = Boolean(options.initialOpen)
	}

	/**
	 * Mounts the roads and transitions timeline control onto `map`.
	 */
	onAdd(map: SceneControlMap): HTMLElement {
		this.#map = map

		const shell = createControlShell({
			buttonLabel: "Roads",
			title: "Roads & Transitions",
			testID: "transitions-control",
			initialOpen: this.#initialOpen,
		})

		const store = this.#store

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

		// Sweep player controls.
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

		const stopSweep = () => {
			if (this.#sweepRAF != null) {
				cancelAnimationFrame(this.#sweepRAF)
				this.#sweepRAF = null
			}

			this.#sweepMode = null
			zoomSweepBtn.classList.remove("mw-scene-ctrl__btn--active")
			pitchSweepBtn.classList.remove("mw-scene-ctrl__btn--active")
		}

		const startSweep = (mode: "zoom" | "pitch") => {
			if (this.#sweepMode === mode) {
				stopSweep()

				return
			}

			stopSweep()
			this.#sweepMode = mode
			this.#sweepStartMs = performance.now()
			zoomSweepBtn.classList.toggle("mw-scene-ctrl__btn--active", mode === "zoom")
			pitchSweepBtn.classList.toggle("mw-scene-ctrl__btn--active", mode === "pitch")

			const tick = (nowMs: number) => {
				if (!this.#map || this.#sweepMode !== mode) return

				const elapsed = nowMs - this.#sweepStartMs

				if (mode === "zoom") {
					const phase = (elapsed % ZOOM_SWEEP_PERIOD_MS) / ZOOM_SWEEP_PERIOD_MS
					const tri = phase < 0.5 ? phase * 2 : (1 - phase) * 2
					this.#map.jumpTo?.({ zoom: ZOOM_SWEEP_START + (ZOOM_SWEEP_END - ZOOM_SWEEP_START) * tri })
				} else {
					const phase = (elapsed % PITCH_SWEEP_PERIOD_MS) / PITCH_SWEEP_PERIOD_MS
					const tri = phase < 0.5 ? phase * 2 : (1 - phase) * 2
					this.#map.jumpTo?.({ pitch: PITCH_SWEEP_START + (PITCH_SWEEP_END - PITCH_SWEEP_START) * tri })
				}

				this.#sweepRAF = requestAnimationFrame(tick)
			}

			this.#sweepRAF = requestAnimationFrame(tick)
		}

		zoomSweepBtn.addEventListener("click", () => startSweep("zoom"))
		pitchSweepBtn.addEventListener("click", () => startSweep("pitch"))

		resetBtn.addEventListener("click", () => {
			stopSweep()
			store.update({ roads: DEFAULT_ROADS_LOOK, transitions: DEFAULT_TRANSITIONS_LOOK })
		})

		sweepButtons.append(zoomSweepBtn, pitchSweepBtn, resetBtn)
		shell.body.append(sweepButtons)

		// Zoom Timeline (z0-z20).
		const zoomSection = document.createElement("div")
		zoomSection.className = "mw-scene-ctrl__section mw-scene-ctrl__timeline"

		const zoomHeader = document.createElement("div")
		zoomHeader.className = "mw-scene-ctrl__readout"
		zoomHeader.style.marginBottom = "4px"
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
				onChange: (nextRange) => patchZoom({ [item.key]: nextRange }),
				onScrubCamera: (zoom) => {
					stopSweep()
					this.#map?.jumpTo?.({ zoom })
				},
			})

			zoomTrackMap.set(item.key, row)
			zoomSection.append(row.row)
		}

		shell.body.append(zoomSection)

		// Pitch Timeline (0-80 deg).
		const pitchSection = document.createElement("div")
		pitchSection.className = "mw-scene-ctrl__section mw-scene-ctrl__timeline"

		const pitchHeader = document.createElement("div")
		pitchHeader.className = "mw-scene-ctrl__readout"
		pitchHeader.style.marginBottom = "4px"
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
			onChange: ([flatEndDeg, fullDeg]) => {
				const cur =
					store.config.transitions?.pitch?.buildingAccordion ?? DEFAULT_TRANSITIONS_LOOK.pitch.buildingAccordion

				const stageOneEndDeg = clampRange(cur.stageOneEndDeg, flatEndDeg + 1, fullDeg - 1)
				patchPitch({ buildingAccordion: { ...cur, flatEndDeg, stageOneEndDeg, fullDeg } })
			},
			onScrubCamera: (pitch) => {
				stopSweep()
				this.#map?.jumpTo?.({ pitch })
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
			onChange: (treeTrunkExpand) => patchPitch({ treeTrunkExpand }),
			onScrubCamera: (pitch) => {
				stopSweep()
				this.#map?.jumpTo?.({ pitch })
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
			onChange: (horizonHaze) => patchPitch({ horizonHaze }),
			onScrubCamera: (pitch) => {
				stopSweep()
				this.#map?.jumpTo?.({ pitch })
			},
		})

		pitchSection.append(accordionTrack.row, trunkTrack.row, hazeTrack.row)
		shell.body.append(pitchSection)

		// Roads sub-panel (Guide vs Asphalt pairs + width/casing multipliers).
		const roadsDetails = document.createElement("details")
		roadsDetails.className = "mw-scene-ctrl__section"
		const roadsSummary = document.createElement("summary")
		roadsSummary.textContent = "Road Palette & Weights"
		roadsSummary.style.cssText = "cursor:pointer;font-size:11px;font-weight:600;margin-bottom:6px;color:#334155;"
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

		shell.body.append(roadsDetails)

		const syncPlayheads = () => {
			if (!this.#map) return

			const z = this.#map.getZoom()
			const p = this.#map.getPitch()
			shell.readout.textContent = `z${z.toFixed(1)} · ${p.toFixed(0)}°`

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

		this.#unsubscribe = store.subscribe(syncStore)
		this.#onMapMove = syncPlayheads
		this.#onUserCancel = stopSweep
		map.on("move", this.#onMapMove)
		map.on("mousedown", this.#onUserCancel)
		map.on("touchstart", this.#onUserCancel)
		map.on("wheel", this.#onUserCancel)
		this.#container = shell.root

		return shell.root
	}

	/**
	 * Cancels active sweep playback, detaches listeners, and removes the control DOM element.
	 */
	onRemove(): void {
		if (this.#sweepRAF != null) {
			cancelAnimationFrame(this.#sweepRAF)
			this.#sweepRAF = null
		}

		if (this.#map) {
			if (this.#onMapMove) {
				this.#map.off("move", this.#onMapMove)
			}

			if (this.#onUserCancel) {
				this.#map.off("mousedown", this.#onUserCancel)
				this.#map.off("touchstart", this.#onUserCancel)
				this.#map.off("wheel", this.#onUserCancel)
			}
		}

		this.#unsubscribe?.()
		this.#unsubscribe = null
		this.#container?.remove()
		this.#container = null
		this.#map = null
	}
}
