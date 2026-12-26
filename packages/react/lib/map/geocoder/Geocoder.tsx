// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ParseResult } from "@mailwoman/core/pipeline/client-result"
import { type ReactNode, useCallback, useEffect, useEffectEvent, useRef, useState } from "react"
import type { MapRef } from "react-map-gl/maplibre"

import { cx } from "#common/cx"
import { createJumpCurtain } from "#map/camera/jump-curtain"
import { useCompareState } from "#map/geocoder/useCompareState"
import { useGeocode } from "#map/geocoder/useGeocode"
import { usePlaceAutocomplete } from "#map/geocoder/usePlaceAutocomplete"
import { EscapeProvider } from "#map/keyboard/escape"
import { useMapPlaceRender } from "#map/overlays/useMapPlaceRender"
import type { GeocoderPanels, GeocoderRuntime, MapBias, PlaceTarget, Suggestion } from "#map/types"

import { ClientOnly } from "../../common/ClientOnly.tsx"
import type { Preset } from "../../common/PresetChips.tsx"
import { applyCameraTarget } from "../camera/ResultCamera.tsx"
import { GraticuleLayer } from "../canvas/GraticuleLayer.tsx"
import { MapCanvas } from "../canvas/MapCanvas.tsx"
import { MapAnnouncerProvider } from "../chrome/MapAnnouncer.tsx"
import { OverlayLayers } from "../overlays/OverlayLayers.tsx"
import { ResolvedPlaceLayers } from "../overlays/ResolvedPlaceLayers.tsx"
import { GeocoderControls } from "./GeocoderControls.tsx"

/**
 * Props for {@linkcode Geocoder}.
 */
export interface GeocoderProps {
	/**
	 * The geocoder runtime supplies the map style and overlays.
	 *
	 * It also supplies the parser and version and backend controls.
	 */
	runtime: GeocoderRuntime
	/**
	 * Panels supplied by the host.
	 */
	panels?: GeocoderPanels
	/**
	 * The address that pre-fills the search field.
	 * It isn't run automatically.
	 */
	defaultAddress?: string
	/**
	 * The field's placeholder while it is empty.
	 *
	 * @defaultValue `"Search an address or place"`
	 */
	placeholder?: string
	/**
	 * The query the host's URL names, such as a permalink's `?q=` value.
	 *
	 * Unlike {@link GeocoderProps.defaultAddress}, this query is submitted,
	 * so a shared link reproduces its result.
	 * Each new value is submitted once the runtime is ready, so a host that reads its URL
	 * on `popstate` lets the back and forward buttons re-run earlier searches.
	 *
	 * A value equal to the last submitted query isn't submitted again.
	 */
	query?: string | null
	/**
	 * Optional structured place target paired with {@link query} (such as from `?place=wd:Q4628`).
	 */
	target?: PlaceTarget | null
	/**
	 * Called with each parse result, and with `null` when the result is cleared.
	 *
	 * The host decides what to do with it, such as setting the document title.
	 */
	onResult?: (result: ParseResult | null) => void
	/**
	 * The example chips.
	 *
	 * @defaultValue []
	 */
	presets?: ReadonlyArray<Preset>
	/**
	 * Whether the developer panel starts open.
	 *
	 * @defaultValue `false`
	 */
	developer?: boolean
	/**
	 * Called with each user-submitted query and any structured target attached to it.
	 *
	 * The host decides how to write the query to its URL.
	 * This package never touches `location`.
	 */
	onSubmitQuery?: (query: string, target?: PlaceTarget | null) => void
	/**
	 * The minimum map zoom at which the viewport is sent as a location bias.
	 *
	 * @defaultValue `4`
	 */
	minBiasZoom?: number
	/**
	 * Whether the map moves to each resolved place.
	 *
	 * Set it to false when the host controls the camera or a test needs a fixed view.
	 * The marker and outline render either way.
	 *
	 * @defaultValue `true`
	 */
	applyResultCamera?: boolean
}

interface GeocoderInnerProps extends Required<
	Pick<GeocoderProps, "runtime" | "defaultAddress" | "placeholder" | "minBiasZoom" | "applyResultCamera" | "developer">
