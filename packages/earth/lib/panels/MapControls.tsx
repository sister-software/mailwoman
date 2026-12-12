// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<MapControls>` — the map controls injected into the geocoder via `GeocoderPanels.mapControls`
 *   (rendered as `<MapCanvas>` children, inside the react-map-gl `<Map>` context):
 *   the {@link JurisdictionInspector}'s legend and hover card, and in developer mode
 *   the bottom-right feature-inspector {@link DebugControl}.
 *   Both are fed the underlying maplibre map handle.
 *
 *   `?no-3d` leaves out the deck.gl scene, so the geocoder's browser tests run without the 3D overlay.
 *
 *   The layer control isn't here.
 *   It reaches the chrome's top column through `GeocoderPanels.layers`, where the layout
 *   puts it under the example chips. a MapLibre corner control cannot sit in that column.
 */

import { UnderseaTileSetID } from "@mailwoman/cartographer/base/undersea"
import type { GeoJSONSource } from "maplibre-gl"
import type React from "react"
import { lazy, Suspense, useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { registerMemoryMap } from "#memory/ledger"
import { useMemoryProfile } from "#memory/profile"
import { pageSearchParam } from "#routes"
import { loadUnderseaAsset } from "#runtime/undersea"

import { AdaptiveBackground } from "../scene/AdaptiveBackground.tsx"
import { CompactBuildings } from "../scene/CompactBuildings.tsx"
import { Crosswalks } from "../scene/Crosswalks.tsx"
import { Trees3D } from "../scene/Trees3D.tsx"
import { VectorBuildings } from "../scene/VectorBuildings.tsx"
import { CameraPermalink } from "./CameraPermalink.tsx"
import { CoverageInspector } from "./CoverageInspector.tsx"
import { JurisdictionInspector } from "./JurisdictionInspector.tsx"
import { DebugControl } from "./MapDebug.tsx"

/**
 * The deck.gl scene, fetched when a page first mounts it.
 *
 * The scene's module imports deck.gl, luma.gl and loaders.gl.
 * A page that leaves the scene out, by `?no-3d` or by its memory profile, fetches none of them.
 */
const Scene3D = lazy(async () => {
	const { Scene3D: Scene } = await import("#scene/Scene3D")

	return { default: Scene }
})

/**
 * Mounts the jurisdiction legend and hover card on the surrounding `<Map>`,
 * and the feature-inspector control in developer mode.
 */
export const MapControls: React.FC<{ devMode: boolean; runtimeReady: boolean }> = ({ devMode, runtimeReady }) => {
	// The controls need the raw maplibre map handle.
	// `useMap().current` is set once the map instance exists.
	// Track it in state so the controls re-render (and run their effects) when the map becomes ready.
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null

	// The deck.gl scene waits for the crash guard's reading.
	// A load that follows one which ended during a heavy phase leaves it out.
	const profile = useMemoryProfile()
	const scene3D = pageSearchParam("no-3d") === null && profile?.threeD ? profile : null

	// The Developer sheet's memory readout counts this map's tiles.
	useEffect(() => (map ? registerMemoryMap(map) : undefined), [map])

	// Feed MapLibre's undersea GeoJSON source from the single shared `loadUnderseaAsset` fetch
	// so `undersea-features.geojson` isn't downloaded and parsed a second time by the map worker.
	useEffect(() => {
		if (!map) return

		let active = true
		let loaded: Awaited<ReturnType<typeof loadUnderseaAsset>> | null = null

		const apply = () => {
			if (!active || !loaded) return

			const source = map.getSource(UnderseaTileSetID) as GeoJSONSource | undefined

			if (source && typeof source.setData === "function") {
				source.setData(loaded)
				map.off("styledata", apply)
			}
		}

		void loadUnderseaAsset(PRODUCTION_CONFIG.underseaFeaturesURL)
			.then((asset) => {
				if (!active) return
				loaded = asset
				apply()

				if (!map.getSource(UnderseaTileSetID)) {
					map.on("styledata", apply)
				}
			})
			.catch(() => {})

		return () => {
			active = false
			map.off("styledata", apply)
		}
	}, [map])

	return (
		<>
			<AdaptiveBackground />
			{scene3D ? (
				<>
					<Crosswalks />
					<VectorBuildings />
					<Trees3D />
					<Suspense fallback={null}>
						<Scene3D runtimeReady={runtimeReady} budget={scene3D.budget} />
					</Suspense>
				</>
			) : null}
			<CompactBuildings runtimeReady={runtimeReady} />
			<CameraPermalink />
			<CoverageInspector map={map} />
			<JurisdictionInspector map={map} />
			{devMode ? <DebugControl map={map} /> : null}
		</>
	)
}
