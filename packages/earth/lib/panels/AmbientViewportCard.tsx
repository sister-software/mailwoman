// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AmbientContext, PlaceTarget } from "@mailwoman/react/map"
import { useReachability } from "@mailwoman/react/network/ReachabilityProvider"
import type { HighlightsResponse, PlaceSummaryResponse } from "@mailwoman/resolver-wof-wasm/remote/place-info"
import type React from "react"
import { useEffect, useState } from "react"
import type { MapGeoJSONFeature, MapInstance } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { placeRefFromTarget } from "#routes"
import { fetchEarthHighlights, fetchEarthPlaceSummary, regionForCoordinates } from "#runtime/place/info"
import { type DwellCriteria, type DwellState, useCameraDwell } from "#scene/camera-dwell"

import styles from "./ambient-viewport-card.module.css"

const DESKTOP_MEDIA = "(min-width: 768px)"
const AMBIENT_DWELL_MS = 2800

/**
 * Below this zoom the globe shows whole continents, so the ambient overlay switches to world news.
 */
const WORLD_NEWS_MAX_ZOOM = 4

/**
 * Below this zoom the card considers country and region labels.
 */
const COUNTRY_SCALE_MAX_ZOOM = 8

const MINUTES_PER_HOUR = 60
const HOURS_PER_DAY = 24

const AMBIENT_DWELL: DwellCriteria = {
	minZoom: 0,
	minPitch: 0,
	dwellMs: AMBIENT_DWELL_MS,
}

const COUNTRY_SCALE_LAYERS = ["places_country", "places_region", "water_label_ocean"] as const

const LOCAL_SCALE_LAYERS = [
	"places_locality",
	"places_subplace",
	"places_region",
	"earth_label_islands",
	"water_label_lakes",
	"places_country",
] as const

const WIKIDATA_QID = /^Q\d+$/u

interface AmbientPayload {
	dwell: DwellState
	map: MapInstance
	target: PlaceTarget | null
	summary: PlaceSummaryResponse | null
	highlights: HighlightsResponse | null
}

function readFeatureName(feature: MapGeoJSONFeature): string | null {
	for (const key of ["displayName", "name:en", "name_en", "name"] as const) {
		const value = feature.properties?.[key]

		if (typeof value === "string" && value.trim()) return value.trim()
	}

	return null
}

function readFeatureQID(feature: MapGeoJSONFeature): string | null {
	const value = feature.properties?.wikidata ?? feature.properties?.["wd:id"]

	if (typeof value !== "string") return null

	const trimmed = value.trim()

	return WIKIDATA_QID.test(trimmed) ? trimmed : null
}

function readFeatureWOFID(feature: MapGeoJSONFeature): number | null {
	for (const key of ["wof:id", "wof_id", "spr_id"] as const) {
		const raw = feature.properties?.[key]
		const numeric = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/u.test(raw) ? Number(raw) : null

		if (numeric != null && Number.isSafeInteger(numeric) && numeric > 0) return numeric
	}

	return null
}

/**
 * Selects the rendered place label nearest the center of the viewport for `layerIDs`.
 */
