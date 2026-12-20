// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Homepage map showing country outlines, straight-line place dives, building footprints,
 * and a scaled target venue label.
 */

import "#shared/maplibre/worker/index"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { MailwomanBaseTileSetID } from "@mailwoman/cartographer/base/theme"
import type { FeatureCollection, Geometry } from "geojson"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Layer, Map, Marker, Source, type MapRef } from "react-map-gl/maplibre"

import { createHeroBasemapStyle } from "../../shared/maplibre/basemap.ts"
import { CompactAttributionControl } from "../../shared/maplibre/CompactAttributionControl.tsx"

import "../../shared/maplibre/minimal.module.css"
import { animateStraightDive } from "./camera.ts"
import rawGeometries from "./geometries.json"
import {
	collectCountryTileURLs,
	collectDescentTileURLs,
	collectOverviewTileURLs,
	prefetchTileURLs,
} from "./prefetch.ts"
import { cameraStepKey, type HeroDemoPhase } from "./sequence.ts"
import { TourStops, type TourStop } from "./tour.ts"

import styles from "./styles.module.css"

const COUNTRY_DIVE_DURATION_MS = 1800
const PLACE_DIVE_DURATION_MS = 950
const ROOFTOP_DIVE_DURATION_MS = 1150
const DESCENT_PREFETCH_DELAY_MS = 250
const NEXT_COUNTRY_PREFETCH_DELAY_MS = 900
const SYMBOL_FADE_DURATION_MS = 350
const OUTLINE_FADE_MS = 280
const HERO_ACCENT_HEX = "#e6007a"

const HERO_GEOMETRIES = rawGeometries as Readonly<Record<string, Geometry>>

const EMPTY_FEATURE_COLLECTION: FeatureCollection = {
	type: "FeatureCollection",
	features: [],
}

function featureCollectionFor(geometryKey: string | null): FeatureCollection {
	if (!geometryKey) return EMPTY_FEATURE_COLLECTION

	const geometry = HERO_GEOMETRIES[geometryKey]

	if (!geometry) return EMPTY_FEATURE_COLLECTION

	return {
		type: "FeatureCollection",
		features: [{ type: "Feature", properties: {}, geometry }],
	}
}

