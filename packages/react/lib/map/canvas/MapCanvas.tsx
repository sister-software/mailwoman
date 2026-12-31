// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<MapCanvas>` — the declarative map shell for the geocoder demo, over `react-map-gl/maplibre` (v8).
 *
 *   Phase 1 is the shell only: a `<Map>` that takes a host-composed `mapStyle`, an initial
 *   (or controlled) view state and a `children` slot for overlays/markers from later phases.
 *   No overlay/marker/camera logic lives here yet.
 *
 *   node-import safety: this module imports `react-map-gl/maplibre` (which pulls `maplibre-gl` — WebGL
 *   + DOM at import) at module scope, so it is reachable only through the `@mailwoman/react/map`
 *   subpath, never from the package root (`index.ts`).
 *   The bare `import("@mailwoman/react")` a node consumer (or the CI smoke IMPORT_CHECK)
 *   runs must never transitively load this file.
 *   Keep it out of the root barrel.
 *
 *   CSS: the package imports no CSS from its modules (the node-safe invariant),
 *   so a host that renders `<MapCanvas>` must import `maplibre-gl/dist/maplibre-gl.css`
 *   itself (plus `@mailwoman/react/styles.css` for the `.mw-demo-map` container).
 *   `<MapCanvas>` is intrinsically a client component.
 *
 *   A host that server-renders should wrap it in a client boundary (the package's `ClientOnly`),
 *   exactly as the composed `Geocoder` will in a later phase.
 */

import { useState } from "react"
import type { CSSProperties, ReactNode, Ref } from "react"
import { Map } from "react-map-gl/maplibre"
import type { MapProps, MapRef, ViewStateChangeEvent } from "react-map-gl/maplibre"

import { KeyboardPanController } from "#map/canvas/KeyboardPanController"
import { DEFAULT_GLOBE_PROJECTION } from "#map/canvas/projection"
import type { StarfieldOptions } from "#map/canvas/starfield"
import { StarfieldLayer } from "#map/canvas/StarfieldLayer"

/**
 * The style a `<MapCanvas>` renders — a style URL or an inline/composed `StyleSpecification`.
 */
export type MapCanvasStyle = NonNullable<MapProps["mapStyle"]>

/**
 * Override for the `<Map>` props `<MapCanvas>` doesn't surface explicitly
 * (e.g. `minZoom`, `attributionControl`, `maplibreLogo`).
 *
 * The controlled fields MapCanvas owns are omitted so they can't be set twice.
 */
export type MapCanvasExtraProps = Partial<
	Omit<MapProps, "mapStyle" | "initialViewState" | "viewState" | "onMove" | "children" | "style" | "ref">
>

export interface MapCanvasProps {
	/**
	 * The map style — host-composed `StyleSpecification` or a style URL.
	 */
	mapStyle: MapCanvasStyle
	/**
	 * Uncontrolled initial camera.
	 *
	 * Use this or `viewState`, not both.
	 */
	initialViewState?: MapProps["initialViewState"]
	/**
	 * Controlled camera.
	 *
	 * Pair with `onMove` to persist it.
	 */
	viewState?: MapProps["viewState"]
	/**
	 * Fired on every camera change (drag/zoom/rotate) — the hook for viewport-bias persistence.
	 */
	onMove?: (event: ViewStateChangeEvent) => void
	/**
	 * Map projection.
	 *
	 * @defaultValue {@link DEFAULT_GLOBE_PROJECTION} (globe through z9.25, Mercator from z9.6).
	 */
	projection?: MapProps["projection"]
	/**
	 * Forwarded to the underlying `<Map>` for imperative access (`useMap`/`flyTo` in later phases).
	 */
	mapRef?: Ref<MapRef>
	/**
	 * Overlays, markers and controls — rendered as `<Map>` children.
	 *
	 * Empty in phase 1.
	 */
	children?: ReactNode
	/**
	 * Class on the wrapper element.
	 */
	className?: string
	/**
	 * Inline style on the wrapper element (sizing lives here or on `.mw-demo-map`).
	 */
	style?: CSSProperties
	/**
	 * Other `<Map>` props that MapCanvas doesn't surface explicitly.
	 */
	mapProps?: MapCanvasExtraProps
	/**
	 * Draw a procedural star sky around the globe.
	 *
	 * `true` uses the default sky, and an options object shapes it.
	 * The sky draws only while the projection is globe.
	 *
	 * @defaultValue `false`
	 */
	starfield?: boolean | StarfieldOptions
}

const FILL: CSSProperties = { width: "100%", height: "100%" }

// MapLibre defaults `zoomLevelsToOverscale` to 4 (`maxZoom - 4 = 18`), slicing z15 street tiles
// into z18 sub-tiles whose 128/4096 (~4.3 m) clip buffer is narrower than 2-4 lane road casings.
// Direct z15 overscaling keeps the 34.7 m z15 buffer so wide casings never clip into triangles.
const DEFAULT_MAP_MAX_ZOOM = 22
const STREET_VECTOR_MAX_ZOOM = 15

// The sky canvas fills `.mw-demo-map`, which is positioned.
// The map follows it in document order, so it stacks above the sky,
// and its canvas stays transparent outside the globe.
const SKY: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }
const FILL_ABOVE_SKY: CSSProperties = { ...FILL, position: "relative" }

/**
 * The controlled-viewport map shell.
 *
 * Renders a sized wrapper around a `react-map-gl/maplibre` `<Map>`; everything
 * host-specific (the composed `mapStyle`, the initial center) is injected.
 * Overlays arrive as `children`.
 */
export function MapCanvas({
	mapStyle,
	initialViewState,
	viewState,
	onMove,
	projection = DEFAULT_GLOBE_PROJECTION,
	mapRef,
	children,
	className,
	style,
	mapProps,
	starfield = false,
}: MapCanvasProps): ReactNode {
	const wrapperClassName = className ? `mw-demo-map ${className}` : "mw-demo-map"
	const [skyCanvas, setSkyCanvas] = useState<HTMLCanvasElement | null>(null)
	const starfieldOptions = starfield === true ? {} : starfield || null

	const smoothKeyboardEnabled = mapProps?.keyboard !== false

	const zoomLevelsToOverscale =
		mapProps?.zoomLevelsToOverscale ??
		Math.max(0, Math.ceil((mapProps?.maxZoom ?? DEFAULT_MAP_MAX_ZOOM) - STREET_VECTOR_MAX_ZOOM))

	return (
		<div className={wrapperClassName} style={style}>
			{starfieldOptions ? <canvas ref={setSkyCanvas} data-mw-sky-canvas="" style={SKY} aria-hidden="true" /> : null}
			<Map
				{...mapProps}
				zoomLevelsToOverscale={zoomLevelsToOverscale}
				keyboard={false}
				ref={mapRef}
				mapStyle={mapStyle}
				initialViewState={initialViewState}
				viewState={viewState}
				onMove={onMove}
				projection={projection}
				style={starfieldOptions ? FILL_ABOVE_SKY : FILL}
			>
				{smoothKeyboardEnabled ? <KeyboardPanController /> : null}
				{starfieldOptions ? <StarfieldLayer {...starfieldOptions} canvas={skyCanvas} /> : null}
				{children}
			</Map>
		</div>
	)
}
