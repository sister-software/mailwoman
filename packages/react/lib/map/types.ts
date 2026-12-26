// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Types for the geocoder map surface.
 *
 *   Its `react-map-gl/maplibre` imports are type-only, so the module stays node-safe.
 */

import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import type { ComponentType, ReactNode } from "react"
import type { LayerSpecification, MapInstance, SourceSpecification } from "react-map-gl/maplibre"

import type { LngLat, ResolvedMapPlace } from "#map/overlays/place-render"
import type { PipelineRuntime } from "#pipeline/types"

import type { MapCanvasStyle } from "./canvas/MapCanvas.tsx"
import type { MapContextMenuPoint } from "./pick/MapContextMenu.tsx"

/**
 * An alias for {@link LngLat}.
 *
 * @deprecated Alias kept for existing imports — {@link LngLat}
 * (from `@mailwoman/react/map`) is the canonical name.
 */
export type LngLatTuple = LngLat

/**
 * A viewport bias handed to `runParse` — the map's current center (and optionally zoom) as a soft prior.
 */
export interface MapBias {
	center: LngLat
	zoom?: number
}

/**
 * Structured identity passed from a clicked map label, ambient card, or permalink alongside
 * the display query so resolution uses exact IDs or coordinates before bare-text parsing.
 */
export interface PlaceTarget {
	name: string | null
	placetype: string | null
	lngLat: LngLat | null
	wofID?: number | null
	wikidataID?: string | null
	underseaID?: string | null
	bbox?: readonly [number, number, number, number] | null
}

/**
 * Context passed to {@link GeocoderPanels.ambient} for a host-supplied viewport overlay.
 */
export interface AmbientContext {
	map: MapInstance | null
	/**
	 * True while no search result, place card, context menu, or side sheet is open.
	 */
	idle: boolean
	/**
	 * Populate the search field with `target`'s display name and resolve `target` into the results pane.
	 */
	openTarget: (target: PlaceTarget) => void
}

/**
 * Context passed to {@link GeocoderPanels.screenshot} while screenshot composition mode is open.
 */
export interface ScreenshotContext {
	map: MapInstance | null
	/**
	 * Whether search chrome and the footer strip are hidden while framing the shot.
	 */
	cleanChrome: boolean
	/**
	 * Toggle clean chrome on or off while screenshot mode stays open.
	 */
	onCleanChromeChange: (clean: boolean) => void
	/**
	 * Exit screenshot mode and restore normal map interaction.
	 */
	onClose: () => void
}

/**
 * A host-supplied overlay: one map `<Source>` plus one or more `<Layer>`s laid over the basemap.
 */
export interface OverlaySpec {
	/**
	 * Stable id — used as the `<Source>` id and the layer-id prefix.
	 */
	id: string
	source: SourceSpecification
	layers: LayerSpecification[]
	/**
	 * @defaultValue `true`
	 */
	visible?: boolean
	label?: string
}

/**
 * Options forwarded with an autocomplete request for viewport biasing and cancellation.
 */
export interface AutocompleteRequestOptions {
	near?: { lat: number; lon: number }
	zoom?: number
	signal?: AbortSignal
}

/**
 * One structured autocomplete suggestion returned by the host's autocomplete engine.
 */
export interface Suggestion {
	/**
	 * Stable entity identifier when available (for example a Who's On First id).
	 */
	id?: number
	/**
	 * The primary name or text inserted when the suggestion is picked.
	 */
	value: string
	/**
	 * Optional disambiguated display label if it differs from `value`.
	 */
	label?: string
	/**
	 * Optional secondary hierarchy / parent context line.
	 */
	subtitle?: string
	/**
	 * High-level entity kind for badge/icon rendering and selection routing.
	 */
	kind?: "place" | "street" | "intersection" | "address" | "postcode" | "landmark" | "poi"
	/**
	 * Optional place kind for badge/icon rendering.
	 */
	placetype?: string
	lat?: number
	lon?: number
	countryCode?: string
	source?: string
	action?: "select" | "refine"
}

/**
 * A selectable model bundle (version tag + a display label the picker shows).
 */
export interface VersionOption {
	/**
	 * The version tag, such as a git tag or model-card version.
	 */
	version: string
	/**
	 * Display label.
	 * The picker falls back to `version`.
	 */
	label?: string
}

