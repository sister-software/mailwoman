// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * React context bridging one headless {@link SceneLookStore} and live 3D layer handles
 * across Earth's map layers, scene sync binders, side-sheet panels, and `<ScreenshotMode>`.
 */

import type { BridgeCorridorRing } from "@mailwoman/cartographer/base/bridge-suppression"
import { type ResolvedSceneLook, SceneLookStore } from "@mailwoman/cartographer/look"
import type { TemporalPlaybackController, TransitionsSweepController } from "@mailwoman/maplibre-scene-controls/sync"
import { createContext, type ReactNode, useCallback, useContext, useState, useSyncExternalStore } from "react"

import { BridgeHeightSampler } from "../bridges/height-sampler.ts"
import type { CompactBridgesLayer } from "../bridges/layer.ts"
import type { CompactBuildingsLayer } from "../compact-buildings/layer.ts"
import type { CustomMeshTilesLayer } from "../custom-meshes/layer.ts"
import type { LandmarksLayer } from "../landmarks/layer.ts"
import type { ActiveLandmarkCredit } from "../landmarks/runtime-catalog.ts"
import type { InstancedTreesLayer } from "../trees/layer.ts"

/**
 * Registry holding active WebGL2 scene layer instances and persistent playback controllers.
 */
export class SceneLayerRegistry {
	#trees: InstancedTreesLayer | null = null
	#compactBuildings: CompactBuildingsLayer | null = null
	#compactBridges: CompactBridgesLayer | null = null
	#customMeshes: CustomMeshTilesLayer | null = null
	#landmarks: LandmarksLayer | null = null
	readonly #bridgeHeightSampler = new BridgeHeightSampler()
	#temporalPlayback: TemporalPlaybackController | null = null
	#transitionsSweep: TransitionsSweepController | null = null
	#suppressedBridgeCorridors: readonly BridgeCorridorRing[] = []
	#bridgeCorridorListeners = new Set<(corridors: readonly BridgeCorridorRing[]) => void>()
	#activeLandmarkCredits: readonly ActiveLandmarkCredit[] = []
	#landmarkCreditListeners = new Set<() => void>()

	get activeLandmarkCredits(): readonly ActiveLandmarkCredit[] {
		return this.#activeLandmarkCredits
	}

	setActiveLandmarkCredits(credits: readonly ActiveLandmarkCredit[]): void {
		const prevKey = this.#activeLandmarkCredits.map((entry) => `${entry.id}:${entry.text}`).join("|")
		const nextKey = credits.map((entry) => `${entry.id}:${entry.text}`).join("|")

		if (prevKey === nextKey) return

		this.#activeLandmarkCredits = credits

		for (const listener of this.#landmarkCreditListeners) {
			listener()
		}
	}

	subscribeActiveLandmarkCredits(listener: () => void): () => void {
		this.#landmarkCreditListeners.add(listener)

		return () => {
			this.#landmarkCreditListeners.delete(listener)
		}
	}

	get suppressedBridgeCorridors(): readonly BridgeCorridorRing[] {
		return this.#suppressedBridgeCorridors
	}

	setSuppressedBridgeCorridors(corridors: readonly BridgeCorridorRing[]): void {
		this.#suppressedBridgeCorridors = corridors

		for (const listener of this.#bridgeCorridorListeners) {
			listener(corridors)
		}
	}

