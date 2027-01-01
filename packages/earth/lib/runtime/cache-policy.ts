// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure caching policy guards shared by Earth's Service Worker so restricted
 * `/earth-runtime/` catalogs and meshes are strictly `NetworkOnly` and never enter
 * `MANIFEST_CACHE`, `ASSET_CACHE`, or `TILE_CACHE`.
 */

const EARTH_RUNTIME_PATH_SEGMENT = "/earth-runtime/"

/**
 * Returns `true` when `url` targets a restricted Earth runtime endpoint (`/earth-runtime/...`),
 * which must always bypass every Service Worker cache and stay `NetworkOnly`.
 */
export function isEarthRuntimeNoStoreRequest(url: URL): boolean {
	return url.pathname.startsWith(EARTH_RUNTIME_PATH_SEGMENT) || url.pathname.includes(EARTH_RUNTIME_PATH_SEGMENT)
}

/**
 * Returns `true` when a `.json` manifest request may enter the Service Worker's `MANIFEST_CACHE`.
 *
 * Restricted `/earth-runtime/` manifests are unconditionally excluded.
 */
export function shouldCacheManifestJSON(
	url: URL,
	hosts: { readonly dataHost: string; readonly tileHost: string }
): boolean {
	if (isEarthRuntimeNoStoreRequest(url)) return false

	return (url.hostname === hosts.dataHost || url.hostname === hosts.tileHost) && url.pathname.endsWith(".json")
}

/**
 * Returns `true` when a tile-origin asset request may enter the Service Worker's `TILE_CACHE`.
 *
 * Restricted `/earth-runtime/` meshes are unconditionally excluded.
 */
export function shouldCacheTileAsset(url: URL, tileHost: string, tilePathPattern: RegExp): boolean {
	if (isEarthRuntimeNoStoreRequest(url)) return false

	return url.hostname === tileHost && tilePathPattern.test(url.pathname)
}

export interface RuntimeCacheLike {
	keys(): Promise<readonly Request[]>
	delete(request: Request): Promise<boolean>
}

export interface RuntimeCacheStorageLike {
	open(cacheName: string): Promise<RuntimeCacheLike>
}

/**
 * Purges any legacy `/earth-runtime/` responses from existing Service Worker caches on
 * upgrade from older builds whose `.json` matcher didn't exclude `/earth-runtime/`.
 */
export async function purgeEarthRuntimeCacheEntries(
	cacheStorage: RuntimeCacheStorageLike,
	cacheNames: readonly string[]
): Promise<number> {
	let deleted = 0

	for (const name of cacheNames) {
		const cache = await cacheStorage.open(name)
		const keys = await cache.keys()

		for (const request of keys) {
			try {
				if (isEarthRuntimeNoStoreRequest(new URL(request.url)) && (await cache.delete(request))) {
					deleted += 1
				}
			} catch {
				// Ignore malformed cached URLs.
			}
		}
	}

	return deleted
}
