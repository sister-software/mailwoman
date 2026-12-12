// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<CoverageDiagnosticInspector>` owns the unified legend, hover card, viewport status footer,
 *   and etched parser-familiarity canvas sprites for Earth's coverage and jurisdiction overlays.
 *
 *   All coverage and jurisdiction fill modes share one exclusive toggle group, so this component
 *   renders at most one legend and one hover card at a time without overlay collisions.
 */

import { CoverageLayerID, CoverageLegends } from "@mailwoman/cartographer/coverage"
import {
	addressSystemColor,
	JurisdictionLayerID,
	JurisdictionLegends,
	ParserPatternID,
} from "@mailwoman/cartographer/jurisdictions"
import type { MapGeoJSONFeature, MapLayerMouseEvent, Map as MapLibreMap } from "maplibre-gl"
import { type ReactNode, useEffect, useState } from "react"

import { createRAFThrottle } from "#panels/raf-throttle"

import {
	formatPostcodeGrain,
	jurisdictionSummaryByISO2,
	type JurisdictionSummaryRecord,
} from "./jurisdictions-summary.ts"

import styles from "./jurisdiction-inspector.module.css"

const DIAGNOSTIC_COVERAGE_LAYERS = [
	CoverageLayerID.diagnosticFineCells,
	CoverageLayerID.diagnosticCeilingCells,
	CoverageLayerID.diagnosticAdminFill,
] as const

const DIAGNOSTIC_ALL_LAYERS = [
	CoverageLayerID.diagnosticAdminFill,
	CoverageLayerID.diagnosticAdminBorders,
	CoverageLayerID.diagnosticCeilingCells,
	CoverageLayerID.diagnosticFineCells,
	JurisdictionLayerID.parserHit,
	JurisdictionLayerID.parserHatch,
] as const

const RETRIEVAL_COVERAGE_LAYERS = [
	CoverageLayerID.retrievalFineCells,
	CoverageLayerID.retrievalCeilingCells,
	CoverageLayerID.retrievalAdminFill,
] as const

const STANDALONE_JURISDICTION_LAYERS = [
	JurisdictionLayerID.parserFamiliarity,
	JurisdictionLayerID.supportTarget,
	JurisdictionLayerID.draws,
	JurisdictionLayerID.sources,
	JurisdictionLayerID.addressSystem,
	JurisdictionLayerID.shapes,
] as const

const ALL_EXCLUSIVE_LAYERS = [
	...DIAGNOSTIC_ALL_LAYERS,
	CoverageLayerID.retrievalAdminFill,
	CoverageLayerID.retrievalAdminBorders,
	CoverageLayerID.retrievalCeilingCells,
	CoverageLayerID.retrievalFineCells,
	...STANDALONE_JURISDICTION_LAYERS,
] as const

const SMOD_LABELS: Record<number, string> = {
	30: "Urban center (SMOD 30)",
	23: "Dense urban cluster (SMOD 23)",
	22: "Semi-dense urban cluster (SMOD 22)",
	21: "Suburban / peri-urban (SMOD 21)",
	13: "Rural cluster (SMOD 13)",
	12: "Low-density rural (SMOD 12)",
}

type InspectorMode = { kind: "diagnostic" } | { kind: "retrieval" } | { kind: "jurisdiction"; layerID: string }

interface HoverState {
	coverage: MapGeoJSONFeature["properties"] | null
	jurisdiction: MapGeoJSONFeature["properties"] | null
	x: number
	y: number
	flipX: boolean
	flipY: boolean
}

interface ViewportCountry {
	name: string
	iso2: string
	familiarity: string
}

const CARD_WIDTH = 350
const CARD_HEIGHT = 400
const PATTERN_SIZE_PX = 128

/**
 * Number of staggered dot rows and columns inside one 128x128 @2x stipple tile.
 */
const STIPPLE_GRID_ROWS = 4
const STIPPLE_GRID_COLS = 4

/**
 * Local-script gazetteer coverage share below which the hover card surfaces a script-coverage row.
 */
const HOVER_LOCAL_SCRIPT_WARN_SHARE = 0.85

/**
 * Minimum zoom at which the diagnostic legend displays the map-center viewport country status footer.
 */
const VIEWPORT_FOOTER_MIN_ZOOM = 9

