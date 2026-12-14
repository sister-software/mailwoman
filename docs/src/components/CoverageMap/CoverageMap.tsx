// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import "#shared/maplibre/worker/index"
import { useColorMode } from "@docusaurus/theme-common"
import type { SupportDepth } from "@mailwoman/codex/support"
import { MapControlButton, MapControlGroup, MapControlStack, OverlayLayers } from "@mailwoman/react/map"
import clsx from "clsx"
import type { MapLayerMouseEvent } from "maplibre-gl"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Map, type MapRef } from "react-map-gl/maplibre"

import { createDocsBasemapStyle, firstSymbolLayerID } from "../../shared/maplibre/basemap.ts"

import "../../shared/maplibre/minimal.module.css"
import {
	buildCoverageOverlays,
	getCountryViewport,
	getCoverageLegend,
	getInteractiveLayerIDs,
	inspectCountryCode,
	inspectRenderedFeature,
	WORLD_VIEW,
	type FeatureInspection,
} from "./layers.ts"
import type { CoverageMode } from "./modes.ts"

import styles from "./styles.module.css"

const DEPTH_LABELS: Record<SupportDepth, string> = {
	"address-point": "Rooftop",
	street: "Street",
	postcode: "Postcode",
	locality: "City or town",
	region: "Region",
	country: "Country",
}

const CEILING_LABELS: Record<string, string> = {
	rooftop: "Rooftop points",
	street: "Street network",
	postcode: "Postcode centroid",
	admin: "Admin gazetteer",
}

const FAMILIARITY_LABELS: Record<string, string> = {
	familiar: "Familiar",
	thin: "Thin exposure",
	unfamiliar: "Unfamiliar",
}

export interface CoverageMapProps {
	mode: CoverageMode
	selectedCountry: string | null
	reducedMotion: boolean
	onSelectCountry: (iso2: string | null) => void
}

