// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The home page map marks the result Earth recorded for the example address.
 */

import "#shared/maplibre/worker/index"
import { useColorMode } from "@docusaurus/theme-common"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Map, Marker, type MapRef } from "react-map-gl/maplibre"

import {
	BASEMAP_SOURCE_ID,
	createDocsBasemapStyle,
	PLANET_MAX_ZOOM,
	PLANET_TILE_TEMPLATE,
} from "../../shared/maplibre/basemap.ts"
import { CompactAttributionControl } from "../../shared/maplibre/CompactAttributionControl.tsx"

import "../../shared/maplibre/minimal.module.css"
import { TourStops, type TourStop } from "./tour.ts"

import styles from "./styles.module.css"

const CROSSFADE_OUT_MS = 220
const REVEAL_FALLBACK_MS = 450
const PREFETCH_DELAY_MS = 400
const PREFETCH_OFFSETS = [-1, 0, 1] as const

const prefetchedTileURLs = new Set<string>()

function lonLatToTile(longitude: number, latitude: number, zoom: number): { x: number; y: number } {
	const scale = 2 ** zoom
	const latRad = (latitude * Math.PI) / 180
	const x = Math.floor(((longitude + 180) / 360) * scale)
	const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * scale)

	return { x, y }
}

/**
 * Warms the browser HTTP cache with the next tour stop's z15 vector tiles.
 */
function prefetchStopTiles(stop: TourStop): void {
	const [longitude, latitude] = stop.coordinates
	const zoom = Math.min(stop.zoom, PLANET_MAX_ZOOM)
	const { x, y } = lonLatToTile(longitude, latitude, zoom)
	const maxTile = 2 ** zoom - 1

	for (const dx of PREFETCH_OFFSETS) {
		for (const dy of PREFETCH_OFFSETS) {
			const tx = x + dx
			const ty = y + dy

			if (tx < 0 || tx > maxTile || ty < 0 || ty > maxTile) continue

			const url = PLANET_TILE_TEMPLATE.replace("{z}", String(zoom))
				.replace("{x}", String(tx))
				.replace("{y}", String(ty))

			if (prefetchedTileURLs.has(url)) continue
			prefetchedTileURLs.add(url)

			void globalThis.fetch(url, { mode: "cors", credentials: "omit" }).catch(() => {
				prefetchedTileURLs.delete(url)
			})
		}
	}
}

export default function HeroMap({
	stop,
	reducedMotion,
	onReady,
}: {
	stop: TourStop
	reducedMotion: boolean
	onReady: () => void
}): ReactNode {
	const mapRef = useRef<MapRef>(null)
	const frameRef = useRef<HTMLDivElement>(null)
	const readyRef = useRef(false)
	const prevStopQueryRef = useRef(stop.query)
	const [settledStop, setSettledStop] = useState(stop)
	const { colorMode } = useColorMode()

	// Keep the style identity constant across tour stops so MapLibre retains its tile cache.
	const mapStyle = useMemo(() => createDocsBasemapStyle({ colorMode, variant: "hero" }), [colorMode])

	const [initialLon, initialLat] = stop.coordinates

	useEffect(() => {
		if (prevStopQueryRef.current === stop.query) return
		prevStopQueryRef.current = stop.query

		const map = mapRef.current

		if (!map) return

		const [longitude, latitude] = stop.coordinates

		const camera = {
			center: [longitude, latitude] as [number, number],
			zoom: stop.zoom,
			padding: { left: Math.round(map.getContainer().clientWidth * 0.45), right: 0, top: 0, bottom: 0 },
		}

		if (reducedMotion) {
			map.jumpTo(camera)

			return
		}

		let cancelled = false
		let revealTimer: ReturnType<typeof globalThis.setTimeout> | undefined
		const mapInstance = map.getMap()
		const frame = frameRef.current

		const reveal = () => {
			if (cancelled) return

			if (revealTimer != null) {
				globalThis.clearTimeout(revealTimer)
				revealTimer = undefined
			}

			mapInstance.off("idle", reveal)
			frame?.classList.remove(styles.canvasFading!)
		}

		frame?.classList.add(styles.canvasFading!)

		const swapTimer = globalThis.setTimeout(() => {
			if (cancelled) return

			map.jumpTo(camera)
			setSettledStop(stop)
			mapInstance.once("idle", reveal)
			revealTimer = globalThis.setTimeout(reveal, REVEAL_FALLBACK_MS)
		}, CROSSFADE_OUT_MS)

		return () => {
			cancelled = true
			globalThis.clearTimeout(swapTimer)

			if (revealTimer != null) {
				globalThis.clearTimeout(revealTimer)
			}

			mapInstance.off("idle", reveal)
			frame?.classList.remove(styles.canvasFading!)
		}
	}, [stop, reducedMotion])

	const markerStop = reducedMotion ? stop : settledStop

	useEffect(() => {
		if (!readyRef.current || reducedMotion) return

		const currentIndex = TourStops.findIndex((candidate) => candidate.query === markerStop.query)

		if (currentIndex === -1) return

		const nextStop = TourStops[(currentIndex + 1) % TourStops.length]!
		const timer = globalThis.setTimeout(() => prefetchStopTiles(nextStop), PREFETCH_DELAY_MS)

		return () => globalThis.clearTimeout(timer)
	}, [markerStop, reducedMotion])

	const [markerLon, markerLat] = markerStop.coordinates

	return (
		<div ref={frameRef} className={styles.canvasFrame}>
			<Map
				ref={mapRef}
				mapStyle={mapStyle}
				initialViewState={{
					longitude: initialLon,
					latitude: initialLat,
					zoom: stop.zoom,
					padding: { left: Math.round(globalThis.innerWidth * 0.45), right: 0, top: 0, bottom: 0 },
				}}
				maxTileCacheZoomLevels={12}
				fadeDuration={0}
				onIdle={(event) => {
					if (readyRef.current) return

					if (event.target.queryRenderedFeatures().some((feature) => feature.source === BASEMAP_SOURCE_ID)) {
						readyRef.current = true
						onReady()

						if (!reducedMotion && TourStops.length > 1) {
							globalThis.setTimeout(() => prefetchStopTiles(TourStops[1]!), PREFETCH_DELAY_MS)
						}
					}
				}}
				interactive={false}
				attributionControl={false}
				style={{ position: "absolute", inset: 0 }}
			>
				<CompactAttributionControl />
				<Marker key={markerStop.query} longitude={markerLon} latitude={markerLat} anchor="center">
					<span className={styles.marker} aria-hidden="true" />
				</Marker>
			</Map>
		</div>
	)
}
