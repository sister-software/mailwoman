// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Map controls injected into the geocoder via `GeocoderPanels.mapControls`.
 *
 * Mounts {@link CoverageDiagnosticInspector} and, in developer mode, {@link DebugControl}.
 *
 * `?no-3d` omits the deck.gl scene so browser tests run without the 3D overlay.
 * The layer panel mounts through `GeocoderPanels.layers` in the top column instead.
 */

import { UnderseaTileSetID } from "@mailwoman/cartographer/base/undersea"
import { isStaleModuleError, recoverFromStaleModule } from "@mailwoman/universe/site-kit/service-worker-client"
import type { GeoJSONSource } from "maplibre-gl"
import type React from "react"
import { lazy, Suspense, useEffect, useState } from "react"
import { useMap } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { registerMemoryMap } from "#memory/ledger"
import { useMemoryProfile } from "#memory/profile"
import { isLookDevMode, pageSearchParam } from "#routes"
import { loadUnderseaAsset } from "#runtime/undersea"

import { AdaptiveBackground } from "../scene/AdaptiveBackground.tsx"
import { CompactBuildings } from "../scene/CompactBuildings.tsx"
import { Crosswalks } from "../scene/Crosswalks.tsx"
import { HorizonHaze } from "../scene/HorizonHaze.tsx"
import { Terrain3D } from "../scene/Terrain3D.tsx"
import { Trees3D } from "../scene/Trees3D.tsx"
import { VectorBuildings } from "../scene/VectorBuildings.tsx"
import { CameraPermalink } from "./CameraPermalink.tsx"
import { CoverageDiagnosticInspector } from "./CoverageDiagnosticInspector.tsx"
import { DebugControl } from "./MapDebug.tsx"

function lazyWithChunkRecovery<P extends object>(
	load: () => Promise<{ default: React.ComponentType<P> } | null>
): React.LazyExoticComponent<React.ComponentType<P>> {
	return lazy(async () => {
		try {
			const resolved = await load()

			// Vite's `__vitePreload` resolves to `undefined` only when `vite:preloadError` called
			// `preventDefault()` while a stale-module recovery reload or offline wait is active.
			// Suspend while recovery finishes instead of crashing on destructuring.
			if (resolved == null) {
				return await new Promise<{ default: React.ComponentType<P> }>(() => {})
			}

			return resolved
		} catch (error) {
			if (!isStaleModuleError(error) || !recoverFromStaleModule()) {
				throw error
			}

			return new Promise<{ default: React.ComponentType<P> }>(() => {})
		}
	})
}

/**
 * The deck.gl scene, fetched when a page first mounts it.
 *
 * The scene's module imports deck.gl, luma.gl and loaders.gl.
 * A page that leaves the scene out, by `?no-3d` or by its memory profile, fetches none of them.
 */
const Scene3D = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/Scene3D")) as { Scene3D?: typeof import("#scene/Scene3D").Scene3D } | undefined

	return mod?.Scene3D ? { default: mod.Scene3D } : null
})

const LookDevControls = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/look/dev-controls")) as
		| { LookDevControls?: typeof import("#scene/look/dev-controls").LookDevControls }
		| undefined

	return mod?.LookDevControls ? { default: mod.LookDevControls } : null
})

/**
 * Lowest zoom at which the deck.gl overlay bundle is fetched and mounted.
 *
 * Landmarks begin at z12 and street furniture at z16, so deferring mount until z11.5 keeps
 * the deck.gl bundle off initial globe and regional loads while latching once reached.
 */
const SCENE_3D_MOUNT_MIN_ZOOM = 11.5

/**
 * Mounts the jurisdiction legend and hover card on the surrounding `<Map>`,
 * and the feature-inspector control in developer mode.
 */
export const MapControls: React.FC<{ devMode: boolean; runtimeReady: boolean; diagnosticRequest?: number }> = ({
	devMode,
	runtimeReady,
	diagnosticRequest = 0,
}) => {
	// The controls need the raw maplibre map handle.
	// `useMap().current` is set once the map instance exists.
	// Track it in state so the controls re-render (and run their effects) when the map becomes ready.
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null

	// The deck.gl scene waits for the crash guard's reading.
	// A load that follows one which ended during a heavy phase leaves it out.
	const profile = useMemoryProfile()
	const disable3D = pageSearchParam("no-3d") !== null
	const scene3D = !disable3D && profile?.threeD ? profile : null
	const [scene3DMounted, setScene3DMounted] = useState(false)

	useEffect(() => {
		if (!map || !scene3D || scene3DMounted) return

		const checkZoom = () => {
			if (map.getZoom() >= SCENE_3D_MOUNT_MIN_ZOOM) {
				setScene3DMounted(true)
			}
		}

		checkZoom()
		map.on("zoom", checkZoom)

		return () => {
			map.off("zoom", checkZoom)
		}
	}, [map, scene3D, scene3DMounted])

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
			<HorizonHaze />
			{!disable3D ? <Terrain3D /> : null}
			{scene3D ? (
				<>
					<Crosswalks />
					<VectorBuildings />
					<Trees3D />
					{scene3DMounted ? (
						<Suspense fallback={null}>
							<Scene3D runtimeReady={runtimeReady} budget={scene3D.budget} />
						</Suspense>
					) : null}
				</>
			) : null}
			<CompactBuildings runtimeReady={runtimeReady} />
			<CameraPermalink />
			<Suspense fallback={null}>
				<LookDevControls lookDev={isLookDevMode()} />
			</Suspense>
			<CoverageDiagnosticInspector map={map} diagnosticRequest={diagnosticRequest} />
			{devMode ? <DebugControl map={map} /> : null}
		</>
	)
}