export default function CoverageMap({
	mode,
	selectedCountry,
	reducedMotion,
	onSelectCountry,
}: CoverageMapProps): ReactNode {
	const mapRef = useRef<MapRef>(null)
	const hoverFrameRef = useRef<number | null>(null)
	const { colorMode } = useColorMode()
	const [zoom, setZoom] = useState(WORLD_VIEW.zoom)
	const [ready, setReady] = useState(false)
	const [unavailable, setUnavailable] = useState(false)
	const [hovered, setHovered] = useState<FeatureInspection | null>(null)
	const [lockedInspection, setLockedInspection] = useState<FeatureInspection | null>(null)

	const mapStyle = useMemo(() => createDocsBasemapStyle({ lang: "en", colorMode }), [colorMode])
	const beforeID = useMemo(() => firstSymbolLayerID(mapStyle), [mapStyle])

	const overlays = useMemo(
		() => buildCoverageOverlays({ mode, colorMode, zoom, selectedCountry }),
		[mode, colorMode, zoom, selectedCountry]
	)

	const interactiveLayerIDs = useMemo(() => getInteractiveLayerIDs(mode, zoom), [mode, zoom])
	const legend = useMemo(() => getCoverageLegend(mode, colorMode), [mode, colorMode])

	useEffect(() => {
		return () => {
			if (hoverFrameRef.current != null) {
				globalThis.cancelAnimationFrame(hoverFrameRef.current)
			}
		}
	}, [])

	// Fly or jump to a country selected from the coverage table below.
	useEffect(() => {
		if (!selectedCountry) {
			return
		}

		const map = mapRef.current

		if (!map) {
			return
		}

		const target = getCountryViewport(selectedCountry)
		const camera = { center: [target.longitude, target.latitude] as [number, number], zoom: target.zoom }

		if (reducedMotion) {
			map.jumpTo(camera)
		} else {
			map.flyTo({ ...camera, duration: 900 })
		}
	}, [selectedCountry, reducedMotion])

	const queryInspection = useCallback(
		(point: MapLayerMouseEvent["point"]): FeatureInspection | null => {
			const map = mapRef.current

			if (!map) {
				return null
			}

			const existingLayers = interactiveLayerIDs.filter((id) => map.getMap().getLayer(id) != null)

			if (!existingLayers.length) {
				return null
			}

			const features = map.queryRenderedFeatures(point, { layers: existingLayers })
			const top = features[0]

			if (!top?.properties) {
				return null
			}

			return inspectRenderedFeature(top.properties)
		},
		[interactiveLayerIDs]
	)

	const handleMouseMove = useCallback(
		(event: MapLayerMouseEvent) => {
			if (hoverFrameRef.current != null) {
				globalThis.cancelAnimationFrame(hoverFrameRef.current)
			}

			const point = event.point

			hoverFrameRef.current = globalThis.requestAnimationFrame(() => {
				hoverFrameRef.current = null
				const next = queryInspection(point)
				setHovered(next)
			})
		},
		[queryInspection]
	)

	const handleClick = useCallback(
		(event: MapLayerMouseEvent) => {
			const next = queryInspection(event.point)

			if (!next) {
				setLockedInspection(null)
				onSelectCountry(null)

				return
			}

			setLockedInspection(next)
			onSelectCountry(next.iso2)
		},
		[onSelectCountry, queryInspection]
	)

	const handleZoom = useCallback(
		(delta: number) => {
			const map = mapRef.current

			if (!map) {
				return
			}

			const nextZoom = Math.min(11, Math.max(1, map.getZoom() + delta))

			if (reducedMotion) {
				map.jumpTo({ zoom: nextZoom })
			} else {
				map.easeTo({ zoom: nextZoom, duration: 240 })
			}
		},
		[reducedMotion]
	)

	const handleReset = useCallback(() => {
		setLockedInspection(null)
		onSelectCountry(null)
		const map = mapRef.current

		if (!map) {
			return
		}

		const camera = { center: [WORLD_VIEW.longitude, WORLD_VIEW.latitude] as [number, number], zoom: WORLD_VIEW.zoom }

		if (reducedMotion) {
			map.jumpTo(camera)
		} else {
			map.flyTo({ ...camera, duration: 700 })
		}
	}, [onSelectCountry, reducedMotion])

	const selectedInspection = useMemo(() => {
		if (!selectedCountry) {
			return null
		}

		return lockedInspection?.iso2 === selectedCountry ? lockedInspection : inspectCountryCode(selectedCountry)
	}, [lockedInspection, selectedCountry])

	const activeInspection = hovered ?? selectedInspection

	if (unavailable) {
		return (
			<div className={styles.fallbackNotice} role="status">
				<p>
					The interactive coverage map is unavailable in this browser environment. Browse the complete support-target
					table below or open{" "}
					<a href="https://earth.mailwoman.post/" target="_blank" rel="noopener noreferrer">
						Earth
					</a>
					.
				</p>
			</div>
		)
	}

	return (
		<div className={clsx(styles.canvasShell, ready && styles.canvasReady)}>
			<div className={styles.mapViewport}>
				<Map
					ref={mapRef}
					mapStyle={mapStyle}
					initialViewState={WORLD_VIEW}
					minZoom={1}
					maxZoom={11}
					scrollZoom={false}
					dragRotate={false}
					pitchWithRotate={false}
					keyboard
					attributionControl={{ compact: true }}
					onLoad={() => setReady(true)}
					onMoveEnd={(event) => setZoom(event.viewState.zoom)}
					onMouseMove={handleMouseMove}
					onMouseLeave={() => setHovered(null)}
					onClick={handleClick}
					onError={(event) => {
						const message = event.error?.message ?? ""

						if (/webgl|context/i.test(message)) {
							setUnavailable(true)
						}
					}}
					style={{ position: "absolute", inset: 0 }}
				>
					<OverlayLayers overlays={overlays} beforeID={beforeID} />
				</Map>

				<MapControlStack side="right" label="Coverage map controls" className={styles.controls}>
					<MapControlGroup>
						<MapControlButton label="Zoom in" onPress={() => handleZoom(1)}>
							+
						</MapControlButton>
						<MapControlButton label="Zoom out" onPress={() => handleZoom(-1)}>
							−
						</MapControlButton>
					</MapControlGroup>
					<MapControlGroup>
						<MapControlButton label="Reset world view" onPress={handleReset}>
							↺
						</MapControlButton>
					</MapControlGroup>
				</MapControlStack>

				<div className={clsx(styles.legendCard, "mw-glass-surface")} aria-label={legend.title}>
					<div className={styles.legendEntries}>
						{legend.entries.map((entry) => (
							<span key={entry.label} className={styles.legendItem}>
								<span className={styles.swatch} style={{ backgroundColor: entry.color }} aria-hidden="true" />
								<span>{entry.label}</span>
							</span>
						))}
					</div>
				</div>
			</div>

			<div className={styles.inspectorBar} aria-live="polite">
				{activeInspection ? (
					<div className={styles.inspectorContent}>
						<div className={styles.inspectorTitleRow}>
							<strong className={styles.inspectorName}>{activeInspection.name}</strong>
							{activeInspection.iso2 && <span className={styles.isoBadge}>{activeInspection.iso2}</span>}
							{activeInspection.ceilingTier && (
								<span className={styles.metricPill}>
									{CEILING_LABELS[activeInspection.ceilingTier] ?? activeInspection.ceilingTier}
								</span>
							)}
							{activeInspection.parserFamiliarity && (
								<span className={styles.metricPill}>
									Parser: {FAMILIARITY_LABELS[activeInspection.parserFamiliarity] ?? activeInspection.parserFamiliarity}
								</span>
							)}
						</div>
						<div className={styles.inspectorDetailRow}>
							{activeInspection.supportTargets.length ? (
								<span>
									Tested to{" "}
									{activeInspection.supportTargets
										.map((target) => `${DEPTH_LABELS[target.depth]} (${target.input})`)
										.join(", ")}
								</span>
							) : (
								<span>Outside registered support targets; still parses with the global model.</span>
							)}
							{activeInspection.draws != null && activeInspection.draws > 0 && (
								<span> · {activeInspection.draws.toLocaleString("en-US")} training draws</span>
							)}
							{activeInspection.dataBlockerNote && <span> · {activeInspection.dataBlockerNote}</span>}
						</div>
					</div>
				) : (
					<p className={styles.inspectorHint}>{legend.note}</p>
				)}
				{selectedCountry && (
					<button type="button" className={styles.clearSelection} onClick={handleReset}>
						Reset view
					</button>
				)}
			</div>
		</div>
	)
}