/**
 * The injected geocoder runtime extends {@link PipelineRuntime} with the map.
 * It also supplies version and backend controls.
 *
 * The package imports no `@mailwoman/cartographer`, `@mailwoman/neural` web loader, httpvfs, or Docusaurus.
 */
export interface GeocoderRuntime extends PipelineRuntime {
	/**
	 * The composed basemap style (URL or `StyleSpecification`), or `null`
	 * while the host is still composing it.
	 *
	 * The map mounts once the style is set.
	 * A host that waits for its inputs hands the map one style, so MapLibre never rebuilds it.
	 */
	mapStyle: MapCanvasStyle | null
	overlays?: OverlaySpec[]
	/**
	 * Initial map center as `[lon, lat]`.
	 */
	initialCenter: LngLat
	initialZoom?: number

	/**
	 * A bias-aware parse that feeds the current viewport center as a soft prior.
	 *
	 * Absent, the host falls back to {@link PipelineRuntime.runParse}.
	 */
	runParseWithBias?: (
		input: string,
		bias: MapBias | null,
		hooks: { onStage: (stage: number) => void; target?: PlaceTarget | null }
	) => ReturnType<PipelineRuntime["runParse"]>
	/**
	 * Worldwide prefix autocomplete, wrapped by the host.
	 */
	autocomplete?: (query: string, options?: AutocompleteRequestOptions) => Promise<Suggestion[]>
	/**
	 * Maps a raw model score to a calibrated one; `null` when no calibration table is loaded.
	 */
	calibrator?: ((raw: number) => number | null) | null
	/**
	 * Enrich the selected candidate into the richer {@link ResolvedMapPlace} the declarative
	 * map render consumes (bbox, street tier + uncertainty, a pre-fetched crisp polygon) —
	 * the fields that live on the host's `ResolvedHit` but not on the shared {@link ResolvedPlaceView}.
	 *
	 * The host owns this because those extras (and the async polygon fetch in the real runtime)
	 * are host/gazetteer concerns.
	 * The package keeps {@link ParseResult} unpolluted.
	 *
	 * Absent → the candidate renders as a bare point (marker + a mid-zoom fly-to).
	 *
	 * A `null` result also renders no overlay.
	 */
	resolveMapPlace?: (candidate: ResolvedPlaceView, result: ParseResult) => ResolvedMapPlace | null

	// ── Version + backend selection ─────────────────────────────────────────
	/**
	 * The selectable model bundles the version picker offers.
	 */
	availableVersions?: VersionOption[]
	selectedVersion?: string
	/**
	 * Switch the active model bundle (re-loads weights/tokenizer/gazetteer).
	 */
	selectVersion?: (version: string) => void
	/**
	 * The neural runtime's backend and model size (e.g. `wasm (28 MB int8)`); free-form for the label.
	 */
	activeBackend?: string
}

/**
 * The compare-mode state a {@link GeocoderPanels.compare} render-prop receives.
 * the second parse itself stays host-side.
 */
export interface CompareContext {
	/**
	 * The current primary parse result, or `null` before the first submit.
	 */
	result: ParseResult | null
	compareMode: boolean
	/**
	 * The version selected to compare against, or `null` when none is chosen.
	 */
	compareVersion: string | null
}

/**
 * The state a {@link GeocoderPanels.result} render-prop receives, so a host can render its own result block.
 *
 * The candidate-selection state stays owned by the package (`useGeocode`).
 */
export interface ResultContext {
	result: ParseResult
	/**
	 * The selected candidate (falls back to the first), enriched for the resolved-place detail.
	 */
	selectedCandidate: ResolvedPlaceView | null
	selectedCandidateIndex: number
	onSelectCandidate: (index: number) => void
	/**
	 * Populates the search field with `target`'s display name and resolves `target` into the results pane.
	 */
	openTarget: (target: PlaceTarget) => void
}

/**
 * Props passed to a host-supplied panel component rendered inside {@link MapSheet}.
 */
export interface MapPanelProps {
	readonly map: MapInstance | null
	readonly onClose: () => void
}

