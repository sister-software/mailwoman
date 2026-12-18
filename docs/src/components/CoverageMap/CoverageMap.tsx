// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import "#shared/maplibre/worker/index"
import Link from "@docusaurus/Link"
import { useColorMode } from "@docusaurus/theme-common"
import Translate from "@docusaurus/Translate"
import { MapControlButton, MapControlGroup, MapControlStack, OverlayLayers } from "@mailwoman/react/map"
import clsx from "clsx"
import type { MapLayerMouseEvent } from "maplibre-gl"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Map, type MapRef } from "react-map-gl/maplibre"

import { createDocsBasemapStyle, firstSymbolLayerID } from "../../shared/maplibre/basemap.ts"
import { CompactAttributionControl } from "../../shared/maplibre/CompactAttributionControl.tsx"

import "../../shared/maplibre/minimal.module.css"
import {
	buildCoverageOverlays,
	getCoverageLegend,
	getInteractiveLayerIDs,
	inspectRenderedFeature,
	WORLD_VIEW,
	type CameraTarget,
	type FeatureInspection,
} from "./layers.ts"
import type { CoverageMode } from "./modes.ts"

import styles from "./styles.module.css"

const PARSER_LABELS: Readonly<Record<string, string>> = {
	familiar: "High parsing accuracy",
	thin: "Supported parsing",
	unfamiliar: "General model parsing",
}

function summarizeInspection(inspection: FeatureInspection, mode: CoverageMode): string {
	const parts: string[] = []

	if (mode === "osm") {
		if (inspection.hasPermissiveRooftop) {
			parts.push("Exact building lookup via national address register")
		} else if (inspection.hasOSMRooftop) {
			parts.push("Exact building lookup via OpenStreetMap")
		} else if (inspection.lookupLevel === "Street level") {
			parts.push("Street-level lookup via OpenStreetMap")
		} else if (inspection.lookupLevel) {
			parts.push(`${inspection.lookupLevel} lookup`)
		}
	} else if (mode === "permissive") {
		if (inspection.rooftopPct != null && inspection.rooftopPct > 0) {
			parts.push(`${Math.round(inspection.rooftopPct)}% exact building coverage`)
		} else if (inspection.streetPct != null && inspection.streetPct > 0) {
			parts.push(`${Math.round(inspection.streetPct)}% street coverage`)
		} else if (inspection.postcodePct != null && inspection.postcodePct > 0) {
			parts.push(`${Math.round(inspection.postcodePct)}% postal area coverage`)
		} else if (inspection.lookupLevel) {
			parts.push(`${inspection.lookupLevel} in open-data-only mode`)
		}
	}

	if (inspection.parserFamiliarity) {
		parts.push(PARSER_LABELS[inspection.parserFamiliarity] ?? inspection.parserFamiliarity)
	} else {
		parts.push("Global address parser works with no map database")
	}

	return parts.join(" · ")
}

export interface CoverageMapProps {
	mode: CoverageMode
	viewportTarget: CameraTarget
	reducedMotion: boolean
	onResetPreset: () => void
}

export default function CoverageMap({
	mode,
	viewportTarget,
	reducedMotion,
	onResetPreset,
}: CoverageMapProps): ReactNode {
	const mapRef = useRef<MapRef>(null)
	const hoverFrameRef = useRef<number | null>(null)
	const hasMountedCameraRef = useRef(false)
	const { colorMode } = useColorMode()
	const [zoom, setZoom] = useState(WORLD_VIEW.zoom)
	const [ready, setReady] = useState(false)
	const [unavailable, setUnavailable] = useState(false)
	const [selectedCountry, setSelectedCountry] = useState<string | null>(null)
	const [hovered, setHovered] = useState<FeatureInspection | null>(null)
	const [lockedInspection, setLockedInspection] = useState<FeatureInspection | null>(null)

	const mapStyle = useMemo(() => createDocsBasemapStyle({ lang: "en", colorMode, variant: "choropleth" }), [colorMode])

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

	// Animate to region presets when the user clicks a preset chip.
	useEffect(() => {
		if (!hasMountedCameraRef.current) {
			hasMountedCameraRef.current = true

			return
		}

		const map = mapRef.current

		if (!map) {
			return
		}

		const camera = {
			center: [viewportTarget.longitude, viewportTarget.latitude] as [number, number],
			zoom: viewportTarget.zoom,
		}

		if (reducedMotion) {
			map.jumpTo(camera)
		} else {
			map.flyTo({ ...camera, duration: 850 })
		}
	}, [viewportTarget, reducedMotion])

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

			return inspectRenderedFeature(top.properties, mode)
		},
		[interactiveLayerIDs, mode]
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
				setSelectedCountry(null)

				return
			}

			setLockedInspection(next)
			setSelectedCountry(next.iso2)
		},
		[queryInspection]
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
		setSelectedCountry(null)
		onResetPreset()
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
	}, [onResetPreset, reducedMotion])

	const activeInspection = hovered ?? lockedInspection

	if (unavailable) {
		return (
			<div className={styles.fallbackNotice} role="status">
				<p>
					<Translate
						id="coverageMap.unavailable"
						values={{
							coverageLink: (
								<Link to="/reference/coverage">
									<Translate id="coverageMap.allJurisdictions">all 259 jurisdictions</Translate>
								</Link>
							),
							earthLink: (
								<a href="https://earth.mailwoman.post/" target="_blank" rel="noopener noreferrer">
									Earth
								</a>
							),
						}}
					>
						{
							"The interactive coverage map is unavailable in this browser environment. Browse {coverageLink} or open {earthLink}."
						}
					</Translate>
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
					attributionControl={false}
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
					<CompactAttributionControl />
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
							{activeInspection.iso2 && <span className={styles.isoBadge}>{activeInspection.iso2}</span>}
							<strong className={styles.inspectorName}>{activeInspection.name}</strong>
							{activeInspection.lookupLevel && (
								<span className={styles.metricPill}>{activeInspection.lookupLevel}</span>
							)}
						</div>
						<p className={styles.inspectorDetailRow}>{summarizeInspection(activeInspection, mode)}</p>
					</div>
				) : (
					<div className={styles.inspectorContent}>
						<div className={styles.inspectorTitleRow}>
							<strong className={styles.inspectorName}>{legend.title}</strong>
						</div>
						<p className={styles.inspectorHint}>{legend.note}</p>
					</div>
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