function isLayerVisible(map: MapLibreMap, id: string): boolean {
	return map.getLayer(id) !== undefined && map.getLayoutProperty(id, "visibility") !== "none"
}

function detectMode(map: MapLibreMap): InspectorMode | null {
	if (DIAGNOSTIC_COVERAGE_LAYERS.some((id) => isLayerVisible(map, id))) {
		return { kind: "diagnostic" }
	}

	if (RETRIEVAL_COVERAGE_LAYERS.some((id) => isLayerVisible(map, id))) {
		return { kind: "retrieval" }
	}

	const jurisdictionLayer = STANDALONE_JURISDICTION_LAYERS.find((id) => isLayerVisible(map, id))

	return jurisdictionLayer ? { kind: "jurisdiction", layerID: jurisdictionLayer } : null
}

/**
 * Generates an etched 128x128 @2x (64x64 logical px) staggered dot stipple
 * pattern for thin parser familiarity.
 */
function buildThinStippleImage(): ImageData | null {
	if (typeof document === "undefined") return null

	const canvas = document.createElement("canvas")

	canvas.width = PATTERN_SIZE_PX
	canvas.height = PATTERN_SIZE_PX

	const ctx = canvas.getContext("2d")

	if (!ctx) return null

	// At 2x scale: 16 logical px spacing = 32 physical px, radius 1.6 logical px = 3.2 physical px.
	const step = 32
	const radius = 3.2

	for (let row = 0; row < STIPPLE_GRID_ROWS; row++) {
		const y = row * step + step / 2
		const xOffset = row % 2 === 1 ? step / 2 : 0

		for (let col = -1; col <= STIPPLE_GRID_COLS; col++) {
			const x = col * step + xOffset

			ctx.beginPath()
			ctx.arc(x, y, radius + 1.2, 0, Math.PI * 2)
			ctx.fillStyle = "rgba(255, 255, 255, 0.24)"
			ctx.fill()

			ctx.beginPath()
			ctx.arc(x, y, radius, 0, Math.PI * 2)
			ctx.fillStyle = "rgba(28, 18, 44, 0.34)"
			ctx.fill()
		}
	}

	return ctx.getImageData(0, 0, PATTERN_SIZE_PX, PATTERN_SIZE_PX)
}

/**
 * Generates an etched 128x128 @2x (64x64 logical px) 45-degree diagonal hatch
 * pattern for unfamiliar parser regions.
 */
function buildUnfamiliarHatchImage(): ImageData | null {
	if (typeof document === "undefined") return null

	const canvas = document.createElement("canvas")

	canvas.width = PATTERN_SIZE_PX
	canvas.height = PATTERN_SIZE_PX

	const ctx = canvas.getContext("2d")

	if (!ctx) return null

	// At 2x scale: 16 logical px repeat = 32 physical px (4 diagonal periods across 128 px).
	const step = 32

	ctx.lineCap = "square"

	for (let offset = -PATTERN_SIZE_PX; offset <= PATTERN_SIZE_PX * 2; offset += step) {
		ctx.beginPath()
		ctx.moveTo(offset + 3, 0)
		ctx.lineTo(offset + 3 - PATTERN_SIZE_PX, PATTERN_SIZE_PX)
		ctx.strokeStyle = "rgba(255, 255, 255, 0.26)"
		ctx.lineWidth = 2
		ctx.stroke()

		ctx.beginPath()
		ctx.moveTo(offset, 0)
		ctx.lineTo(offset - PATTERN_SIZE_PX, PATTERN_SIZE_PX)
		ctx.strokeStyle = "rgba(24, 14, 38, 0.46)"
		ctx.lineWidth = 4
		ctx.stroke()
	}

	return ctx.getImageData(0, 0, PATTERN_SIZE_PX, PATTERN_SIZE_PX)
}

function registerParserPatterns(map: MapLibreMap): void {
	if (!map.hasImage(ParserPatternID.thin)) {
		const stipple = buildThinStippleImage()

		if (stipple) {
			map.addImage(ParserPatternID.thin, stipple, { pixelRatio: 2 })
		}
	}

	if (!map.hasImage(ParserPatternID.unfamiliar)) {
		const hatch = buildUnfamiliarHatchImage()

		if (hatch) {
			map.addImage(ParserPatternID.unfamiliar, hatch, { pixelRatio: 2 })
		}
	}
}

