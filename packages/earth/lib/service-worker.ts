// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The Earth service worker.
 *
 * `vite-plugin-pwa` injects the precache manifest into this file: the app shell,
 * its hashed assets, the icons and the manifest.
 * The routes below cache what the page fetches from the data origin and the tile Worker,
 * so a page that loses its connection keeps the release it loaded and the tiles it drew.
 *
 * - A navigation goes `NetworkOnly` with a short timeout and navigation preload,
 *   falling back via `PrecacheFallbackPlugin` to the precached `index.html` offline or on 5xx.
 *   `NavigationRoute` is registered ahead of `addRoute()` so `/` hits the network first.
 * - A file of the build that the precache leaves out, such as a `.wasm` runtime,
 *   is cache-first on first use.
 * - The staged SQLite runtime and `/foliage/*` pack are network-first, because their file
 *   names have no content hash and must stay aligned with freshly fetched HTML.
 * - A range read of a `.db` file goes to the range-chunk handler, and the
 *   handler stores each validated chunk.
 *   A `?cb=` retry from the readers asks for fresh bytes, so a URL with a query
 *   string skips the cache and goes to the range guard instead.
 *   Both handlers refuse an origin's whole-file answer to a range request.
 * - A whole-file read on the data origin is cache-first.
 *   Every path there's versioned, apart from `releases.json`.
 *   A request in `reload` or `no-store` mode, as the page's retries are,
 *   passes the stored copy and replaces it with the network's.
 * - `releases.json` and a tileset's TileJSON are network-first, so an offline page reads the last copy.
 * - A tile is cache-first, with an entry cap and a maximum age.
 *   A tile with no cached copy that the network cannot fetch answers 404.
 *   MapLibre reads a 404 as a missing tile: it logs no error and draws the
 *   nearest loaded parent tile in its place.
 *
 * The range reader issues its reads asynchronously through its helper worker
 * when the page is cross-origin isolated, or as synchronous XHR otherwise.
 * Those reads still reach this service worker because dedicated workers inherit
 * their creator document's controller.
 *
 * The page posts a prune message after it selects a release, and this worker
 * then drops range chunks and release files of other releases.
 *
 * A deploy keeps the data caches: range chunks, release files, manifests and tiles.
 * Only the precache and the build's own files follow the build.
 *
 * A new worker calls `skipWaiting()` on install and `clients.claim()` on activate.
 * Older tabs compare the activating worker's build commit against their own and reload once,
 * while tabs that already booted the new build via network-first HTML skip the reload.
 */

/// <reference lib="webworker" />

import {
	ADMIN_GAZETTEER_VERSION,
	AUTOCOMPLETE_INDEX_VERSION,
	OSM_RELEASE,
	PAIR_INDEX_VERSION,
	POI_LAYER_VERSION,
	WOF_POLYGONS_VERSION,
} from "@mailwoman/browser-runtime/resources"
import { SERVED_FROM_HEADER } from "@mailwoman/core/asset/load-ledger"
import {
	buildCacheName,
	deleteOtherBuildCaches,
	generationCacheName,
	roleCacheName,
} from "@mailwoman/service-worker-cache/build-caches"
import { answerCacheControl, isCacheControlMessage } from "@mailwoman/service-worker-cache/cache-control"
import { missingWhenUnreachablePlugin } from "@mailwoman/service-worker-cache/missing-when-unreachable"
import { isPruneMessage, pruneOtherVersions } from "@mailwoman/service-worker-cache/prune"
import { createRangeChunkHandler, createRangeGuardHandler } from "@mailwoman/service-worker-cache/range-chunks"
import { rejectHTMLFallbackPlugin } from "@mailwoman/service-worker-cache/reject-html-fallback"
import { reloadBypassPlugin } from "@mailwoman/service-worker-cache/reload-bypass"
import { requireHTMLResponsePlugin } from "@mailwoman/service-worker-cache/require-html-response"
import { servedFromCachePlugin } from "@mailwoman/service-worker-cache/served-from"
import { isSkipWaitingMessage } from "@mailwoman/service-worker-cache/skip-waiting"
import { tornBodyPlugin } from "@mailwoman/service-worker-cache/torn-body"
import { isWorkerBuildMessage } from "@mailwoman/universe/site-kit/service-worker-client"
import { CacheableResponsePlugin } from "workbox-cacheable-response"
import { ExpirationPlugin } from "workbox-expiration"
import { addRoute, cleanupOutdatedCaches, precache, PrecacheFallbackPlugin } from "workbox-precaching"
import { NavigationRoute, registerRoute } from "workbox-routing"
import { CacheFirst, NetworkFirst, NetworkOnly } from "workbox-strategies"

