// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The planetary service worker receives the precache manifest that `vite-plugin-pwa`
 * injects for the app shell, its hashed assets, the icons and the manifest.
 *
 * The service worker doesn't cache tiles or the search artifact.
 * The app fetches both on demand.
 */

/// <reference lib="webworker" />

import { isWorkerBuildMessage } from "@mailwoman/universe/site-kit/service-worker-client"
import { cleanupOutdatedCaches, precacheAndRoute } from "workbox-precaching"

declare const self: ServiceWorkerGlobalScope

/**
 * The build's short commit, as `vite.config.ts` defines it.
 */
declare const __MAILWOMAN_BUILD_COMMIT__: string

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

self.addEventListener("install", () => {
	void self.skipWaiting()
})

self.addEventListener("activate", (event) => {
	event.waitUntil(self.clients.claim())
})

self.addEventListener("message", (event) => {
	if (isWorkerBuildMessage(event.data)) {
		const [port] = event.ports
		port?.postMessage({ build: __MAILWOMAN_BUILD_COMMIT__ })
	}
})