const count = (value: unknown): string => (typeof value === "number" ? value.toLocaleString() : "—")

const percent = (value: unknown): string =>
	typeof value === "number" ? `${(value * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })}%` : "—"

const pctInt = (value: unknown): string => (typeof value === "number" ? `${value}%` : "—")

function formatFamiliarity(value: unknown): string {
	switch (value) {
		case "familiar":
			return "familiar"
		case "thin":
			return "thin street grammar"
		case "unfamiliar":
			return "unfamiliar (admin-only)"
		default:
			return "—"
	}
}

function JurisdictionMetrics({
	iso2,
	props,
	summary,
}: {
	iso2: string
	props: MapGeoJSONFeature["properties"] | null
	summary: JurisdictionSummaryRecord | null
}): ReactNode {
	const familiarity = props?.["parser_familiarity"] ?? summary?.parser_familiarity
	const draws = props?.["draws"] ?? summary?.draws
	const streetDraws = props?.["street_draws"] ?? summary?.street_draws
	const shapeForms = props?.["shape_forms"] ?? summary?.shape_forms

	const target =
		typeof props?.["support_target"] === "string" && props["support_target"] ? props["support_target"] : null

	const postcodeGrain = props?.["postcode_grain"] ?? summary?.postcode_grain
	const poiCount = props?.["poi_count"] ?? summary?.poi_count
	const landmarkCount = props?.["landmark_count"] ?? summary?.landmark_count

	const blockerNote =
		typeof props?.["data_blocker_note"] === "string" && props["data_blocker_note"]
			? props["data_blocker_note"]
			: summary?.data_blocker_note

	const localScriptShare =
		typeof props?.["local_script_share"] === "number" ? props["local_script_share"] : summary?.local_script_share

	const hasLocaleFST = props?.["has_locale_fst"] ?? summary?.has_locale_fst

	return (
		<>
			<h4>Parser & data profile ({iso2})</h4>
			<dl>
				<dt>Parser familiarity</dt>
				<dd>{formatFamiliarity(familiarity)}</dd>
				<dt>Street-grammar rows</dt>
				<dd>
					{count(streetDraws)} of {count(draws)} ({count(shapeForms)} shapes)
				</dd>
				<dt>Postcode grain</dt>
				<dd>{formatPostcodeGrain(postcodeGrain)}</dd>
				<dt>Venues & landmarks</dt>
				<dd>
					{count(poiCount)} POIs · {count(landmarkCount)} landmarks
				</dd>
				{target ? (
					<>
						<dt>Tested to</dt>
						<dd>{target}</dd>
					</>
				) : null}
				{typeof props?.["board_rows"] === "number" && props["board_rows"] > 0 ? (
					<>
						<dt>Board checking</dt>
						<dd>
							{count(props["board_checking_rows"])} of {count(props["board_rows"])}
						</dd>
					</>
				) : null}
				{typeof localScriptShare === "number" && localScriptShare < HOVER_LOCAL_SCRIPT_WARN_SHARE ? (
					<>
						<dt>Local-script places</dt>
						<dd>
							{percent(localScriptShare)} · locale FST {hasLocaleFST ? "yes" : "no"}
						</dd>
					</>
				) : null}
				{blockerNote ? (
					<>
						<dt>Data note</dt>
						<dd>{blockerNote}</dd>
					</>
				) : null}
			</dl>
		</>
	)
}