import { PRODUCTION_CONFIG } from "#config"
import { createReleaseArtifactLengthLookup } from "#release-artifact-length"

import {
	isEarthRuntimeNoStoreRequest,
	purgeEarthRuntimeCacheEntries,
	shouldCacheManifestJSON,
	shouldCacheTileAsset,
} from "./service-worker-policy.ts"

declare const self: ServiceWorkerGlobalScope

/**
 * Maximum time an online navigation or unhashed runtime fetch waits before falling back to cache.
 */
const NAVIGATION_NETWORK_TIMEOUT_SECONDS = 3

cleanupOutdatedCaches()
precache(self.__WB_MANIFEST)

// Register NavigationRoute BEFORE `addRoute()` so Workbox's PrecacheRoute
// (which expands `/` to `/index.html`) doesn't intercept online navigations with a stale cached shell.
// Offline or on 5xx, PrecacheFallbackPlugin serves the precached `index.html`
// that matches this worker's precached JS/CSS bundle.
registerRoute(
	new NavigationRoute(
		new NetworkOnly({
			networkTimeoutSeconds: NAVIGATION_NETWORK_TIMEOUT_SECONDS,
			plugins: [requireHTMLResponsePlugin(), new PrecacheFallbackPlugin({ fallbackURL: "index.html" })],
		})
	)
)

addRoute()

/**
 * The build's short commit, as `vite.config.ts` defines it.
 */
declare const __MAILWOMAN_BUILD_COMMIT__: string

/**
 * Every runtime cache's name starts with this.
 *
 * On activation the worker deletes every cache with it outside {@linkcode CURRENT_CACHES}:
 * an earlier build's app-asset cache, and data caches that an earlier worker keyed by build commit.
 */
const CACHE_PREFIX = "mailwoman-"

// The data caches hold versioned or dated URLs, so every build shares them.
// The `db-ranges-v2` name causes `activate` to delete the unbounded legacy `mailwoman-db-ranges` cache.
const RANGE_CACHE = roleCacheName(CACHE_PREFIX, "db-ranges-v2")
const ASSET_CACHE = roleCacheName(CACHE_PREFIX, "release-assets")
const MANIFEST_CACHE = roleCacheName(CACHE_PREFIX, "manifests")
const SUMMARY_CACHE = roleCacheName(CACHE_PREFIX, "place-summaries")

/**
 * The generation of the tile cache, part of its name, such as `mailwoman-tiles-g1`.
 *
 * Bump it on a deploy whose tiles changed under the same URLs.
 * A tile URL holds no version, and a Cloudflare purge never reaches a device's tile cache,
 * so without a bump a device draws its stored tiles until {@link MAX_TILE_AGE_SECONDS} expires them.
 *
 * Activation deletes the earlier generation's cache, and no other cache, on that account.
 */
const TILE_CACHE_GENERATION = 1

const TILE_CACHE = generationCacheName(CACHE_PREFIX, "tiles", TILE_CACHE_GENERATION)

// The build's own files, such as the staged SQLite runtime, can change under the same URL.
const APP_ASSET_CACHE = buildCacheName(CACHE_PREFIX, "app-assets", __MAILWOMAN_BUILD_COMMIT__)

