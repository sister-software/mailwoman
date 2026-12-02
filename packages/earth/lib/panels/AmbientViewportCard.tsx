// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Life with PlayStation–inspired ambient viewport overlay anchored at the bottom-right.
 *
 *   Triggers only on desktop/tablet viewports (`>= 768px`), while online,
 *   idle (no open search result, place card, context menu, or side sheet), and
 *   after the camera rests for {@link AMBIENT_DWELL_MS}.
 *   Zoomed-out globe views highlight global news.
 *
 *   Country views pair regional highlights with a place summary.
 *   City views highlight the local place nearest viewport center.
 */

import type { AmbientContext, PlaceTarget } from "@mailwoman/react/map"
import { useReachability } from "@mailwoman/react/network/ReachabilityProvider"
import type { HighlightsResponse, PlaceSummaryResponse } from "@mailwoman/resolver-wof-wasm/remote/place-info"
import type React from "react"
import { useEffect, useState } from "react"
import type { MapGeoJSONFeature, MapInstance } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { placeRefFromTarget } from "#routes"
import { fetchEarthHighlights, fetchEarthPlaceSummary, regionForCoordinates } from "#runtime/place/info"
import { type DwellCriteria, useCameraDwell } from "#scene/camera-dwell"

import styles from "./ambient-viewport-card.module.css"

const DESKTOP_MEDIA = "(min-width: 768px)"
const AMBIENT_DWELL_MS = 2800

/**
 * Below this zoom the globe shows whole continents, so the ambient overlay switches to world news.
 */
const WORLD_NEWS_MAX_ZOOM = 4

/**
 * Below this zoom the viewport spans countries and regions, pairing regional
 * headlines with a place overview.
 */
const HYBRID_MAX_ZOOM = 8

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

interface ViewportSubject {
	key: string
	mode: "world-news" | "hybrid" | "place"
	region: ReturnType<typeof regionForCoordinates>
	target: PlaceTarget | null
}

interface AmbientPayload {
	key: string
	subject: ViewportSubject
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
	}
}