export default function HeroMap({
	stop,
	phase,
	placeIndex,
	cameraSettled,
	venueLabelVisible,
	reducedMotion,
	onReady,
	onCameraSettled,
}: {
	stop: TourStop
	phase: HeroDemoPhase
	placeIndex: number
	cameraSettled: boolean
	venueLabelVisible: boolean
	reducedMotion: boolean
	onReady: () => void
	onCameraSettled: (key: string) => void
}): ReactNode {
	const mapRef = useRef<MapRef>(null)
	const readyRef = useRef(false)
	const lastCameraKeyRef = useRef<string>(cameraStepKey(stop, reducedMotion ? "resolved" : "country", -1))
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

		const targetKey = cameraStepKey(stop, phase, placeIndex)

		if (reducedMotion) {
			if (lastCameraKeyRef.current === targetKey) return
			lastCameraKeyRef.current = targetKey

			const offset = Math.round(map.getContainer().clientWidth * 0.45)

			map.jumpTo({
				center: [stop.coordinates[0], stop.coordinates[1]],
				zoom: stop.zoom,
				padding: isRTL ? { left: 0, right: offset, top: 0, bottom: 0 } : { left: offset, right: 0, top: 0, bottom: 0 },
			})

			return
		}

		if (phase !== "country" && phase !== "place" && phase !== "zooming") return

		if (lastCameraKeyRef.current === targetKey) return
		lastCameraKeyRef.current = targetKey

		const offset = Math.round(map.getContainer().clientWidth * 0.45)

		const padding = isRTL
			? { left: 0, right: offset, top: 0, bottom: 0 }
			: { left: offset, right: 0, top: 0, bottom: 0 }

		const activePlace = phase === "place" ? stop.places[placeIndex] : undefined

		const target =
			phase === "country"
				? { center: stop.countryCenter, zoom: stop.countryZoom, durationMs: COUNTRY_DIVE_DURATION_MS }
				: activePlace
					? { center: activePlace.center, zoom: activePlace.zoom, durationMs: PLACE_DIVE_DURATION_MS }
					: { center: stop.coordinates, zoom: stop.zoom, durationMs: ROOFTOP_DIVE_DURATION_MS }

		let cancelled = false
		const mapInstance = map.getMap()

		const finishMove = () => {
			if (cancelled) return

			onCameraSettled(targetKey)
		}

		const cancelDive = animateStraightDive(
			mapInstance,
			{ center: target.center, zoom: target.zoom },
			{
				padding,
				durationMs: target.durationMs,
				onComplete: () => {
					if (cancelled) return

					if (mapInstance.areTilesLoaded()) {
						finishMove()

						return
					}

					mapInstance.once("idle", finishMove)
				},
			}
		)

		return () => {
			cancelled = true
			cancelDive()
			mapInstance.off("idle", finishMove)
		}
	}, [stop, phase, placeIndex, reducedMotion, isRTL, onCameraSettled])

	// Warm the active stop's intermediate place and street landing tiles while framing the country and parsing.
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

	const activeOutline = useMemo(() => {
		if (reducedMotion || phase === "resolved") {
			return { key: stop.footprintGeometry, visible: true, isFootprint: true }
		}

		if (phase === "country" || phase === "typing" || phase === "parsed") {
			return { key: stop.countryGeometry, visible: ready && cameraSettled, isFootprint: false }
		}

		if (phase === "place") {
			const place = stop.places[placeIndex]

			return { key: place?.geometry ?? null, visible: Boolean(place), isFootprint: false }
		}

		return { key: null, visible: false, isFootprint: false }
	}, [cameraSettled, phase, placeIndex, ready, reducedMotion, stop])

	const outlineData = useMemo(() => featureCollectionFor(activeOutline.key), [activeOutline.key])
	const showMarker = reducedMotion || phase === "resolved"
	const showVenueLabel = reducedMotion || (phase === "resolved" && venueLabelVisible)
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
			fadeDuration={SYMBOL_FADE_DURATION_MS}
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
			<Source id="hero-outline" type="geojson" data={outlineData}>
				<Layer
					id="hero-outline-fill"
					type="fill"
					paint={{
						"fill-color": HERO_ACCENT_HEX,
						"fill-opacity": activeOutline.visible ? (activeOutline.isFootprint ? 0.22 : 0.08) : 0,
						"fill-opacity-transition": { duration: OUTLINE_FADE_MS, delay: 0 },
					}}
				/>
				<Layer
					id="hero-outline-casing"
					type="line"
					layout={{ "line-join": "round", "line-cap": "round" }}
					paint={{
						"line-color": "#ffffff",
						"line-width": activeOutline.isFootprint ? 5.5 : 4.5,
						"line-opacity": activeOutline.visible ? 0.88 : 0,
						"line-opacity-transition": { duration: OUTLINE_FADE_MS, delay: 0 },
					}}
				/>
				<Layer
					id="hero-outline-line"
					type="line"
					layout={{ "line-join": "round", "line-cap": "round" }}
					paint={{
						"line-color": HERO_ACCENT_HEX,
						"line-width": activeOutline.isFootprint ? 3 : 2.2,
						"line-opacity": activeOutline.visible ? 0.96 : 0,
						"line-opacity-transition": { duration: OUTLINE_FADE_MS, delay: 0 },
					}}
				/>
			</Source>
			{showMarker ? (
				<Marker key={stop.query} longitude={markerLon} latitude={markerLat} anchor="center">
					<span className={styles.markerAnchor} aria-hidden="true">
						<span className={styles.marker} />
						{showVenueLabel ? (
							<span className={styles.venueLabel} lang={stop.lang} dir="auto">
								{stop.landmark}
							</span>
						) : null}
					</span>
				</Marker>
			) : null}
		</Map>
	)
}
