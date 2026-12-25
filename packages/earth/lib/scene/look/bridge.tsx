// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * React context bridging one headless {@link SceneLookStore} across Earth's map layers,
 * MapLibre scene controls, and `<ScreenshotMode>`.
 */

import { SceneLookStore } from "@mailwoman/cartographer/look"
import { createContext, type ReactNode, useContext, useState } from "react"

const FALLBACK_STORE = new SceneLookStore()

const SceneLookContext = createContext<SceneLookStore>(FALLBACK_STORE)

/**
 * Provides one {@link SceneLookStore} instance to `<Geocoder>`, `<MapControls>`,
 * and `<ScreenshotMode>` (which mounts as a sibling of `<MapCanvas>`).
 */
export function SceneLookProvider({ children }: { readonly children: ReactNode }): ReactNode {
	const [store] = useState(() => new SceneLookStore())

	return <SceneLookContext.Provider value={store}>{children}</SceneLookContext.Provider>
}

/**
 * Returns the active {@link SceneLookStore} for the surrounding Earth view.
 */
export function useSceneLookStore(): SceneLookStore {
	return useContext(SceneLookContext)
}
