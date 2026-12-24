// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Homepage map showing country outlines, native MapLibre dives, morphing administrative outlines,
 * sub-admin-1 label filtering outside the active outline, and a scaled target venue label.
 */

import "#shared/maplibre/worker/index"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { MailwomanBaseTileSetID } from "@mailwoman/cartographer/base/theme"
import type { FeatureCollection, Geometry } from "geojson"
import type {
	ExpressionFilterSpecification,
	ExpressionSpecification,
	FilterSpecification,
	GeoJSONSource,
} from "maplibre-gl"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Layer, Map, Marker, Source, type MapRef } from "react-map-gl/maplibre"

import { createHeroBasemapStyle } from "../../shared/maplibre/basemap.ts"
import { CompactAttributionControl } from "../../shared/maplibre/CompactAttributionControl.tsx"

import "../../shared/maplibre/minimal.module.css"
import { animateStraightDive } from "./camera.ts"
import rawGeometries from "./geometries.json"
import { evaluateOutlineMorph, prepareOutlineMorph } from "./morph.ts"
import {
	collectCountryTileURLs,
	collectDescentTileURLs,
	collectOverviewTileURLs,
	prefetchTileURLs,
} from "./prefetch.ts"
import { cameraStepKey, type HeroDemoPhase } from "./sequence.ts"
import { TourStops, type TourStop } from "./tour.ts"

import styles from "./styles.module.css"

const COUNTRY_DIVE_DURATION_MS = 1650
const PLACE_DIVE_DURATION_MS = 950
const ROOFTOP_DIVE_DURATION_MS = 1150
const OUTLINE_MORPH_DURATION_MS = 260
const DESCENT_PREFETCH_DELAY_MS = 250
const NEXT_COUNTRY_PREFETCH_DELAY_MS = 900
const SYMBOL_FADE_DURATION_MS = 350
const OUTLINE_FADE_MS = 280
const HERO_ACCENT_HEX = "#e6007a"
const OUTLINE_SOURCE_ID = "hero-outline"

/**
 * Place label layers below admin-1 (`places_region`) that filter to the active outline during
 * country and administrative place steps so off-region city/neighborhood labels stay quiet.
 */
const SUB_ADMIN1_LABEL_LAYERS = ["places_locality", "places_subplace"] as const

const HERO_GEOMETRIES = rawGeometries as Readonly<Record<string, Geometry>>

const EMPTY_FEATURE_COLLECTION: FeatureCollection = {
	type: "FeatureCollection",
	features: [],
}

function featureCollectionFor(geometry: Geometry | null): FeatureCollection {
	if (!geometry) return EMPTY_FEATURE_COLLECTION

	return {
		type: "FeatureCollection",
		features: [{ type: "Feature", properties: {}, geometry }],
	}
}

function computeHorizontalPadding(containerWidth: number, isRTL: boolean) {
	const offset = Math.round(containerWidth * 0.45)

	// Card sits on the right side in LTR (left side in RTL), so pad that edge to center features in open canvas.
	return isRTL ? { left: offset, right: 0, top: 0, bottom: 0 } : { left: 0, right: offset, top: 0, bottom: 0 }
}

