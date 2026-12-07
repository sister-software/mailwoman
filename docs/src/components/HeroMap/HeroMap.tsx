// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The home page map marks the result Earth recorded for the example address.
 */

import "#shared/maplibre/worker/index"
import { MAP_FONT_ITALIC, MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "@mailwoman/cartographer/styles/fonts"
import { layers, namedFlavor } from "@protomaps/basemaps"
import type { StyleSpecification } from "maplibre-gl"
import { useEffect, useMemo, useRef, type ReactNode } from "react"
import { Map, Marker, type MapRef } from "react-map-gl/maplibre"

import type { TourStop } from "./tour.ts"

import styles from "./styles.module.css"

const SOURCE_ID = "protomaps"

/**
 * Grayscale until the brand gets a light basemap of its own.
 */
const flavor = {
	...namedFlavor("grayscale"),
	regular: MAP_FONT_REGULAR,
	bold: MAP_FONT_MEDIUM,
	italic: MAP_FONT_ITALIC,
}

const styleForLanguage = (lang: string): StyleSpecification => ({
	version: 8,
	glyphs: "https://public.mailwoman.post/protomaps/fonts/{fontstack}/{range}.pbf",
	sprite: "https://public.mailwoman.post/protomaps/sprites/v4/light",
	sources: {
		[SOURCE_ID]: {
			type: "vector",
			url: "https://tiles.mailwoman.post/planet.v4.json",
			attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
		},
	},
	layers: layers(SOURCE_ID, flavor, { lang }),
})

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
	const mapStyle = useMemo(() => styleForLanguage(stop.lang), [stop.lang])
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
				if (event.target.queryRenderedFeatures().some((feature) => feature.source === SOURCE_ID)) {
					onReady()
				}
			}}
			interactive={false}
			attributionControl={{ compact: true }}
			style={{ position: "absolute", inset: 0 }}
		>
			<Marker longitude={longitude} latitude={latitude} anchor="center">
				<span className={styles.marker} aria-hidden="true" />
			</Marker>
		</Map>
	)
}
