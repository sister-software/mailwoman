// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<CoverageInspector>` draws the legend of whichever coverage fog overlay is switched on,
 *   and a hover card showing the hovered country, region, or H3 cell's precision tier and counts.
 */

import { CoverageLayerID, CoverageLegends } from "@mailwoman/cartographer/coverage"
import type { MapGeoJSONFeature, MapLayerMouseEvent, Map as MapLibreMap } from "maplibre-gl"
import { type ReactNode, useEffect, useState } from "react"

import { createRAFThrottle } from "#panels/raf-throttle"

import styles from "./jurisdiction-inspector.module.css"

const COVERAGE_FILL_IDS = [CoverageLayerID.honest, CoverageLayerID.optimistic] as const

function visibleCoverageFill(map: MapLibreMap): string | null {
	return (
		COVERAGE_FILL_IDS.find(
			(id) => map.getLayer(id) !== undefined && map.getLayoutProperty(id, "visibility") !== "none"
		) ?? null
	)
}

const count = (value: unknown): string => (typeof value === "number" ? value.toLocaleString() : "—")

const pctFromUnit = (value: unknown): string =>
	typeof value === "number" ? `${(value * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })}%` : "—"

const pctInt = (value: unknown): string => (typeof value === "number" ? `${value}%` : "—")

interface Hover {
	properties: MapGeoJSONFeature["properties"]
	x: number
	y: number
	flipX: boolean
	flipY: boolean
}

const CARD_WIDTH = 340
const CARD_HEIGHT = 300

function CoverageCard({ hover, layerID }: { hover: Hover; layerID: string }): ReactNode {
	const p = hover.properties
	const kind = typeof p["kind"] === "string" ? p["kind"] : "cell"
	const isAdmin = kind === "country" || kind === "region"
	const fogKey = layerID === CoverageLayerID.optimistic ? "fog_opt" : "fog"

	const title = isAdmin
		? `${String(p["name"] ?? "Unknown")}${p["iso2"] ? ` (${String(p["iso2"])})` : ""}`
		: `H3 res-${String(p["res"] ?? "?")} cell`

	return (
		<div
			className={styles.card}
			style={{
				left: hover.x,
				top: hover.y,
				transform: `translate(${hover.flipX ? "calc(-100% - 12px)" : "12px"}, ${hover.flipY ? "calc(-100% - 12px)" : "12px"})`,
			}}
		>
			<h3>{title}</h3>
			<dl>
				<dt>Precision tier</dt>
				<dd>{typeof p["tier"] === "string" ? p["tier"] : "—"}</dd>
				<dt>{layerID === CoverageLayerID.optimistic ? "Optimistic fog" : "Measured fog"}</dt>
				<dd>{pctFromUnit(p[fogKey])}</dd>
				{isAdmin ? (
					<>
						<dt>Populated tier share</dt>
						<dd>
							{pctInt(p["rooftop_pct"])} rooftop · {pctInt(p["street_pct"])} street · {pctInt(p["postcode_pct"])}{" "}
							postcode
						</dd>
					</>
				) : null}
				<dt>Rooftop points</dt>
				<dd>{count(p["pt"])}</dd>
				<dt>Street records</dt>
				<dd>{count(p["seg"])}</dd>
				<dt>{isAdmin ? "Postcode cells" : "Postcode signal"}</dt>
				<dd>{isAdmin ? count(p["pc"]) : p["pc"] ? "yes" : "no"}</dd>
			</dl>
		</div>
	)
}

function CoverageLegend({ layerID }: { layerID: string }): ReactNode {
	const legend = CoverageLegends[layerID]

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

/**
 * Tracks the visible coverage fog layer and hovered polygon or cell, and renders the legend and card.
 */
export function CoverageInspector({ map }: { map: MapLibreMap | null }): ReactNode {
	const [layerID, setLayerID] = useState<string | null>(null)
	const [hover, setHover] = useState<Hover | undefined>()

	useEffect(() => {
		if (!map) return

		let activeLayer: string | null = null

		const handleMoveFrame = (event: MapLayerMouseEvent) => {
			if (!activeLayer) return

			const feature = map.queryRenderedFeatures(event.point, { layers: [activeLayer] })[0]

			if (!feature) {
				setHover(undefined)

				return
			}

			const container = map.getContainer()

			setHover({
				properties: feature.properties,
				x: event.point.x,
				y: event.point.y,
				flipX: event.point.x + CARD_WIDTH > container.clientWidth,
				flipY: event.point.y + CARD_HEIGHT > container.clientHeight,
			})
		}

		const throttledMove = createRAFThrottle<MapLayerMouseEvent>(handleMoveFrame)

		const syncLayer = () => {
			const next = visibleCoverageFill(map)

			activeLayer = next
			setLayerID(next)

			if (!next) {
				throttledMove.cancel()
				setHover(undefined)
			}
		}

		const onMove = (event: MapLayerMouseEvent) => {
			if (!activeLayer) return
			throttledMove.schedule(event)
		}

		const onLeave = () => {
			throttledMove.cancel()
			setHover(undefined)
		}

		syncLayer()
		map.on("styledata", syncLayer)
		map.on("mousemove", onMove)
		map.on("mouseout", onLeave)

		return () => {
			throttledMove.cancel()
			map.off("styledata", syncLayer)
			map.off("mousemove", onMove)
			map.off("mouseout", onLeave)
		}
	}, [map])

	if (!layerID) return null

	return (
		<>
			<CoverageLegend layerID={layerID} />
			{hover ? <CoverageCard hover={hover} layerID={layerID} /> : null}
		</>
	)
}