const CURRENT_CACHES: ReadonlySet<string> = new Set([
	RANGE_CACHE,
	ASSET_CACHE,
	MANIFEST_CACHE,
	SUMMARY_CACHE,
	TILE_CACHE,
	APP_ASSET_CACHE,
])

/**
 * The build's own files kept outside the precache, such as lazy chunks and WebAssembly runtimes.
 */
const MAX_APP_ASSET_ENTRIES = 80

/**
 * Entry and byte bounds for the range-chunk cache (`db-ranges-v2`).
 */
const MAX_RANGE_ENTRIES = 2000
const MAX_RANGE_BYTES = 64 * 1024 * 1024

/**
 * Active dated database and index versions for this build.
 * Superseded dated segments are pruned on release selection.
 */
const ACTIVE_DATED_VERSIONS: readonly string[] = [
	ADMIN_GAZETTEER_VERSION,
	WOF_POLYGONS_VERSION,
	POI_LAYER_VERSION,
	PAIR_INDEX_VERSION,
	AUTOCOMPLETE_INDEX_VERSION,
	OSM_RELEASE,
]

/**
 * Whether a data-origin path holds immutable byte-range files
 * (`.db` SQLite databases or split `embeddings.rows`).
 */
function isRangeCachedPath(pathname: string): boolean {
	return pathname.endsWith(".db") || pathname.endsWith(".rows")
}

/**
 * The tiles kept on the device.
 *
 * The expiration plugin drops the least recently used tile past the cap,
 * and drops the whole cache on a quota error.
 */
const MAX_TILE_ENTRIES = 6000

/**
 * How long a stored tile answers before the network is asked again.
 *
 * A tile URL holds its tileset's ID and no version, so a rebuilt tileset keeps its URLs.
 * The tile cache survives deploys, and this age bounds how long a replaced tile is drawn.
 *
 * An offline page past it has no tile, and MapLibre draws the parent tile in its place.
 */
const MAX_TILE_AGE_SECONDS = 7 * 24 * 60 * 60

/**
 * The release files kept on the device: a release's model, tokenizer, FSTs,
 * postcode binaries and pair indexes.
 */
const MAX_ASSET_ENTRIES = 200

/**
 * How long a network-first route waits before it answers from the cache.
 */
const MANIFEST_NETWORK_TIMEOUT_SECONDS = 4

/**
 * Bounded disk cache limits for place summaries and news highlights so CacheStorage
 * absorbs repeat lookups without holding payloads in main-thread JS memory.
 */
const MAX_SUMMARY_ENTRIES = 64
const MAX_SUMMARY_AGE_SECONDS = 12 * 60 * 60
const MAX_HIGHLIGHTS_AGE_SECONDS = 20 * 60

const DATA_HOST = PRODUCTION_CONFIG.dataOriginURL.hostname
const TILE_HOST = PRODUCTION_CONFIG.tileWorkerURL.hostname
const PLACES_HOST = PRODUCTION_CONFIG.landmarkAPIURL.hostname

/**
 * A tile path ends in `/<z>/<x>/<y>.<extension>`, the tile Worker's tile route.
 */
const TILE_PATH = /\/\d+\/\d+\/\d+\.[a-z0-9]+$/u

self.addEventListener("install", () => {
	void self.skipWaiting()
})

self.addEventListener("activate", (event) => {
	event.waitUntil(
		Promise.all([
			deleteOtherBuildCaches(caches, CACHE_PREFIX, CURRENT_CACHES),
			purgeEarthRuntimeCacheEntries(caches, [MANIFEST_CACHE, TILE_CACHE, ASSET_CACHE]),
			self.registration.navigationPreload?.enable().catch(() => {}),
		]).then(() => self.clients.claim())
	)
})

/**
 * The cache each role a page may report or clear maps to.
 *
 * The page names roles rather than caches, because the app-asset cache's name changes with each build.
 */