function centerLabelTarget(map: MapInstance, layerIDs: readonly string[]): PlaceTarget | null {
	const styleLayers = new Set((map.getStyle()?.layers ?? []).map((layer) => layer.id))
	const activeLayers = layerIDs.filter((id) => styleLayers.has(id))

	if (!activeLayers.length) return null

	const canvas = map.getCanvas()
	const width = canvas.clientWidth
	const height = canvas.clientHeight
	const cx = width / 2
	const cy = height / 2
	const padX = width * 0.28
	const padY = height * 0.28

	const features = map.queryRenderedFeatures(
		[
			[cx - padX, cy - padY],
			[cx + padX, cy + padY],
		],
		{ layers: activeLayers }
	)

	let best: { feature: MapGeoJSONFeature; name: string; distSq: number } | null = null

	for (const feature of features) {
		if (feature.geometry.type !== "Point") continue

		const name = readFeatureName(feature)

		if (!name) continue

		const [lon, lat] = feature.geometry.coordinates

		if (typeof lon !== "number" || typeof lat !== "number") continue

		const projected = map.project([lon, lat])
		const dx = projected.x - cx
		const dy = projected.y - cy
		const distSq = dx * dx + dy * dy

		if (!best || distSq < best.distSq) {
			best = { feature, name, distSq }
		}
	}

	if (!best || best.feature.geometry.type !== "Point") return null

	const [lon, lat] = best.feature.geometry.coordinates

	const kind =
		typeof best.feature.properties?.kind_detail === "string"
			? best.feature.properties.kind_detail
			: typeof best.feature.properties?.kind === "string"
				? best.feature.properties.kind
				: null

	return {
		name: best.name,
		placetype: kind,
		lngLat: [lon!, lat!],
		wikidataID: readFeatureQID(best.feature),
		wofID: readFeatureWOFID(best.feature),
	}
}

function relativeTimeLabel(iso: string | null): string | null {
	if (!iso) return null

	const ms = Date.now() - Date.parse(iso)

	if (!Number.isFinite(ms) || ms < 0) return null

	const minutes = Math.floor(ms / 60_000)

	if (minutes < MINUTES_PER_HOUR) return `${Math.max(1, minutes)}m ago`

	const hours = Math.floor(minutes / MINUTES_PER_HOUR)

	if (hours < HOURS_PER_DAY) return `${hours}h ago`

	return `${Math.floor(hours / HOURS_PER_DAY)}d ago`
}

function useWideViewport(): boolean {
	const [wide, setWide] = useState(() =>
		typeof globalThis.matchMedia === "function" ? globalThis.matchMedia(DESKTOP_MEDIA).matches : false
	)

	useEffect(() => {
		if (typeof globalThis.matchMedia !== "function") return

		const media = globalThis.matchMedia(DESKTOP_MEDIA)
		const onChange = () => setWide(media.matches)

		media.addEventListener("change", onChange)

		return () => media.removeEventListener("change", onChange)
	}, [])

	return wide
}

function targetHref(target: PlaceTarget): string {
	const params = new URLSearchParams()

	if (target.name) {
		params.set("q", target.name)
	}

	const ref = placeRefFromTarget(target)

	if (ref) {
		params.set("place", ref)
	}

	const query = params.toString()

	return query ? `/?${query}` : "/"
}