/**
 * Declarative descriptor for a host panel registered via {@link GeocoderPanels.extraPanels}.
 *
 * Pass a module-stable `Component` so React preserves panel identity across re-renders.
 */
export interface MapPanelEntry {
	readonly id: string
	readonly label: string
	readonly title?: string
	readonly icon: ReactNode
	readonly group?: "scene" | "lookdev" | "tools"
	readonly shortcut?: string
	readonly shortcutDescription?: string
	readonly Component: ComponentType<MapPanelProps>
}

/**
 * Host-injected panels for {@link Geocoder}, the map analogue of `PipelinePanels`.
 *
 * Each is an already-rendered `ReactNode` or a thunk.
 * Every field is optional.
 */
export interface GeocoderPanels {
	/**
	 * Additional host-defined side-sheet panels mounted in `<MapControlStack>` and `<MapSheet>`.
	 */
	extraPanels?: readonly MapPanelEntry[]
	/**
	 * Rendered at the top of the control panel, such as the host's "About this geocoder".
	 */
	header?: ReactNode
	/**
	 * One-line release blurb for the selected version.
	 */
	releaseInfo?: ReactNode
	/**
	 * Rendered at the bottom of the control panel, such as a guided tour.
	 */
	footer?: ReactNode
	/**
	 * Rendered to the right of the search bar inside the panel header.
	 */
	searchAction?: ReactNode
	/**
	 * A device-location / proximity-bias status or control rendered below the search bar.
	 *
	 * Host-owned because the geolocation permission feeds {@link GeocoderRuntime.runParseWithBias}.
	 */
	bias?: ReactNode
	/**
	 * A location control rendered between the top-right control group and the compass.
	 */
	locationControl?: ReactNode
	/**
	 * Heavy visualizers (span highlight, tree, timing, BIO, …), rendered from the result.
	 */
	extras?: (result: ParseResult) => ReactNode
	/**
	 * Rendered directly above the result block for content that reads on this answer.
	 *
	 * A control that reads on the model belongs in {@link developerExtras}.
	 */
	aboveResult?: (context: { result: ParseResult | null }) => ReactNode
	/**
	 * Host controls appended to the Developer sheet.
	 * The host owns their state and renderers.
	 */
	developerExtras?: ReactNode
	/**
	 * Replaces the package's default {@link ResultPanel}.
	 *
	 * When absent, the built-in panel renders.
	 * When provided, the host renders from {@link ResultContext}.
	 */
	result?: (context: ResultContext) => ReactNode
	/**
	 * Rendered in place of the resolved-place panel when no place resolved. ignored
	 * when {@link result} is set.
	 */
	failure?: (result: ParseResult) => ReactNode
	/**
	 * The version-compare view — the host renders its own diff from the compare state it owns.
	 */
	compare?: (context: CompareContext) => ReactNode
	/**
	 * The model-visualizer / debug drawer mounted beside the map, as a render-prop
	 * receiving the live result and returning `null` when closed.
	 */
	debugDrawer?: (context: { result: ParseResult | null }) => ReactNode
	/**
	 * Extra map controls mounted as `<MapCanvas>` children (host's DebugControl / LayerToggle via `useControl`).
	 */
	mapControls?: ReactNode
	/**
	 * A layer control rendered in the chrome's top column, as a render-prop over the
	 * live map handle (null until the map instantiates).
	 */
	layers?: (context: { map: MapInstance | null }) => ReactNode
	/**
	 * A permalink control for the current address (host's PermalinkButton).
	 */
	permalink?: (text: string) => ReactNode
	/**
	 * The rows of the map's right-click menu for a point, such as the point's coordinates
	 * in each encoding the host offers, as `MapContextMenuRow` elements.
	 *
	 * The menu itself, its placement and its search action belong to the package.
	 */
	contextMenu?: (point: MapContextMenuPoint) => ReactNode
	/**
	 * An optional ambient overlay rendered over the map while the UI is idle,
	 * such as a dwell-triggered viewport highlights panel.
	 */
	ambient?: (context: AmbientContext) => ReactNode
	/**
	 * An optional screenshot composition surface rendered in the bottom map-card slot
	 * when the visitor activates screenshot mode from the map control stack.
	 */
	screenshot?: (context: ScreenshotContext) => ReactNode
}
