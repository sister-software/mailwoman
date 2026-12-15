// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The home page map marks the result Earth recorded for the example address.
 */

import "#shared/maplibre/worker/index"
import { useColorMode } from "@docusaurus/theme-common"
import { useEffect, useMemo, useRef, type ReactNode } from "react"
import { Map, Marker, type MapRef } from "react-map-gl/maplibre"

import { BASEMAP_SOURCE_ID, createDocsBasemapStyle } from "../../shared/maplibre/basemap.ts"
import { CompactAttributionControl } from "../../shared/maplibre/CompactAttributionControl.tsx"

import "../../shared/maplibre/minimal.module.css"
import type { TourStop } from "./tour.ts"

import styles from "./styles.module.css"

export default function HeroMap({
	stop,
	reducedMotion,
	onReady,
}: {
	stop: TourStop
	reducedMotion: boolean
	onReady: () => void
}): ReactNode {
	const mapRef = useRef<MapRef>(null)
	const { colorMode } = useColorMode()

	const mapStyle = useMemo(
		() => createDocsBasemapStyle({ lang: stop.lang, colorMode, variant: "street" }),
		[stop.lang, colorMode]
	)

	const [longitude, latitude] = stop.coordinates

	useEffect(() => {
		const map = mapRef.current

		if (!map) {
			return
		}

		const camera = {
			center: [longitude, latitude] as [number, number],
			zoom: stop.zoom,
			padding: { left: Math.round(map.getContainer().clientWidth * 0.45), right: 0, top: 0, bottom: 0 },
		}

		if (reducedMotion) {
			map.jumpTo(camera)
		} else {
			map.flyTo({ ...camera, duration: 4500 })
		}
	}, [longitude, latitude, stop.zoom, reducedMotion])

	return (
		<Map
			ref={mapRef}
			mapStyle={mapStyle}
			initialViewState={{
				longitude,
				latitude,
				zoom: stop.zoom,
				padding: { left: Math.round(globalThis.innerWidth * 0.45), right: 0, top: 0, bottom: 0 },
			}}
			onIdle={(event) => {
				if (event.target.queryRenderedFeatures().some((feature) => feature.source === BASEMAP_SOURCE_ID)) {
					onReady()
				}
			}}
			interactive={false}
			attributionControl={false}
			style={{ position: "absolute", inset: 0 }}
		>
			<CompactAttributionControl />
			<Marker longitude={longitude} latitude={latitude} anchor="center">
				<span className={styles.marker} aria-hidden="true" />
			</Marker>
		</Map>
	)
}