export default function HeroMap({
	stop,
	phase,
	placeIndex,
	cameraSettled,
	venueLabelVisible,
	reducedMotion,
	paused = false,
	onReady,
	onCameraSettled,
}: {
	stop: TourStop
	phase: HeroDemoPhase
	placeIndex: number
	cameraSettled: boolean
	venueLabelVisible: boolean
	reducedMotion: boolean
	paused?: boolean
	onReady: () => void
	onCameraSettled: (key: string) => void
}): ReactNode {
	const mapRef = useRef<MapRef>(null)
	const readyRef = useRef(false)
	const lastCameraKeyRef = useRef<string>(cameraStepKey(stop, reducedMotion ? "resolved" : "country", -1))

	const renderedOutlineRef = useRef<{ stopQuery: string; key: string | null; geometry: Geometry | null }>({
		stopQuery: stop.query,
		key: null,
		geometry: null,
	})

	const [ready, setReady] = useState(false)

	const {
		i18n: { currentLocale, localeConfigs },
	} = useDocusaurusContext()

	const isRTL = localeConfigs[currentLocale]?.direction === "rtl"

	// Keep the style identity constant across tour stops so MapLibre retains its tile cache.
	const mapStyle = useMemo(() => createHeroBasemapStyle(currentLocale), [currentLocale])

	const baseLabelFilters = useMemo(() => {
		const filters = new globalThis.Map<string, ExpressionFilterSpecification | undefined>()

		for (const layerID of SUB_ADMIN1_LABEL_LAYERS) {
			const layer = mapStyle.layers.find((entry) => entry.id === layerID)
			const filter: FilterSpecification | undefined = layer && "filter" in layer ? layer.filter : undefined
			filters.set(layerID, filter as ExpressionFilterSpecification | undefined)
		}

		return filters
	}, [mapStyle])

	const initialTarget = reducedMotion
		? { center: stop.coordinates, zoom: stop.zoom }
		: { center: stop.countryCenter, zoom: stop.countryZoom }

	const [initialLon, initialLat] = initialTarget.center

	const activeOutline = useMemo(() => {
		if (reducedMotion || phase === "resolved") {
			const geometry = HERO_GEOMETRIES[stop.footprintGeometry] ?? null

			return {
				key: stop.footprintGeometry,
				geometry,
				visible: true,
				kind: "footprint" as const,
				morphDurationMs: reducedMotion ? 0 : OUTLINE_MORPH_DURATION_MS,
			}
		}

		// Hold the previous boundary while diving down to the rooftop, then morph quickly once settled.
		if (phase === "zooming") {
			const lastPlace = stop.places.at(-1)
			const key = lastPlace ? lastPlace.geometry : stop.countryGeometry
			const geometry = HERO_GEOMETRIES[key] ?? null

			return {
				key,
				geometry,
				visible: Boolean(geometry),
				kind: lastPlace ? ("place" as const) : ("country" as const),
				morphDurationMs: 0,
			}
		}

		if (phase === "country" || phase === "parsed") {
			const geometry = HERO_GEOMETRIES[stop.countryGeometry] ?? null

			return {
				key: stop.countryGeometry,
				geometry,
				visible: ready && cameraSettled,
				kind: "country" as const,
				morphDurationMs: 0,
			}
		}

		if (phase === "place") {
			// Wait until the camera lands before morphing the outline into the newly framed place.
			if (!cameraSettled) {
				const priorPlace = placeIndex > 0 ? stop.places[placeIndex - 1] : undefined
				const key = priorPlace ? priorPlace.geometry : stop.countryGeometry
				const geometry = HERO_GEOMETRIES[key] ?? null

				return {
					key,
					geometry,
					visible: Boolean(geometry),
					kind: priorPlace ? ("place" as const) : ("country" as const),
					morphDurationMs: 0,
				}
			}

			const place = stop.places[placeIndex]
			const geometry = place ? (HERO_GEOMETRIES[place.geometry] ?? null) : null

			return {
				key: place?.geometry ?? null,
				geometry,
				visible: Boolean(geometry),
				kind: "place" as const,
				morphDurationMs: OUTLINE_MORPH_DURATION_MS,
			}
		}

		return {
			key: null,
			geometry: null,
			visible: false,
			kind: "country" as const,
			morphDurationMs: 0,
		}
	}, [cameraSettled, phase, placeIndex, ready, reducedMotion, stop])

	const initialOutlineData = useMemo(
		() => featureCollectionFor(HERO_GEOMETRIES[reducedMotion ? stop.footprintGeometry : stop.countryGeometry] ?? null),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- Source data updates imperatively for smooth morphs.
		[]
	)

	// Drive camera legs via native MapLibre easeTo/flyTo, halting immediately when scrolled out of view.
	useEffect(() => {
		const map = mapRef.current

		if (!map) return

		const mapInstance = map.getMap()

		if (paused) {
			mapInstance.stop()

			return
		}

		const targetKey = cameraStepKey(stop, phase, placeIndex)

		if (reducedMotion) {
			if (lastCameraKeyRef.current === targetKey) return
			lastCameraKeyRef.current = targetKey

			mapInstance.jumpTo({
				center: [stop.coordinates[0], stop.coordinates[1]],
				zoom: stop.zoom,
				padding: computeHorizontalPadding(map.getContainer().clientWidth, isRTL),
			})

			return
		}

		if (phase !== "country" && phase !== "place" && phase !== "zooming") return

		if (lastCameraKeyRef.current === targetKey) return
		lastCameraKeyRef.current = targetKey

		const padding = computeHorizontalPadding(map.getContainer().clientWidth, isRTL)
		const activePlace = phase === "place" ? stop.places[placeIndex] : undefined

		const target =
			phase === "country"
				? { center: stop.countryCenter, zoom: stop.countryZoom, durationMs: COUNTRY_DIVE_DURATION_MS, arc: true }
				: activePlace
					? { center: activePlace.center, zoom: activePlace.zoom, durationMs: PLACE_DIVE_DURATION_MS, arc: false }
					: { center: stop.coordinates, zoom: stop.zoom, durationMs: ROOFTOP_DIVE_DURATION_MS, arc: false }

		let cancelled = false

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
				arc: target.arc,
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
	}, [stop, phase, placeIndex, reducedMotion, paused, isRTL, onCameraSettled])

	// Morph the outline across nested steps of the same address.
	// Replace it directly when the stop changes.
	useEffect(() => {
		const map = mapRef.current

		if (!map || !ready) return

		const source = map.getMap().getSource(OUTLINE_SOURCE_ID) as GeoJSONSource | undefined

		if (!source) return

		const previous = renderedOutlineRef.current
		const nextGeom = activeOutline.geometry

		if (previous.key === activeOutline.key && previous.stopQuery === stop.query) {
			return
		}

		const shouldMorph =
			!reducedMotion &&
			!paused &&
			previous.stopQuery === stop.query &&
			previous.geometry != null &&
			nextGeom != null &&
			activeOutline.morphDurationMs > 0

		if (!shouldMorph) {
			source.setData(featureCollectionFor(nextGeom))
			renderedOutlineRef.current = { stopQuery: stop.query, key: activeOutline.key, geometry: nextGeom }

			return
		}

		const plan = prepareOutlineMorph(previous.geometry!, nextGeom!)

		if (!plan) {
			source.setData(featureCollectionFor(nextGeom))
			renderedOutlineRef.current = { stopQuery: stop.query, key: activeOutline.key, geometry: nextGeom }

			return
		}

		let frameID = 0
		let cancelled = false
		let startedAt: number | null = null
		const duration = activeOutline.morphDurationMs

		const step = (now: number) => {
			if (cancelled) return

			startedAt ??= now
			const progress = Math.min(1, (now - startedAt) / duration)
			source.setData(evaluateOutlineMorph(plan, progress))

			if (progress < 1) {
				frameID = globalThis.requestAnimationFrame(step)

				return
			}

			renderedOutlineRef.current = { stopQuery: stop.query, key: activeOutline.key, geometry: nextGeom }
		}

		frameID = globalThis.requestAnimationFrame(step)

		return () => {
			cancelled = true

			if (frameID) {
				globalThis.cancelAnimationFrame(frameID)
			}

			source.setData(featureCollectionFor(nextGeom))
			renderedOutlineRef.current = { stopQuery: stop.query, key: activeOutline.key, geometry: nextGeom }
		}
	}, [
		activeOutline.geometry,
		activeOutline.key,
		activeOutline.morphDurationMs,
		paused,
		ready,
		reducedMotion,
		stop.query,
	])

	// Filter sub-admin-1 labels (cities and neighborhoods) to the active outline once per discrete step.
	useEffect(() => {
		const map = mapRef.current

		if (!map || !ready) return

		const mapInstance = map.getMap()

		const shouldConstrain =
			!reducedMotion &&
			(phase === "country" || phase === "parsed" || phase === "place") &&
			activeOutline.geometry != null

		for (const layerID of SUB_ADMIN1_LABEL_LAYERS) {
			if (!mapInstance.getLayer(layerID)) continue

			const baseFilter = baseLabelFilters.get(layerID)

			if (shouldConstrain && activeOutline.geometry) {
				const withinFilter: ExpressionSpecification = ["within", activeOutline.geometry]
				const combined: FilterSpecification = baseFilter != null ? ["all", baseFilter, withinFilter] : withinFilter

				mapInstance.setFilter(layerID, combined)
			} else {
				mapInstance.setFilter(layerID, baseFilter ?? null)
			}
		}
	}, [activeOutline.geometry, baseLabelFilters, phase, ready, reducedMotion])

	// Warm the active stop's intermediate place and street landing tiles while framing the country and parsing.
	useEffect(() => {
		if (!ready || reducedMotion || paused) return

		const controller = new AbortController()

		const timer = globalThis.setTimeout(() => {
			void prefetchTileURLs(collectDescentTileURLs(stop), { signal: controller.signal })
		}, DESCENT_PREFETCH_DELAY_MS)

		return () => {
			globalThis.clearTimeout(timer)
			controller.abort()
		}
	}, [ready, stop, reducedMotion, paused])

	const isResolved = phase === "resolved"

	// Warm the next stop's country overview tiles during the resolved hold.
	useEffect(() => {
		if (!ready || reducedMotion || paused || !isResolved) return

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
	}, [ready, stop, isResolved, reducedMotion, paused])

	const showMarker = reducedMotion || phase === "resolved"
	const showVenueLabel = reducedMotion || (phase === "resolved" && venueLabelVisible)
	const [markerLon, markerLat] = stop.coordinates

	const fillOpacity = !activeOutline.visible
		? 0
		: activeOutline.kind === "country"
			? 0
			: activeOutline.kind === "footprint"
				? 0.22
				: 0.08

	return (
		<Map
			ref={mapRef}
			mapStyle={mapStyle}
			initialViewState={{
				longitude: initialLon,
				latitude: initialLat,
				zoom: initialTarget.zoom,
				padding: computeHorizontalPadding(globalThis.innerWidth, isRTL),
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
			<Source id={OUTLINE_SOURCE_ID} type="geojson" data={initialOutlineData}>
				<Layer
					id="hero-outline-fill"
					type="fill"
					paint={{
						"fill-color": HERO_ACCENT_HEX,
						"fill-opacity": fillOpacity,
						"fill-opacity-transition": { duration: OUTLINE_FADE_MS, delay: 0 },
					}}
				/>
				<Layer
					id="hero-outline-casing"
					type="line"
					layout={{ "line-join": "round", "line-cap": "round" }}
					paint={{
						"line-color": "#ffffff",
						"line-width": activeOutline.kind === "footprint" ? 5.5 : 4.5,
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
						"line-width": activeOutline.kind === "footprint" ? 3 : 2.2,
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
