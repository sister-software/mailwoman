// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import "#shared/maplibre/worker/index"
import { useColorMode } from "@docusaurus/theme-common"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { CoverageSequentialRamp } from "@mailwoman/cartographer/coverage"
import {
	createJurisdictionSource,
	JURISDICTION_SOURCE_LAYER,
	JurisdictionTileSetID,
} from "@mailwoman/cartographer/jurisdictions"
import {
	MapControlButton,
	MapControlGroup,
	MapControlStack,
	OverlayLayers,
	type OverlaySpec,
} from "@mailwoman/react/map"
import type { MapLayerMouseEvent } from "maplibre-gl"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Map as MapGL, type MapRef } from "react-map-gl/maplibre"

import type { CountryGuideSummary } from "#country-guides-plugin"

import { createDocsBasemapStyle, firstSymbolLayerID } from "../../shared/maplibre/basemap.ts"
import { CompactAttributionControl } from "../../shared/maplibre/CompactAttributionControl.tsx"

import "../../shared/maplibre/minimal.module.css"
import styles from "./styles.module.css"

const JURISDICTIONS_URL = "https://tiles.mailwoman.post/jurisdictions-v3.json"
const GUIDE_FILL_LAYER_ID = "mw-addresses-guide-fill"
const GUIDE_BORDER_LAYER_ID = "mw-addresses-guide-border"
const GUIDE_HIGHLIGHT_LAYER_ID = "mw-addresses-guide-highlight"

const INITIAL_VIEW = {
	longitude: 16,
	latitude: 24,
	zoom: 1.65,
}

export interface CountryGuidesMapProps {
	countries: readonly CountryGuideSummary[]
	highlightedCode: string | null
	reducedMotion: boolean
	onHoverCountry: (code: string | null) => void
	onOpenCountry: (slug: string) => void
}

