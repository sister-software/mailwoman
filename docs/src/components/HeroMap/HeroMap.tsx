// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The home page map frames each stop's country while the address types and parses,
 * then flies down to the resolved rooftop coordinate.
 */

import "#shared/maplibre/worker/index"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { MailwomanBaseTileSetID } from "@mailwoman/cartographer/base/theme"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Map, Marker, type MapRef } from "react-map-gl/maplibre"

import { createHeroBasemapStyle } from "../../shared/maplibre/basemap.ts"
import { CompactAttributionControl } from "../../shared/maplibre/CompactAttributionControl.tsx"

import "../../shared/maplibre/minimal.module.css"
import {
	collectCountryTileURLs,
	collectDescentTileURLs,
	collectOverviewTileURLs,
	prefetchTileURLs,
} from "./prefetch.ts"
import type { HeroDemoPhase } from "./sequence.ts"
import { TourStops, type TourStop } from "./tour.ts"

import styles from "./styles.module.css"

const COUNTRY_FLY_DURATION_MS = 2100
const COUNTRY_FLY_CURVE = 1.3
const ZOOM_EASE_DURATION_MS = 1800
const DESCENT_PREFETCH_DELAY_MS = 250
const NEXT_COUNTRY_PREFETCH_DELAY_MS = 900

export default function HeroMap({
	stop,
	phase,
	reducedMotion,
	onReady,
	onCameraSettled,
}: {
	stop: TourStop
	phase: HeroDemoPhase
	reducedMotion: boolean
	onReady: () => void
	onCameraSettled: (settledPhase: "country" | "zooming") => void
}): ReactNode {
	const mapRef = useRef<MapRef>(null)
	const readyRef = useRef(false)
	const lastCameraKeyRef = useRef<string>(`${stop.query}:${reducedMotion ? "zooming" : "country"}`)
	const [ready, setReady] = useState(false)

	const {
		i18n: { currentLocale, localeConfigs },
	} = useDocusaurusContext()

	const isRTL = localeConfigs[currentLocale]?.direction === "rtl"

	// Keep the style identity constant across tour stops so MapLibre retains its tile cache.
	const mapStyle = useMemo(() => createHeroBasemapStyle(currentLocale), [currentLocale])

	const initialTarget = reducedMotion
		? { center: stop.coordinates, zoom: stop.zoom }
		: { center: stop.countryCenter, zoom: stop.countryZoom }

	const [initialLon, initialLat] = initialTarget.center

	useEffect(() => {
		const map = mapRef.current

		if (!map) return

		if (reducedMotion) {
			const reducedKey = `${stop.query}:zooming`

			if (lastCameraKeyRef.current === reducedKey) return
			lastCameraKeyRef.current = reducedKey

			const offset = Math.round(map.getContainer().clientWidth * 0.45)

			map.jumpTo({
				center: [stop.coordinates[0], stop.coordinates[1]],
				zoom: stop.zoom,
				padding: isRTL ? { left: 0, right: offset, top: 0, bottom: 0 } : { left: offset, right: 0, top: 0, bottom: 0 },
			})

			return
		}

		if (phase !== "country" && phase !== "zooming") return

		const cameraKey = `${stop.query}:${phase}`

		if (lastCameraKeyRef.current === cameraKey) return
		lastCameraKeyRef.current = cameraKey

		const offset = Math.round(map.getContainer().clientWidth * 0.45)

		const padding = isRTL
			? { left: 0, right: offset, top: 0, bottom: 0 }
			: { left: offset, right: 0, top: 0, bottom: 0 }

		let cancelled = false
		const mapInstance = map.getMap()

		const finishMove = () => {
			if (cancelled) return

			onCameraSettled(phase)
		}

		const onMoveEnd = () => {
			if (cancelled) return

			if (mapInstance.areTilesLoaded()) {
				finishMove()

				return
			}

			mapInstance.once("idle", finishMove)
		}

		if (phase === "country") {
			map.flyTo({
				center: [stop.countryCenter[0], stop.countryCenter[1]],
				zoom: stop.countryZoom,
				padding,
				duration: COUNTRY_FLY_DURATION_MS,
				curve: COUNTRY_FLY_CURVE,
				essential: true,
			})
		} else {
			map.easeTo({
				center: [stop.coordinates[0], stop.coordinates[1]],
				zoom: stop.zoom,
				padding,
				duration: ZOOM_EASE_DURATION_MS,
				essential: true,
			})
		}

		mapInstance.once("moveend", onMoveEnd)

		return () => {
			cancelled = true
			mapInstance.off("moveend", onMoveEnd)
			mapInstance.off("idle", finishMove)
		}
	}, [stop, phase, reducedMotion, isRTL, onCameraSettled])

	// Warm the active stop's street landing tiles while framing the country, typing, and parsing.
	useEffect(() => {
		if (!ready || reducedMotion) return

		const controller = new AbortController()

		const timer = globalThis.setTimeout(() => {
			void prefetchTileURLs(collectDescentTileURLs(stop), { signal: controller.signal })
		}, DESCENT_PREFETCH_DELAY_MS)

		return () => {
			globalThis.clearTimeout(timer)
			controller.abort()
		}
	}, [ready, stop, reducedMotion])

	const isResolved = phase === "resolved"

	// Warm the next stop's country overview tiles during the resolved hold.
	useEffect(() => {
		if (!ready || reducedMotion || !isResolved) return

		const currentIndex = TourStops.findIndex((candidate) => candidate.query === stop.query)

		if (currentIndex === -1) return

		const nextStop = TourStops[(currentIndex + 1) % TourStops.length]!
		const controller = new AbortController()

		const timer = globalThis.setTimeout(() => {
			const urls = [...collectOverviewTileURLs(), ...collectCountryTileURLs(nextStop)]
			void prefetchTileURLs(urls, { signal: controller.signal })
		}, NEXT_COUNTRY_PREFETCH_DELAY_MS)

		return () => {
			globalThis.clearTimeout(timer)
			controller.abort()
		}
	}, [ready, stop, isResolved, reducedMotion])

	const showMarker = reducedMotion || phase === "resolved"
	const [markerLon, markerLat] = stop.coordinates

	return (
		<Map
			ref={mapRef}
			mapStyle={mapStyle}
			initialViewState={{
				longitude: initialLon,
				latitude: initialLat,
				zoom: initialTarget.zoom,
				padding: isRTL
					? { left: 0, right: Math.round(globalThis.innerWidth * 0.45), top: 0, bottom: 0 }
					: { left: Math.round(globalThis.innerWidth * 0.45), right: 0, top: 0, bottom: 0 },
			}}
			maxTileCacheZoomLevels={16}
			fadeDuration={0}
			onIdle={(event) => {
				if (readyRef.current) return

				if (event.target.queryRenderedFeatures().some((feature) => feature.source === MailwomanBaseTileSetID)) {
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
			{showMarker ? (
				<Marker key={stop.query} longitude={markerLon} latitude={markerLat} anchor="center">
					<span className={styles.marker} aria-hidden="true" />
				</Marker>
			) : null}
		</Map>
	)
}
