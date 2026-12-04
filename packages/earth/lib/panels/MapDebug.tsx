// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"

import "maplibre-gl/dist/maplibre-gl.css"
import { DebugControlBase } from "@mailwoman/react/map/chrome/map-debug"
import type { LngLat, MapGeoJSONFeature, MapLayerMouseEvent, MapLibreMap, Point } from "maplibre-gl"
import { Fragment, memo, useEffect, useState } from "react"
import { createPortal } from "react-dom"

import { createRAFThrottle } from "#panels/raf-throttle"

import styles from "./map-debug.module.css"

function useMapPointerInfo(map: MapLibreMap | null) {
	const [_pointerPosition, setPointerPosition] = useState<Point>()
	const [pointerCoords, setPointerCoords] = useState<LngLat>()
	const [featureTargets, setFeatureTargets] = useState<MapGeoJSONFeature[]>()
	const [zoomLevel, setZoomLevel] = useState<number>(0)

	useEffect(() => {
		if (!map) return

		let focusMode = false

		const synchronize = (event: MapLayerMouseEvent) => {
			const nextPointerPosition = event.point
			const nextPointerCoords = event.lngLat.wrap()

			setPointerCoords(nextPointerCoords)
			setPointerPosition(nextPointerPosition)

			if (focusMode) {
				const nextFeatureTargets = event.target
					.queryRenderedFeatures(nextPointerPosition, {
						filter: ["!=", ["get", "pmap:kind"], "earth"],
					})
					.filter((feature) => (feature.layer.metadata as { queryable?: boolean })?.queryable !== false)
					.slice(0, 5)

				setFeatureTargets(nextFeatureTargets)
			} else {
				setFeatureTargets([])
			}
		}

		const throttledMove = createRAFThrottle<MapLayerMouseEvent>((event) => {
			if (focusMode) return
			synchronize(event)
		})

		const handleMouseMove = (event: MapLayerMouseEvent) => {
			if (focusMode) return
			throttledMove.schedule(event)
		}

		const handleClick = (event: MapLayerMouseEvent) => {
			focusMode = !focusMode
			throttledMove.cancel()
			synchronize(event)
		}

		const handleZoom = () => {
			setZoomLevel(map.getZoom())
		}

		map.on("zoom", handleZoom)
		map.on("load", handleZoom)

		map.on("mousemove", handleMouseMove)
		map.on("click", handleClick)

		return () => {
			throttledMove.cancel()
			map.off("mousemove", handleMouseMove)
			map.off("click", handleClick)
			map.off("zoom", handleZoom)
			map.off("load", handleZoom)
		}
	}, [map])

	return { pointerCoords, featureTargets, zoomLevel }
}

export interface DebugControlProps {
	map: MapLibreMap | null
}

/**
 * The geocoder's feature inspector — the same idea as the dashboard's, wired to the app's own map handle.
 */
export const DebugControl: React.FC<DebugControlProps> = memo(({ map }) => {
	const [debugControl] = useState<DebugControlBase>(
		() => new DebugControlBase({ className: styles.featureTargets, position: "bottom-right" })
	)

	useEffect(() => {
		if (!map) return

		map.addControl(debugControl)

		return () => {
			map.removeControl(debugControl)
		}
	}, [map, debugControl])

	const { pointerCoords, featureTargets, zoomLevel } = useMapPointerInfo(map)

	return createPortal(
		<>
			{featureTargets?.map((feature, index) => {
				const layerID = feature.layer.id

				const isNamed = "pmap:kind" in feature.properties

				const entries: [string, unknown][] = isNamed
					? []
					: Object.entries(feature.properties).filter(
							([key]) => !(key.startsWith("name") || key.startsWith("pmap:") || key.startsWith("pgf"))
						)

				return (
					<div key={index}>
						{feature.properties.name ? (
							<div>
								<strong>{feature.properties.name}</strong>
							</div>
						) : null}
						<strong>{layerID}</strong>
						{entries.length ? (
							<dl className={styles.featureProperties}>
								{entries.map(([key, value]) => (
									<Fragment key={key}>
										<dt>{key}</dt>
										<dd>{typeof value === "object" ? stringifyJSON(value) : String(value)}</dd>
									</Fragment>
								))}
							</dl>
						) : null}
					</div>
				)
			})}

			{pointerCoords ? (
				<div className={styles.coordDetails}>
					<span>
						<strong>Longitude:</strong>
						<span>{pointerCoords.lng.toFixed(6)}</span>
					</span>
					<span>
						<strong>Latitude:</strong>
						<span>{pointerCoords.lat.toFixed(6)}</span>
					</span>
					<span>
						<strong>Zoom:</strong>
						<span>{zoomLevel.toFixed(2)}</span>
					</span>
				</div>
			) : null}
		</>,
		debugControl.container
	)
})

DebugControl.displayName = "DebugControl"