export default function CountryGuidesMap({
	countries,
	highlightedCode,
	reducedMotion,
	onHoverCountry,
	onOpenCountry,
}: CountryGuidesMapProps): ReactNode {
	const mapRef = useRef<MapRef>(null)
	const hoverFrameRef = useRef<number | null>(null)
	const { colorMode } = useColorMode()

	const {
		i18n: { currentLocale },
	} = useDocusaurusContext()

	const [unavailable, setUnavailable] = useState(false)
	const [hoveredGuide, setHoveredGuide] = useState<CountryGuideSummary | null>(null)

	const byCode = useMemo(() => new Map(countries.map((country) => [country.code, country])), [countries])

	const mapStyle = useMemo(
		() => createDocsBasemapStyle({ lang: currentLocale, colorMode, variant: "choropleth" }),
		[colorMode, currentLocale]
	)

	const beforeID = useMemo(() => firstSymbolLayerID(mapStyle), [mapStyle])

	const overlays = useMemo<OverlaySpec[]>(() => {
		const ramp = CoverageSequentialRamp[colorMode]
		const detailedCodes = countries.filter((country) => country.hasEditorial).map((country) => country.code)
		const basicCodes = countries.filter((country) => !country.hasEditorial).map((country) => country.code)
		const allCodes = countries.map((country) => country.code)
		const activeCode = highlightedCode ?? hoveredGuide?.code ?? ""

		return [
			{
				id: JurisdictionTileSetID,
				source: createJurisdictionSource(JURISDICTIONS_URL),
				visible: true,
				layers: [
					{
						id: GUIDE_FILL_LAYER_ID,
						type: "fill",
						source: JurisdictionTileSetID,
						"source-layer": JURISDICTION_SOURCE_LAYER,
						paint: {
							"fill-color": [
								"case",
								["in", ["get", "iso2"], ["literal", detailedCodes]],
								ramp.rooftop,
								["in", ["get", "iso2"], ["literal", basicCodes]],
								ramp.street,
								ramp.neutral,
							],
							"fill-opacity": ["case", ["in", ["get", "iso2"], ["literal", allCodes]], 0.78, 0.28],
						},
					},
					{
						id: GUIDE_BORDER_LAYER_ID,
						type: "line",
						source: JurisdictionTileSetID,
						"source-layer": JURISDICTION_SOURCE_LAYER,
						paint: {
							"line-color": colorMode === "dark" ? "rgba(235, 240, 252, 0.22)" : "rgba(24, 30, 44, 0.22)",
							"line-width": 0.75,
						},
					},
					...(activeCode
						? [
								{
									id: GUIDE_HIGHLIGHT_LAYER_ID,
									type: "line" as const,
									source: JurisdictionTileSetID,
									"source-layer": JURISDICTION_SOURCE_LAYER,
									filter: ["==", ["get", "iso2"], activeCode] as ["==", ["get", string], string],
									paint: {
										"line-color": colorMode === "dark" ? "#ffffff" : "#161922",
										"line-width": 2.4,
									},
								},
							]
						: []),
				],
			},
		]
	}, [colorMode, countries, highlightedCode, hoveredGuide?.code])

	useEffect(() => {
		return () => {
			if (hoverFrameRef.current != null) {
				globalThis.cancelAnimationFrame(hoverFrameRef.current)
			}
		}
	}, [])

	const queryGuide = useCallback(
		(point: MapLayerMouseEvent["point"]): CountryGuideSummary | null => {
			const map = mapRef.current

			if (!map || !map.getMap().getLayer(GUIDE_FILL_LAYER_ID)) {
				return null
			}

			const features = map.queryRenderedFeatures(point, { layers: [GUIDE_FILL_LAYER_ID] })
			const iso2 = features[0]?.properties?.iso2

			if (typeof iso2 !== "string") {
				return null
			}

			return byCode.get(iso2.toUpperCase()) ?? null
		},
		[byCode]
	)

	const handleMouseMove = useCallback(
		(event: MapLayerMouseEvent) => {
			if (hoverFrameRef.current != null) {
				globalThis.cancelAnimationFrame(hoverFrameRef.current)
			}

			const point = event.point

			hoverFrameRef.current = globalThis.requestAnimationFrame(() => {
				hoverFrameRef.current = null
				const guide = queryGuide(point)
				setHoveredGuide(guide)
				onHoverCountry(guide?.code ?? null)
			})
		},
		[onHoverCountry, queryGuide]
	)

	const handleClick = useCallback(
		(event: MapLayerMouseEvent) => {
			const guide = queryGuide(event.point)

			if (guide) {
				onOpenCountry(guide.slug)
			}
		},
		[onOpenCountry, queryGuide]
	)

	const handleZoom = useCallback(
		(delta: number) => {
			const map = mapRef.current

			if (!map) {
				return
			}

			const nextZoom = Math.min(8, Math.max(1, map.getZoom() + delta))

			if (reducedMotion) {
				map.jumpTo({ zoom: nextZoom })
			} else {
				map.easeTo({ zoom: nextZoom, duration: 240 })
			}
		},
		[reducedMotion]
	)

	const handleReset = useCallback(() => {
		const map = mapRef.current

		if (!map) {
			return
		}

		const camera = {
			center: [INITIAL_VIEW.longitude, INITIAL_VIEW.latitude] as [number, number],
			zoom: INITIAL_VIEW.zoom,
		}

		if (reducedMotion) {
			map.jumpTo(camera)
		} else {
			map.flyTo({ ...camera, duration: 700 })
		}
	}, [reducedMotion])

	const ramp = CoverageSequentialRamp[colorMode]
	const activeGuide = hoveredGuide ?? (highlightedCode ? (byCode.get(highlightedCode) ?? null) : null)

	if (unavailable) {
		return <div className={styles.mapFallback}>Select any country in the panel to open its address format guide.</div>
	}

	return (
		<div className={styles.mapCanvasWrap}>
			<MapGL
				ref={mapRef}
				mapStyle={mapStyle}
				initialViewState={INITIAL_VIEW}
				minZoom={1}
				maxZoom={8}
				dragRotate={false}
				pitchWithRotate={false}
				keyboard
				attributionControl={false}
				onMouseMove={handleMouseMove}
				onMouseLeave={() => {
					setHoveredGuide(null)
					onHoverCountry(null)
				}}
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
			</MapGL>

			<MapControlStack side="right" label="Address guide map controls" className={styles.mapControls}>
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

			<div className={`${styles.mapLegend} mw-glass-surface`} aria-label="Address guide map legend">
				<span className={styles.mapLegendItem}>
					<span className={styles.mapSwatch} style={{ backgroundColor: ramp.rooftop }} aria-hidden="true" />
					Detailed guide
				</span>
				<span className={styles.mapLegendItem}>
					<span className={styles.mapSwatch} style={{ backgroundColor: ramp.street }} aria-hidden="true" />
					Format reference
				</span>
			</div>

			{activeGuide ? (
				<div className={`${styles.mapHoverPill} mw-glass-surface`} aria-live="polite">
					<span className={styles.isoCode}>{activeGuide.code}</span>
					<strong>{activeGuide.name}</strong>
					<span className={styles.mapHoverHint}>Click to open guide →</span>
				</div>
			) : null}
		</div>
	)
}
