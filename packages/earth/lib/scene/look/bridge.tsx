// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * React context bridging one headless {@link SceneLookStore} and live 3D layer handles
 * across Earth's map layers, MapLibre scene controls, and `<ScreenshotMode>`.
 */

import { SceneLookStore } from "@mailwoman/cartographer/look"
import { createContext, type ReactNode, useContext, useState } from "react"

import type { CompactBuildingsLayer } from "../compact-buildings/layer.ts"
import type { InstancedTreesLayer } from "../trees/layer.ts"

/**
 * Registry holding active WebGL2 scene layer instances for Look Dev controls.
 */
export class SceneLayerRegistry {
	#trees: InstancedTreesLayer | null = null
	#compactBuildings: CompactBuildingsLayer | null = null

	get trees(): InstancedTreesLayer | null {
		return this.#trees
	}

	get compactBuildings(): CompactBuildingsLayer | null {
		return this.#compactBuildings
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
}

interface SceneLookBridgeValue {
	readonly store: SceneLookStore
	readonly layers: SceneLayerRegistry
}

const FALLBACK_VALUE: SceneLookBridgeValue = {
	store: new SceneLookStore(),
	layers: new SceneLayerRegistry(),
}

const SceneLookContext = createContext<SceneLookBridgeValue>(FALLBACK_VALUE)

/**
 * Provides one {@link SceneLookStore} instance and live layer registry to `<Geocoder>`,
 * `<MapControls>`, and `<ScreenshotMode>`.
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
	return useContext(SceneLookContext).store
}

/**
 * Returns the {@link SceneLayerRegistry} for the surrounding Earth view.
 */
export function useSceneLayerHandles(): SceneLayerRegistry {
	return useContext(SceneLookContext).layers
}
