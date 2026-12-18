// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The home page map marks the result Earth recorded for the example address.
 */

import "#shared/maplibre/worker/index"
import { useColorMode } from "@docusaurus/theme-common"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Map, Marker, type MapRef } from "react-map-gl/maplibre"

import { BASEMAP_SOURCE_ID, createDocsBasemapStyle } from "../../shared/maplibre/basemap.ts"
import { CompactAttributionControl } from "../../shared/maplibre/CompactAttributionControl.tsx"

import "../../shared/maplibre/minimal.module.css"
import { collectFlightTileURLs, collectOverviewTileURLs, prefetchTileURLs } from "./prefetch.ts"
import { TourStops, type TourStop } from "./tour.ts"

import styles from "./styles.module.css"

const FLY_DURATION_MS = 2800
const FLY_CURVE = 1.35
const PREFETCH_DELAY_MS = 400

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
	const readyRef = useRef(false)
	const prevStopQueryRef = useRef(stop.query)
	const [ready, setReady] = useState(false)
	const [settledStop, setSettledStop] = useState(stop)
	const { colorMode } = useColorMode()

	const {
		i18n: { currentLocale, localeConfigs },
	} = useDocusaurusContext()

	const isRTL = localeConfigs[currentLocale]?.direction === "rtl"

	// Keep the style identity constant across tour stops so MapLibre retains its tile cache.
	const mapStyle = useMemo(
		() => createDocsBasemapStyle({ lang: currentLocale, colorMode, variant: "hero" }),
		[colorMode, currentLocale]
	)

	const [initialLon, initialLat] = stop.coordinates

	useEffect(() => {
		if (prevStopQueryRef.current === stop.query) return
		prevStopQueryRef.current = stop.query

		const map = mapRef.current

		if (!map) return

		const [longitude, latitude] = stop.coordinates

		const offset = Math.round(map.getContainer().clientWidth * 0.45)

		const camera = {
			center: [longitude, latitude] as [number, number],
			zoom: stop.zoom,
			padding: isRTL ? { left: 0, right: offset, top: 0, bottom: 0 } : { left: offset, right: 0, top: 0, bottom: 0 },
		}

		if (reducedMotion) {
			map.jumpTo(camera)

			return
		}

		let cancelled = false
		const mapInstance = map.getMap()

		const onArrive = () => {
			if (cancelled) return

			setSettledStop(stop)
		}

		map.flyTo({
			...camera,
			duration: FLY_DURATION_MS,
			curve: FLY_CURVE,
			essential: true,
		})

		mapInstance.once("moveend", onArrive)

		return () => {
			cancelled = true
			mapInstance.off("moveend", onArrive)
		}
	}, [stop, reducedMotion, isRTL])

	const markerStop = reducedMotion ? stop : settledStop

	useEffect(() => {
		if (!ready || reducedMotion) return

		const currentIndex = TourStops.findIndex((candidate) => candidate.query === markerStop.query)

		if (currentIndex === -1) return

		const nextStop = TourStops[(currentIndex + 1) % TourStops.length]!
		const controller = new AbortController()

		const timer = globalThis.setTimeout(() => {
			const urls = [...collectOverviewTileURLs(), ...collectFlightTileURLs(markerStop, nextStop)]
			void prefetchTileURLs(urls, { signal: controller.signal })
		}, PREFETCH_DELAY_MS)

		return () => {
			globalThis.clearTimeout(timer)
			controller.abort()
		}
	}, [ready, markerStop, reducedMotion])

	const [markerLon, markerLat] = markerStop.coordinates

	return (
		<Map
			ref={mapRef}
			mapStyle={mapStyle}
			initialViewState={{
				longitude: initialLon,
				latitude: initialLat,
				zoom: stop.zoom,
				padding: isRTL
					? { left: 0, right: Math.round(globalThis.innerWidth * 0.45), top: 0, bottom: 0 }
					: { left: Math.round(globalThis.innerWidth * 0.45), right: 0, top: 0, bottom: 0 },
			}}
			maxTileCacheZoomLevels={16}
			fadeDuration={0}
			onIdle={(event) => {
				if (readyRef.current) return

				if (event.target.queryRenderedFeatures().some((feature) => feature.source === BASEMAP_SOURCE_ID)) {
					readyRef.current = true
					setReady(true)
					onReady()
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
	)
}