	subscribeSuppressedBridgeCorridors(listener: (corridors: readonly BridgeCorridorRing[]) => void): () => void {
		this.#bridgeCorridorListeners.add(listener)
		listener(this.#suppressedBridgeCorridors)

		return () => {
			this.#bridgeCorridorListeners.delete(listener)
		}
	}

	get trees(): InstancedTreesLayer | null {
		return this.#trees
	}

	get compactBuildings(): CompactBuildingsLayer | null {
		return this.#compactBuildings
	}

	get compactBridges(): CompactBridgesLayer | null {
		return this.#compactBridges
	}

	get landmarks(): LandmarksLayer | null {
		return this.#landmarks
	}

	get customMeshes(): CustomMeshTilesLayer | null {
		return this.#customMeshes
	}

	get bridgeHeightSampler(): BridgeHeightSampler {
		return this.#bridgeHeightSampler
	}

	get temporalPlayback(): TemporalPlaybackController | null {
		return this.#temporalPlayback
	}

	get transitionsSweep(): TransitionsSweepController | null {
		return this.#transitionsSweep
	}

	registerTrees(layer: InstancedTreesLayer): () => void {
		this.#trees = layer

		return () => {
			if (this.#trees === layer) {
				this.#trees = null
			}
		}
	}

	registerCompactBuildings(layer: CompactBuildingsLayer): () => void {
		this.#compactBuildings = layer

		return () => {
			if (this.#compactBuildings === layer) {
				this.#compactBuildings = null
			}
		}
	}

	registerCompactBridges(layer: CompactBridgesLayer): () => void {
		this.#compactBridges = layer

		return () => {
			if (this.#compactBridges === layer) {
				this.#compactBridges = null
			}
		}
	}

	registerLandmarks(layer: LandmarksLayer): () => void {
		this.#landmarks = layer

		return () => {
			if (this.#landmarks === layer) {
				this.#landmarks = null
			}
		}
	}

	registerCustomMeshes(layer: CustomMeshTilesLayer): () => void {
		this.#customMeshes = layer

		return () => {
			if (this.#customMeshes === layer) {
				this.#customMeshes = null
			}
		}
	}

	registerPlaybackControllers(
		temporalPlayback: TemporalPlaybackController,
		transitionsSweep: TransitionsSweepController
	): () => void {
		this.#temporalPlayback = temporalPlayback
		this.#transitionsSweep = transitionsSweep

		return () => {
			if (this.#temporalPlayback === temporalPlayback) {
				this.#temporalPlayback = null
			}

			if (this.#transitionsSweep === transitionsSweep) {
				this.#transitionsSweep = null
			}
		}
	}
}

interface SceneLookBridgeValue {
	readonly store: SceneLookStore
	readonly layers: SceneLayerRegistry
}

const SceneLookContext = createContext<SceneLookBridgeValue | null>(null)

function useSceneLookBridge(): SceneLookBridgeValue {
	const value = useContext(SceneLookContext)

	if (value === null) {
		throw new Error("SceneLook hooks must run inside <SceneLookProvider>.")
	}

	return value
}

/**
 * Provides one {@link SceneLookStore} instance and live layer registry to `<Geocoder>`,
 * `<MapControls>`, scene panels, and `<ScreenshotMode>`.
 */
export function SceneLookProvider({ children }: { readonly children: ReactNode }): ReactNode {
	const [value] = useState<SceneLookBridgeValue>(() => ({
		store: new SceneLookStore(),
		layers: new SceneLayerRegistry(),
	}))

	return <SceneLookContext.Provider value={value}>{children}</SceneLookContext.Provider>
}

/**
 * Returns the active {@link SceneLookStore} for the surrounding Earth view.
 */
export function useSceneLookStore(): SceneLookStore {
	return useSceneLookBridge().store
}

/**
 * Returns the {@link SceneLayerRegistry} for the surrounding Earth view.
 */
export function useSceneLayerHandles(): SceneLayerRegistry {
	return useSceneLookBridge().layers
}

const EMPTY_LANDMARK_CREDITS: readonly ActiveLandmarkCredit[] = []
const NOOP_SUBSCRIBE = () => () => {}

/**
 * Subscribes to active loaded landmark credits when mounted inside `<SceneLookProvider>`,
 * returning an empty array when rendered standalone outside the provider.
 */
export function useActiveLandmarkCredits(): readonly ActiveLandmarkCredit[] {
	const bridge = useContext(SceneLookContext)

	const subscribe = useCallback(
		(onStoreChange: () => void) =>
			bridge ? bridge.layers.subscribeActiveLandmarkCredits(onStoreChange) : NOOP_SUBSCRIBE(),
		[bridge]
	)

	const getSnapshot = useCallback(
		() => (bridge ? bridge.layers.activeLandmarkCredits : EMPTY_LANDMARK_CREDITS),
		[bridge]
	)

	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Subscribes a React component to one derived value from {@link ResolvedSceneLook}.
 */
export function useSceneLookValue<T>(select: (resolved: ResolvedSceneLook) => T): T {
	const store = useSceneLookStore()

	const subscribe = useCallback(
		(onStoreChange: () => void) =>
			store.subscribe(() => {
				onStoreChange()
			}),
		[store]
	)

	const getSnapshot = useCallback(() => select(store.resolved), [store, select])

	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