> {
	panels: GeocoderPanels
	presets: ReadonlyArray<Preset>
	query: string | null
	target: PlaceTarget | null
	onSubmitQuery?: (query: string, target?: PlaceTarget | null) => void
	onResult?: (result: ParseResult | null) => void
}

function GeocoderInner({
	runtime,
	panels,
	defaultAddress,
	placeholder,
	presets,
	minBiasZoom,
	applyResultCamera,
	developer,
	query,
	target,
	onSubmitQuery,
	onResult,
}: GeocoderInnerProps): ReactNode {
	const mapRef = useRef<MapRef>(null)
	// The controls render outside `<MapCanvas>` and cannot call `useMap()`.
	// The map is kept in state so they re-render when it loads.
	const [map, setMap] = useState<ReturnType<MapRef["getMap"]> | null>(null)

	// The graticule is inserted before the first non-background layer, so it draws under the data layers.
	const [baseLayerID, setBaseLayerID] = useState<string | undefined>(undefined)

	// Overlays are inserted before the first label layer, so place names stay readable over a fill.
	const [labelLayerID, setLabelLayerID] = useState<string | undefined>(undefined)

	// Screenshot mode can hide the search panel and footer strip while the visitor frames a shot.
	const [cleanChrome, setCleanChrome] = useState(false)

	const onMapLoad = useCallback((event: { target: ReturnType<MapRef["getMap"]> }) => {
		// Browser tests read the map from this global.
		;(globalThis as { __mailwomanMapCanvas?: ReturnType<MapRef["getMap"]> }).__mailwomanMapCanvas = event.target

		// Measurement tools move the camera through the same function a result uses.
		Reflect.set(globalThis, "__mailwomanApplyCameraTarget", (cameraTarget: Parameters<typeof applyCameraTarget>[1]) =>
			applyCameraTarget(event.target, cameraTarget, true, createJumpCurtain(event.target))
		)

		setMap(event.target)

		const layers = event.target.getStyle()?.layers ?? []

		setBaseLayerID(layers.find((layer) => layer.type !== "background")?.id)
		setLabelLayerID(layers.find((layer) => layer.type === "symbol")?.id)
	}, [])

	useEffect(
		() => () => {
			setMap(null)
			delete (globalThis as { __mailwomanMapCanvas?: ReturnType<MapRef["getMap"]> }).__mailwomanMapCanvas
			Reflect.deleteProperty(globalThis, "__mailwomanApplyCameraTarget")
		},
		[]
	)

	const getBias = useCallback((): MapBias | null => {
		const live = mapRef.current?.getMap()

		if (!live) return null
		const zoom = live.getZoom()

		if (zoom < minBiasZoom) return null
		const center = live.getCenter()

		return { center: [center.lng, center.lat], zoom }
	}, [minBiasZoom])

	const geocode = useGeocode({ runtime, defaultText: defaultAddress, getBias })
	const compare = useCompareState()

	// The host hears each result as it lands, including the `null` a reset leaves.
	const reportResult = useEffectEvent((result: ParseResult | null) => onResult?.(result))

	useEffect(() => {
		reportResult(geocode.result)
	}, [geocode.result])

	const onSelectSuggestion = useCallback(
		(suggestion: Suggestion) => {
			if (suggestion.action === "refine") return

			const queryText = suggestion.label ?? suggestion.value

			if (typeof suggestion.lat === "number" && typeof suggestion.lon === "number") {
				const placeTarget: PlaceTarget = {
					name: suggestion.value,
					placetype: suggestion.placetype ?? suggestion.kind ?? null,
					lngLat: [suggestion.lon, suggestion.lat],
					wofID: typeof suggestion.id === "number" && suggestion.id > 0 ? suggestion.id : null,
				}

				onSubmitQuery?.(queryText, placeTarget)
				void geocode.submit(queryText, placeTarget)
			}
		},
		[geocode, onSubmitQuery]
	)

	const autocomplete = usePlaceAutocomplete({
		text: geocode.text,
		setText: geocode.setText,
		autocomplete: runtime.autocomplete,
		getBias,
		onSelectSuggestion,
	})

	const spec = useMapPlaceRender(geocode.mapPlace)

	const onSelectVersion = useCallback(
		(version: string) => {
			runtime.selectVersion?.(version)
			compare.clearIfPrimary(version)
		},
		[runtime, compare]
	)

	return (
		<EscapeProvider>
			<MapAnnouncerProvider>
				<div className={cx("mw-geocoder-demo", cleanChrome && "mw-geocoder-demo--clean-chrome")}>
					<div className="mw-geocoder-demo__map">
						{runtime.mapStyle ? (
							<MapCanvas
								mapStyle={runtime.mapStyle}
								mapRef={mapRef}
								initialViewState={{
									longitude: runtime.initialCenter[0],
									latitude: runtime.initialCenter[1],
									zoom: runtime.initialZoom ?? 3,
								}}
								style={{ width: "100%", height: "100%" }}
								starfield
								// The attribution is compact.
								// The MapLibre logo is hidden.
								mapProps={{
									attributionControl: { compact: true },
									maplibreLogo: false,
									onLoad: onMapLoad,
									maxTileCacheSize: selectTileCacheSize(),
								}}
							>
								<GraticuleLayer beforeID={baseLayerID} />
								<OverlayLayers overlays={runtime.overlays} beforeID={labelLayerID} />
								{/* A pinned place came from a click on the map, so the camera stays where the visitor put it. */}
								<ResolvedPlaceLayers spec={spec} applyCamera={applyResultCamera && !geocode.pinned} />
								{panels.mapControls}
							</MapCanvas>
						) : null}
					</div>

					<GeocoderControls
						runtime={runtime}
						geocode={geocode}
						autocomplete={autocomplete}
						compare={compare}
						panels={panels}
						presets={presets}
						placeholder={placeholder}
						query={query}
						target={target}
						map={map}
						onSubmitQuery={onSubmitQuery}
						onSelectVersion={onSelectVersion}
						onCleanChromeChange={setCleanChrome}
						developer={developer}
					/>
					{panels.debugDrawer ? panels.debugDrawer({ result: geocode.result }) : null}
				</div>
			</MapAnnouncerProvider>
		</EscapeProvider>
	)
}