function UnifiedHoverCard({ hover, mode }: { hover: HoverState; mode: InspectorMode }): ReactNode {
	const cardStyle = {
		left: hover.x,
		top: hover.y,
		transform: `translate(${hover.flipX ? "calc(-100% - 12px)" : "12px"}, ${hover.flipY ? "calc(-100% - 12px)" : "12px"})`,
	}

	if (mode.kind === "jurisdiction" && hover.jurisdiction) {
		const p = hover.jurisdiction
		const system = typeof p["address_system"] === "number" ? p["address_system"] : null
		const target = typeof p["support_target"] === "string" && p["support_target"] ? p["support_target"] : null
		const layers = [...(p["rooftop_layer"] ? ["rooftop"] : []), ...(p["street_layer"] ? ["streets"] : [])]

		return (
			<div className={styles.card} style={cardStyle}>
				<h3>
					{String(p["name"] ?? "Unknown")} ({String(p["iso2"] ?? "?")})
				</h3>
				<dl>
					<dt>Parser familiarity</dt>
					<dd>{formatFamiliarity(p["parser_familiarity"])}</dd>
					<dt>Tested to</dt>
					<dd>{target ?? "not targeted"}</dd>
					<dt>Published layers</dt>
					<dd>{layers.length ? layers.join(", ") : "admin / postcode"}</dd>
					<dt>Street-grammar rows</dt>
					<dd>
						{count(p["street_draws"])} of {count(p["draws"])} ({percent(p["draw_share"])} of run)
					</dd>
					<dt>Address-shape forms</dt>
					<dd>{count(p["shape_forms"])}</dd>
					<dt>Postcode grain</dt>
					<dd>{formatPostcodeGrain(p["postcode_grain"])}</dd>
					<dt>Venues & landmarks</dt>
					<dd>
						{count(p["poi_count"])} POIs · {count(p["landmark_count"])} landmarks
					</dd>
					<dt>Sources</dt>
					<dd>
						{count(p["eligible_sources"])} eligible of {count(p["sources"])} (backbone {String(p["backbone"])})
					</dd>
					<dt>Board rows</dt>
					<dd>
						{count(p["board_checking_rows"])} checking of {count(p["board_rows"])}
					</dd>
					<dt>Address system</dt>
					<dd>
						{!system ? (
							"no layout recorded"
						) : (
							<>
								<span
									className={styles.swatch}
									style={{ display: "inline-block", background: addressSystemColor(system) }}
								/>{" "}
								#{system} · <span className={styles.systemKey}>{String(p["address_system_key"])}</span>
							</>
						)}
					</dd>
					{typeof p["data_blocker_note"] === "string" && p["data_blocker_note"] ? (
						<>
							<dt>Data note</dt>
							<dd>{p["data_blocker_note"]}</dd>
						</>
					) : null}
				</dl>
			</div>
		)
	}

	const cov = hover.coverage
	const jur = hover.jurisdiction

	const iso2 =
		(typeof jur?.["iso2"] === "string" && jur["iso2"]) || (typeof cov?.["iso2"] === "string" && cov["iso2"]) || ""

	const matchedSummary = jurisdictionSummaryByISO2(iso2)

	const kind = typeof cov?.["kind"] === "string" ? cov["kind"] : "cell"
	const isAdmin = kind === "country" || kind === "region"
	const smodCode = typeof cov?.["smod"] === "number" ? cov["smod"] : 0
	const smodLabel = SMOD_LABELS[smodCode] ?? null

	let title = "Coverage cell"

	if (cov && isAdmin) {
		title = `${String(cov["name"] ?? "Unknown")}${iso2 ? ` (${iso2})` : ""}`
	} else if (cov) {
		const countryLabel = (typeof jur?.["name"] === "string" && jur["name"]) || matchedSummary?.summary.name || iso2

		title = `H3 res-${String(cov["res"] ?? "?")} cell${countryLabel ? ` · ${countryLabel}` : ""}`
	} else if (jur) {
		title = `${String(jur["name"] ?? "Unknown")}${iso2 ? ` (${iso2})` : ""}`
	}

	return (
		<div className={styles.card} style={cardStyle}>
			<h3>{title}</h3>
			{cov ? (
				<dl>
					<dt>Retrieval ceiling</dt>
					<dd>{typeof cov["tier"] === "string" ? cov["tier"] : "—"}</dd>
					{isAdmin ? (
						<>
							<dt>Populated share</dt>
							<dd>
								{pctInt(cov["rooftop_pct"])} rooftop · {pctInt(cov["street_pct"])} street ·{" "}
								{pctInt(cov["postcode_pct"])} postcode
							</dd>
						</>
					) : smodLabel ? (
						<>
							<dt>Settlement class</dt>
							<dd>{smodLabel}</dd>
						</>
					) : null}
					<dt>Rooftop points</dt>
					<dd>{count(cov["pt"])}</dd>
					<dt>Street records</dt>
					<dd>{count(cov["seg"])}</dd>
					<dt>{isAdmin ? "Postcode cells" : "Postcode signal"}</dt>
					<dd>{isAdmin ? count(cov["pc"]) : cov["pc"] ? "yes" : "no"}</dd>
				</dl>
			) : null}
			{iso2 && (jur || matchedSummary) ? (
				<JurisdictionMetrics iso2={iso2} props={jur} summary={matchedSummary?.summary ?? null} />
			) : null}
		</div>
	)
}

