// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { reloadOnServiceWorkerTakeover } from "@mailwoman/universe/site-kit/service-worker-client"
import { setWorkerUrl } from "maplibre-gl"
import maplibreWorkerURL from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"
import { createRoot } from "react-dom/client"
import { registerSW } from "virtual:pwa-register"

import { App } from "./App.tsx"

/**
 * The build's short commit, defined by `vite.config.ts`.
 */
declare const __MAILWOMAN_BUILD_COMMIT__: string

// In a bundled build, MapLibre's default worker URL points at a file that Vite never emits.
// The SPA fallback serves index.html for it.
// The worker then fails silently.
// Without the worker, vector tiles and labels never render.
// The `?worker&url` import makes Vite emit the worker and return its URL.
setWorkerUrl(maplibreWorkerURL)

reloadOnServiceWorkerTakeover({ currentBuild: __MAILWOMAN_BUILD_COMMIT__ })
registerSW({ immediate: true })

const root = document.getElementById("root")

if (!root) throw new Error("index.html has no #root")

createRoot(root).render(<App />)