/**
 * Off-screen per-source tile cache limits tiered by device class.
 *
 * Phones stay compact to preserve WebContent memory, while desktop retains enough parent zoom
 * tiles across tilted street views (22–24 visible tiles) so fast zoom-outs do not re-fetch ancestors.
 */
const PHONE_TILE_CACHE_SIZE = 24
const TABLET_TILE_CACHE_SIZE = 48
const DESKTOP_TILE_CACHE_SIZE = 96
const TABLET_MIN_SHORT_SIDE = 600

function selectTileCacheSize(): number {
	const coarse = globalThis.matchMedia?.("(pointer: coarse)").matches ?? false

	if (!coarse) return DESKTOP_TILE_CACHE_SIZE

	const screen = globalThis.screen as Screen | undefined
	const shortSide = screen ? Math.min(screen.width, screen.height) : 0

	return shortSide >= TABLET_MIN_SHORT_SIDE ? TABLET_TILE_CACHE_SIZE : PHONE_TILE_CACHE_SIZE
}

// These defaults are module constants so each render sees the same reference and memo dependencies stay stable.
const NO_PANELS: GeocoderPanels = {}
const NO_PRESETS: ReadonlyArray<Preset> = []

/**
 * Renders the map and search controls as one geocoder.
 * It also renders host panels.
 *
 * It renders only on the client because MapLibre needs browser APIs.
 * Import it from `@mailwoman/react/map`.
 */
export function Geocoder({
	runtime,
	panels = NO_PANELS,
	defaultAddress = "",
	placeholder = "Search an address or place",
	presets = NO_PRESETS,
	minBiasZoom = 4,
	applyResultCamera = true,
	developer = false,
	query = null,
	target = null,
	onSubmitQuery,
	onResult,
}: GeocoderProps): ReactNode {
	return (
		<ClientOnly
			fallback={
				<div className="mw-geocoder-demo">
					<p>Loading the geocoder…</p>
				</div>
			}
		>
			{() => (
				<GeocoderInner
					runtime={runtime}
					panels={panels}
					defaultAddress={defaultAddress}
					placeholder={placeholder}
					presets={presets}
					minBiasZoom={minBiasZoom}
					applyResultCamera={applyResultCamera}
					developer={developer}
					query={query}
					target={target}
					onSubmitQuery={onSubmitQuery}
					onResult={onResult}
				/>
			)}
		</ClientOnly>
	)
}