function inspectViewport(map: MapInstance): ViewportSubject {
	const zoom = map.getZoom()
	const center = map.getCenter()
	const region = regionForCoordinates(center.lng, center.lat)

	if (zoom < WORLD_NEWS_MAX_ZOOM) {
		return { key: "world-news", mode: "world-news", region: "world", target: null }
	}

	if (zoom < HYBRID_MAX_ZOOM) {
		const target = centerLabelTarget(map, COUNTRY_SCALE_LAYERS)
		const idPart = target?.wikidataID ?? target?.name?.toLowerCase() ?? region

		return { key: `hybrid:${region}:${idPart}`, mode: "hybrid", region, target }
	}

	const target = centerLabelTarget(map, LOCAL_SCALE_LAYERS)

	if (!target) {
		return { key: `region-news:${region}`, mode: "world-news", region, target: null }
	}

	const idPart = target.wikidataID ?? target.name?.toLowerCase() ?? region

	return { key: `place:${idPart}`, mode: "place", region, target }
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
	const [thumbFailed, setThumbFailed] = useState(false)

	const active = Boolean(map && idle && wide && reachable && !muted)
	const dwell = useCameraDwell(active ? map : null, AMBIENT_DWELL, active)

	useEffect(() => {
		if (!active || !dwell.armed || !map) return

		const subject = inspectViewport(map)
		const controller = new AbortController()
		let current = true

		void (async () => {
			const summaryPromise = subject.target
				? fetchEarthPlaceSummary(
						PRODUCTION_CONFIG.landmarkAPIURL,
						{ qid: subject.target.wikidataID ?? null, title: subject.target.name },
						controller.signal
					)
				: Promise.resolve(null)

			const highlightsPromise =
				subject.mode === "world-news" || subject.mode === "hybrid"
					? fetchEarthHighlights(
							PRODUCTION_CONFIG.landmarkAPIURL,
							{ region: subject.region, placeName: subject.target?.name ?? null },
							controller.signal
						)
					: Promise.resolve(null)

			const [summary, highlights] = await Promise.all([summaryPromise, highlightsPromise])

			if (!current || controller.signal.aborted) return

			setThumbFailed(false)
			setPayload({ key: subject.key, subject, summary, highlights })
		})()

		return () => {
			current = false
			controller.abort()
		}
	}, [active, dwell.armed, map])

	if (!payload) return null

	const { summary, highlights, subject } = payload
	const headlines = highlights?.items.slice(0, summary ? 2 : 3) ?? []

	if (!summary && !headlines.length) return null

	const visible = active && dwell.armed

	const eyebrow =
		subject.mode === "world-news"
			? `${highlights?.regionLabel ?? "World"} highlights`
			: subject.mode === "hybrid"
				? `${highlights?.regionLabel ?? summary?.title ?? "Region"}`
				: "In view"

	const stopMapPropagation = (event: React.SyntheticEvent) => {
		event.stopPropagation()
	}

	const onOpenPlace = (event: React.MouseEvent<HTMLAnchorElement>) => {
		if (!subject.target || !isPlainPrimaryClick(event)) return

		event.preventDefault()
		openTarget(subject.target)
	}

	return (
		<aside
			className={visible ? `${styles.container} ${styles.visible}` : styles.container}
			aria-label="Viewport highlights"
			aria-hidden={!visible}
		>
			<div
				className={styles.inner}
				onPointerDown={stopMapPropagation}
				onMouseDown={stopMapPropagation}
				onClick={stopMapPropagation}
			>
				<div className={styles.topRow}>
					<span className={styles.eyebrow}>{eyebrow}</span>
					<button
						type="button"
						className={styles.dismiss}
						aria-label="Hide viewport highlights"
						tabIndex={visible ? 0 : -1}
						onClick={() => setMuted(true)}
					>
						×
					</button>
				</div>

				{summary && subject.target ? (
					<div className={styles.placeBlock}>
						<div className={styles.placeText}>
							<a
								className={styles.placeLink}
								href={targetHref(subject.target)}
								tabIndex={visible ? 0 : -1}
								onClick={onOpenPlace}
							>
								{summary.title}
							</a>
							{summary.description ? <p className={styles.description}>{summary.description}</p> : null}
							{summary.extract ? <p className={styles.extract}>{summary.extract}</p> : null}
							<div className={styles.placeActions}>
								<a
									className={styles.exploreLink}
									href={targetHref(subject.target)}
									tabIndex={visible ? 0 : -1}
									onClick={onOpenPlace}
								>
									Explore place →
								</a>
								{summary.wikipediaURL ? (
									<a
										className={styles.externalLink}
										href={summary.wikipediaURL}
										target="_blank"
										rel="noopener noreferrer"
										tabIndex={visible ? 0 : -1}
									>
										Wikipedia ↗
									</a>
								) : null}
							</div>
						</div>

						{summary.thumbnailURL && !thumbFailed ? (
							<img
								className={styles.thumb}
								src={summary.thumbnailURL}
								alt={summary.title}
								loading="lazy"
								decoding="async"
								crossOrigin="anonymous"
								referrerPolicy="no-referrer"
								onError={() => setThumbFailed(true)}
							/>
						) : null}
					</div>
				) : null}

				{headlines.length ? (
					<ul className={styles.headlines}>
						{headlines.map((item) => {
							const age = relativeTimeLabel(item.publishedAt)

							return (
								<li key={item.url} className={styles.headlineItem}>
									<a
										className={styles.headlineLink}
										href={item.url}
										target="_blank"
										rel="noopener noreferrer"
										tabIndex={visible ? 0 : -1}
									>
										<span className={styles.headlineTitle}>{item.title}</span>
										<span className={styles.headlineMeta}>{age ? `${item.source} · ${age}` : item.source} ↗</span>
									</a>
								</li>
							)
						})}
					</ul>
				) : null}
			</div>
		</aside>
	)
}