const CACHES_BY_ROLE: Readonly<Record<string, string>> = {
	"db-ranges": RANGE_CACHE,
	"release-assets": ASSET_CACHE,
	manifests: MANIFEST_CACHE,
	"place-summaries": SUMMARY_CACHE,
	tiles: TILE_CACHE,
	"app-assets": APP_ASSET_CACHE,
}

self.addEventListener("message", (event) => {
	if (isWorkerBuildMessage(event.data)) {
		const [port] = event.ports
		port?.postMessage({ build: __MAILWOMAN_BUILD_COMMIT__ })

		return
	}

	if (isSkipWaitingMessage(event.data)) {
		event.waitUntil(self.skipWaiting())

		return
	}

	if (isCacheControlMessage(event.data)) {
		const [port] = event.ports

		event.waitUntil(answerCacheControl(event.data, caches, CACHES_BY_ROLE).then((reply) => port?.postMessage(reply)))

		return
	}

	if (isPruneMessage(event.data)) {
		const { keepVersion, keepDatedVersions } = event.data
		const keptDates = keepDatedVersions ?? ACTIVE_DATED_VERSIONS

		event.waitUntil(
			Promise.all(
				[RANGE_CACHE, ASSET_CACHE].map(async (name) =>
					pruneOtherVersions(await caches.open(name), keepVersion, keptDates)
				)
			)
		)
	}
})

// The build's hashed files that the precache leaves out, such as `neural-infer-simd.wasm`:
// stored on first use, so a visitor who never loads the browser model never downloads them.
registerRoute(
	({ url }) => url.origin === self.location.origin && url.pathname.startsWith("/assets/"),
	new CacheFirst({
		cacheName: APP_ASSET_CACHE,
		plugins: [
			reloadBypassPlugin(),
			rejectHTMLFallbackPlugin(),
			new CacheableResponsePlugin({ statuses: [200] }),
			tornBodyPlugin(),
			new ExpirationPlugin({ maxEntries: MAX_APP_ASSET_ENTRIES, purgeOnQuotaError: true }),
			servedFromCachePlugin(SERVED_FROM_HEADER),
		],
	})
)

// The SQLite runtime the range reader loads from `PRODUCTION_CONFIG.sqliteRuntimeBaseURL`.
// Its file names have no content hash, so online loads fetch fresh bytes matching
// the current build and fall back to the cached copy offline.
registerRoute(
	({ url }) =>
		url.origin === self.location.origin && url.pathname.startsWith(`${PRODUCTION_CONFIG.sqliteRuntimeBaseURL}/`),
	new NetworkFirst({
		cacheName: APP_ASSET_CACHE,
		networkTimeoutSeconds: NAVIGATION_NETWORK_TIMEOUT_SECONDS,
		plugins: [rejectHTMLFallbackPlugin(), new CacheableResponsePlugin({ statuses: [200] }), tornBodyPlugin()],
	})
)

// The baked 3D foliage pack (`/foliage/pack.bin`) has no content hash, so network-first
// keeps updated models fresh while caching the pack for offline 3D tree rendering.
registerRoute(
	({ url }) => url.origin === self.location.origin && url.pathname.startsWith("/foliage/"),
	new NetworkFirst({
		cacheName: APP_ASSET_CACHE,
		networkTimeoutSeconds: NAVIGATION_NETWORK_TIMEOUT_SECONDS,
		plugins: [rejectHTMLFallbackPlugin(), new CacheableResponsePlugin({ statuses: [200] }), tornBodyPlugin()],
	})
)

registerRoute(
	({ url, request }) =>
		url.hostname === DATA_HOST && isRangeCachedPath(url.pathname) && url.search === "" && request.headers.has("range"),
	createRangeChunkHandler({
		cacheName: RANGE_CACHE,
		maxEntries: MAX_RANGE_ENTRIES,
		maxBytes: MAX_RANGE_BYTES,
		purgeOnQuotaError: true,
	})
)