function UnifiedLegend({
	mode,
	viewportCountry,
}: {
	mode: InspectorMode
	viewportCountry: ViewportCountry | null
}): ReactNode {
	if (mode.kind === "jurisdiction") {
		const legend = JurisdictionLegends[mode.layerID]

		if (!legend) return null

		return (
			<div className={styles.legend}>
				<h3>{legend.title}</h3>
				<ul>
					{legend.entries.map((entry) => (
						<li key={entry.label}>
							<span className={styles.swatch} style={{ background: entry.color }} />
							{entry.label}
						</li>
					))}
				</ul>
				{legend.note ? <p className={styles.note}>{legend.note}</p> : null}
			</div>
		)
	}

	const legend = mode.kind === "diagnostic" ? CoverageLegends["diagnostic"] : CoverageLegends["retrieval"]

	if (!legend) return null

	return (
		<div className={styles.legend}>
			<h3>{legend.title}</h3>
			<ul>
				{legend.entries.map((entry) => (
					<li key={entry.label}>
						<span className={styles.swatch} style={{ background: entry.color }} />
						{entry.label}
					</li>
				))}
			</ul>
			{mode.kind === "diagnostic" ? (
				<div className={styles.legendSection}>
					<h4>Parser familiarity (pattern)</h4>
					<ul>
						<li>
							<span className={styles.swatch} style={{ background: "#efede8" }} />
							Familiar (no pattern)
						</li>
						<li>
							<span className={`${styles.swatch} ${styles.swatchStipple}`} />
							Thin street grammar (stipple)
						</li>
						<li>
							<span className={`${styles.swatch} ${styles.swatchHatch}`} />
							Unfamiliar / admin-only (hatch)
						</li>
					</ul>
				</div>
			) : null}
			{mode.kind === "diagnostic" && viewportCountry ? (
				<p className={styles.viewportFooter}>
					Viewport: {viewportCountry.name} ({viewportCountry.iso2}) · Parser: {viewportCountry.familiarity}
				</p>
			) : null}
			{legend.note ? <p className={styles.note}>{legend.note}</p> : null}
		</div>
	)
}

export interface CoverageDiagnosticInspectorProps {
	map: MapLibreMap | null
	/**
	 * Monotonic trigger incremented when the user clicks "Show coverage map" on a fallback result.
	 */
	diagnosticRequest?: number
}

/**
 * Registers etched parser-familiarity sprites, coordinates programmatic diagnostic activation,
 * and renders the unified non-colliding legend, viewport status footer, and two-section hover card.
 */