function isPlainPrimaryClick(event: React.MouseEvent<HTMLAnchorElement>): boolean {
	return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

export const AmbientViewportCard: React.FC<AmbientContext> = ({ map, idle, openTarget }) => {
	const wide = useWideViewport()
	const reachable = useReachability()
	const [muted, setMuted] = useState(false)
	const [payload, setPayload] = useState<AmbientPayload | null>(null)
	const [failedThumbnailURL, setFailedThumbnailURL] = useState<string | null>(null)

	const active = Boolean(map && idle && wide && reachable && !muted)
	const dwell = useCameraDwell(active ? map : null, AMBIENT_DWELL, active)

	useEffect(() => {
		if (!active || !dwell.armed || !map) return

		const zoom = map.getZoom()
		const world = zoom < WORLD_NEWS_MAX_ZOOM

		const target = world
			? null
			: centerLabelTarget(map, zoom < COUNTRY_SCALE_MAX_ZOOM ? COUNTRY_SCALE_LAYERS : LOCAL_SCALE_LAYERS)

		if (!world && !target) return

		const region = target?.lngLat ? regionForCoordinates(...target.lngLat) : "world"
		const controller = new AbortController()

		void (async () => {
			const highlightsPromise = fetchEarthHighlights(
				PRODUCTION_CONFIG.landmarkAPIURL,
				{ region, placeName: target?.name },
				controller.signal
			)

			const summary = target
				? await fetchEarthPlaceSummary(
						PRODUCTION_CONFIG.landmarkAPIURL,
						{ qid: target.wikidataID ?? null, title: target.name },
						controller.signal
					)
				: null

			if (controller.signal.aborted) return

			if (summary) {
				setPayload({ dwell, map, target, summary, highlights: null })
			}

			const highlights = await highlightsPromise

			if (controller.signal.aborted || !highlights?.items.length) return

			setPayload({ dwell, map, target, summary, highlights })
		})()

		return () => controller.abort()
	}, [active, dwell, map])

	if (!payload) return null

	const { summary, highlights, target } = payload
	const headlines = highlights?.items.slice(0, target ? 2 : 3) ?? []
	// The previous result stays mounted for its exit transition.
	const visible = active && dwell.armed && payload.dwell === dwell && payload.map === map

	const stopMapPropagation = (event: React.SyntheticEvent) => {
		event.stopPropagation()
	}

	const onOpenPlace = (event: React.MouseEvent<HTMLAnchorElement>) => {
		if (!target || !isPlainPrimaryClick(event)) return

		event.preventDefault()
		openTarget(target)
	}

	return (
		<aside
			className={visible ? `${styles.container} ${styles.visible}` : styles.container}
			aria-label="Viewport highlights"
			inert={!visible}
		>
			<div
				className={styles.inner}
				onPointerDown={stopMapPropagation}
				onMouseDown={stopMapPropagation}
				onClick={stopMapPropagation}
				onWheel={stopMapPropagation}
			>
				<button
					type="button"
					className={styles.dismiss}
					aria-label="Hide viewport highlights"
					onClick={() => setMuted(true)}
				>
					×
				</button>

				{target ? (
					<div className={styles.placeBlock}>
						<div className={styles.placeText}>
							<h2 className={styles.title}>{summary?.title ?? target.name}</h2>
							{summary?.description ? <p className={styles.description}>{summary.description}</p> : null}
							{summary?.extract ? <p className={styles.extract}>{summary.extract}</p> : null}
							<div className={styles.placeActions}>
								<a className={styles.exploreLink} href={targetHref(target)} onClick={onOpenPlace}>
									Explore place →
								</a>
								{summary?.wikipediaURL ? (
									<a
										className={styles.externalLink}
										href={summary.wikipediaURL}
										target="_blank"
										rel="noopener noreferrer"
									>
										Wikipedia ↗
									</a>
								) : null}
							</div>
						</div>

						{summary?.thumbnailURL && summary.thumbnailURL !== failedThumbnailURL ? (
							<img
								key={summary.thumbnailURL}
								className={styles.thumb}
								src={summary.thumbnailURL}
								alt=""
								decoding="async"
								crossOrigin="anonymous"
								referrerPolicy="no-referrer"
								onError={(event) => setFailedThumbnailURL(event.currentTarget.getAttribute("src"))}
							/>
						) : null}
					</div>
				) : (
					<h2 className={styles.title}>World headlines</h2>
				)}

				<div className={headlines.length ? `${styles.news} ${styles.newsVisible}` : styles.news}>
					<div className={styles.newsInner}>
						{target && headlines.length ? <h3 className={styles.newsTitle}>Local headlines</h3> : null}
						<ul className={styles.headlines}>
							{headlines.map((item) => {
								const age = relativeTimeLabel(item.publishedAt)

								return (
									<li key={item.url} className={styles.headlineItem}>
										<a className={styles.headlineLink} href={item.url} target="_blank" rel="noopener noreferrer">
											<span className={styles.headlineTitle}>{item.title}</span>
											<span className={styles.headlineMeta}>{age ? `${item.source} · ${age}` : item.source} ↗</span>
										</a>
									</li>
								)
							})}
						</ul>
					</div>
				</div>
			</div>
		</aside>
	)
}