registerRoute(
	({ url, request }) =>
		url.hostname === DATA_HOST && isRangeCachedPath(url.pathname) && url.search !== "" && request.headers.has("range"),
	createRangeGuardHandler()
)

// Restricted first-party Earth runtime catalogs and meshes (`/earth-runtime/...`) stay strictly
// `NetworkOnly` and must never enter `MANIFEST_CACHE`, `ASSET_CACHE`, or `TILE_CACHE`.
registerRoute(({ url }) => isEarthRuntimeNoStoreRequest(url), new NetworkOnly())

registerRoute(
	({ url }) => shouldCacheManifestJSON(url, { dataHost: DATA_HOST, tileHost: TILE_HOST }),
	new NetworkFirst({
		cacheName: MANIFEST_CACHE,
		networkTimeoutSeconds: MANIFEST_NETWORK_TIMEOUT_SECONDS,
		plugins: [new CacheableResponsePlugin({ statuses: [200] })],
	})
)

const releaseArtifactLength = createReleaseArtifactLengthLookup(async (manifestURL) => {
	const cached = await caches.match(manifestURL, { cacheName: MANIFEST_CACHE })

	return cached ? ((await cached.json()) as unknown) : null
})

registerRoute(
	({ url, request }) => url.hostname === DATA_HOST && url.search === "" && !request.headers.has("range"),
	new CacheFirst({
		cacheName: ASSET_CACHE,
		plugins: [
			reloadBypassPlugin(),
			new CacheableResponsePlugin({ statuses: [200] }),
			// A release file served without `Content-Length` is checked against the length
			// its locale's cached `releases.json` records.
			tornBodyPlugin({ expectedLength: releaseArtifactLength }),
			new ExpirationPlugin({ maxEntries: MAX_ASSET_ENTRIES, purgeOnQuotaError: true }),
			servedFromCachePlugin(SERVED_FROM_HEADER),
		],
	})
)

registerRoute(
	({ url }) => shouldCacheTileAsset(url, TILE_HOST, TILE_PATH),
	new CacheFirst({
		cacheName: TILE_CACHE,
		plugins: [
			new CacheableResponsePlugin({ statuses: [200] }),
			tornBodyPlugin(),
			new ExpirationPlugin({
				maxEntries: MAX_TILE_ENTRIES,
				maxAgeSeconds: MAX_TILE_AGE_SECONDS,
				purgeOnQuotaError: true,
			}),
			missingWhenUnreachablePlugin(),
		],
	})
)

// Place summaries from `places.mailwoman.post/v1/place-summary`: disk-cached with a strict
// entry cap so repeat views avoid network calls and keep main-thread memory caches small.
registerRoute(
	({ url }) => url.hostname === PLACES_HOST && url.pathname === "/v1/place-summary",
	new CacheFirst({
		cacheName: SUMMARY_CACHE,
		plugins: [
			new CacheableResponsePlugin({ statuses: [200] }),
			new ExpirationPlugin({
				maxEntries: MAX_SUMMARY_ENTRIES,
				maxAgeSeconds: MAX_SUMMARY_AGE_SECONDS,
				purgeOnQuotaError: true,
			}),
		],
	})
)

// News highlights from `places.mailwoman.post/v1/highlights`: network-first with a
// short timeout and 20-minute expiration so stale headlines never linger.
registerRoute(
	({ url }) => url.hostname === PLACES_HOST && url.pathname === "/v1/highlights",
	new NetworkFirst({
		cacheName: SUMMARY_CACHE,
		networkTimeoutSeconds: MANIFEST_NETWORK_TIMEOUT_SECONDS,
		plugins: [
			new CacheableResponsePlugin({ statuses: [200] }),
			new ExpirationPlugin({
				maxEntries: MAX_SUMMARY_ENTRIES,
				maxAgeSeconds: MAX_HIGHLIGHTS_AGE_SECONDS,
				purgeOnQuotaError: true,
			}),
		],
	})
)