export function CoverageDiagnosticInspector({
	map,
	diagnosticRequest = 0,
}: CoverageDiagnosticInspectorProps): ReactNode {
	const [mode, setMode] = useState<InspectorMode | null>(null)
	const [hover, setHover] = useState<HoverState | undefined>()
	const [viewportCountry, setViewportCountry] = useState<ViewportCountry | null>(null)

	// Switch on Coverage · diagnostic when requested from a ResolvedPlace fallback strip.
	useEffect(() => {
		if (!map || diagnosticRequest <= 0) return

		const applyDiagnostic = (): boolean => {
			for (const layerID of ALL_EXCLUSIVE_LAYERS) {
				if (map.getLayer(layerID) !== undefined) {
					const show = (DIAGNOSTIC_ALL_LAYERS as readonly string[]).includes(layerID)

					map.setLayoutProperty(layerID, "visibility", show ? "visible" : "none")
				}
			}

			return DIAGNOSTIC_ALL_LAYERS.every((layerID) => map.getLayer(layerID) !== undefined)
		}

		registerParserPatterns(map)

		if (applyDiagnostic()) return

		const onStyleData = () => {
			registerParserPatterns(map)

			if (applyDiagnostic()) {
				map.off("styledata", onStyleData)
			}
		}

		map.on("styledata", onStyleData)

		return () => {
			map.off("styledata", onStyleData)
		}
	}, [map, diagnosticRequest])

	useEffect(() => {
		if (!map) return

		let activeMode: InspectorMode | null = null

		const ensureSprites = () => {
			registerParserPatterns(map)
		}

		const updateViewportCountry = () => {
			if (
				activeMode?.kind !== "diagnostic" ||
				map.getZoom() < VIEWPORT_FOOTER_MIN_ZOOM ||
				!isLayerVisible(map, JurisdictionLayerID.parserHit)
			) {
				setViewportCountry(null)

				return
			}

			const container = map.getContainer()

			const centerFeature = map.queryRenderedFeatures([container.clientWidth / 2, container.clientHeight / 2], {
				layers: [JurisdictionLayerID.parserHit],
			})[0]

			if (!centerFeature) {
				setViewportCountry(null)

				return
			}

			const props = centerFeature.properties
			const name = typeof props["name"] === "string" ? props["name"] : null
			const iso2 = typeof props["iso2"] === "string" ? props["iso2"] : null

			if (!name || !iso2) {
				setViewportCountry(null)

				return
			}

			setViewportCountry({
				name,
				iso2,
				familiarity: formatFamiliarity(props["parser_familiarity"]),
			})
		}

		const handleMoveFrame = (event: MapLayerMouseEvent) => {
			if (!activeMode) return

			let coverageProps: MapGeoJSONFeature["properties"] | null = null
			let jurisdictionProps: MapGeoJSONFeature["properties"] | null = null

			if (activeMode.kind === "jurisdiction") {
				if (map.getLayer(activeMode.layerID) !== undefined) {
					jurisdictionProps =
						map.queryRenderedFeatures(event.point, { layers: [activeMode.layerID] })[0]?.properties ?? null
				}
			} else {
				const covLayers = (
					activeMode.kind === "diagnostic" ? DIAGNOSTIC_COVERAGE_LAYERS : RETRIEVAL_COVERAGE_LAYERS
				).filter((id) => isLayerVisible(map, id))

				if (covLayers.length) {
					coverageProps = map.queryRenderedFeatures(event.point, { layers: covLayers })[0]?.properties ?? null
				}

				if (activeMode.kind === "diagnostic" && isLayerVisible(map, JurisdictionLayerID.parserHit)) {
					jurisdictionProps =
						map.queryRenderedFeatures(event.point, { layers: [JurisdictionLayerID.parserHit] })[0]?.properties ?? null
				}
			}

			if (!coverageProps && !jurisdictionProps) {
				setHover(undefined)

				return
			}

			const container = map.getContainer()

			setHover({
				coverage: coverageProps,
				jurisdiction: jurisdictionProps,
				x: event.point.x,
				y: event.point.y,
				flipX: event.point.x + CARD_WIDTH > container.clientWidth,
				flipY: event.point.y + CARD_HEIGHT > container.clientHeight,
			})
		}

		const throttledMove = createRAFThrottle<MapLayerMouseEvent>(handleMoveFrame)

		const syncMode = () => {
			ensureSprites()
			const next = detectMode(map)

			activeMode = next
			setMode(next)

			if (!next) {
				throttledMove.cancel()
				setHover(undefined)
				setViewportCountry(null)
			} else {
				updateViewportCountry()
			}
		}

		const onMove = (event: MapLayerMouseEvent) => {
			if (!activeMode) return
			throttledMove.schedule(event)
		}

		const onLeave = () => {
			throttledMove.cancel()
			setHover(undefined)
		}

		const onImageMissing = (event: { id: string }) => {
			if (event.id === ParserPatternID.thin || event.id === ParserPatternID.unfamiliar) {
				ensureSprites()
			}
		}

		syncMode()
		map.on("styledata", syncMode)
		map.on("styleimagemissing", onImageMissing)
		map.on("moveend", updateViewportCountry)
		map.on("idle", updateViewportCountry)
		map.on("mousemove", onMove)
		map.on("mouseout", onLeave)

		return () => {
			throttledMove.cancel()
			map.off("styledata", syncMode)
			map.off("styleimagemissing", onImageMissing)
			map.off("moveend", updateViewportCountry)
			map.off("idle", updateViewportCountry)
			map.off("mousemove", onMove)
			map.off("mouseout", onLeave)
		}
	}, [map])

	if (!mode) return null

	return (
		<>
			<UnifiedLegend mode={mode} viewportCountry={viewportCountry} />
			{hover ? <UnifiedHoverCard hover={hover} mode={mode} /> : null}
		</>
	)
}
