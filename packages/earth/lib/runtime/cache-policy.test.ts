// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	isEarthRuntimeNoStoreRequest,
	purgeEarthRuntimeCacheEntries,
	shouldCacheManifestJSON,
	shouldCacheTileAsset,
} from "#runtime/cache-policy"

const HOSTS = {
	dataHost: "public.mailwoman.post",
	tileHost: "tiles.mailwoman.post",
}

const TILE_PATH = /^\/(?:[^/]+\/\d+\/\d+\/\d+\.[a-z0-9]+|landmarks\/.+\.glb|foliage\/[0-9a-f]{8,64}-pack\.bin)$/u

describe("Earth service worker runtime exclusion policy", () => {
	it("marks every /earth-runtime/ catalog and GLB URL as NetworkOnly", () => {
		expect(isEarthRuntimeNoStoreRequest(new URL("https://tiles.mailwoman.post/earth-runtime/v1/catalog.json"))).toBe(
			true
		)

		expect(
			isEarthRuntimeNoStoreRequest(
				new URL("https://tiles.mailwoman.post/earth-runtime/v1/landmarks/test-earth-tower/a1b2c3d4-lod0.glb")
			)
		).toBe(true)

		expect(isEarthRuntimeNoStoreRequest(new URL("http://localhost:7771/earth-runtime/v1/catalog.json"))).toBe(true)
		expect(isEarthRuntimeNoStoreRequest(new URL("https://tiles.mailwoman.post/planet.v4.json"))).toBe(false)
		expect(isEarthRuntimeNoStoreRequest(new URL("https://tiles.mailwoman.post/landmarks/eiffel-tower.glb"))).toBe(false)
	})

	it("excludes /earth-runtime/v1/catalog.json from MANIFEST_CACHE while keeping public manifests cacheable", () => {
		expect(shouldCacheManifestJSON(new URL("https://tiles.mailwoman.post/earth-runtime/v1/catalog.json"), HOSTS)).toBe(
			false
		)

		expect(shouldCacheManifestJSON(new URL("https://public.mailwoman.post/earth-runtime/v1/catalog.json"), HOSTS)).toBe(
			false
		)

		expect(
			shouldCacheManifestJSON(new URL("https://tiles.mailwoman.post/planet-2026-12-16-geography.json"), HOSTS)
		).toBe(true)

		expect(shouldCacheManifestJSON(new URL("https://public.mailwoman.post/releases.json"), HOSTS)).toBe(true)
	})

	it("excludes /earth-runtime/ meshes from TILE_CACHE while keeping public landmarks and tiles cacheable", () => {
		expect(
			shouldCacheTileAsset(
				new URL("https://tiles.mailwoman.post/earth-runtime/v1/landmarks/test-earth-tower/a1b2c3d4-lod0.glb"),
				HOSTS.tileHost,
				TILE_PATH
			)
		).toBe(false)

		expect(
			shouldCacheTileAsset(
				new URL("https://tiles.mailwoman.post/landmarks/brooklyn-bridge/a1b2c3d4-lod0.glb"),
				HOSTS.tileHost,
				TILE_PATH
			)
		).toBe(true)

		expect(
			shouldCacheTileAsset(new URL("https://tiles.mailwoman.post/foliage/505f10f7-pack.bin"), HOSTS.tileHost, TILE_PATH)
		).toBe(true)
	})

	it("purges legacy /earth-runtime/ entries from MANIFEST_CACHE on service worker upgrade without touching public entries", async () => {
		const stored = new Map<string, Request>([
			[
				"https://tiles.mailwoman.post/earth-runtime/v1/catalog.json",
				new Request("https://tiles.mailwoman.post/earth-runtime/v1/catalog.json"),
			],
			[
				"https://tiles.mailwoman.post/planet-2026-12-16-geography.json",
				new Request("https://tiles.mailwoman.post/planet-2026-12-16-geography.json"),
			],
		])

		const fakeStorage = {
			open: async () => ({
				keys: async () => [...stored.values()],
				delete: async (req: Request) => stored.delete(req.url),
			}),
		}

		const removed = await purgeEarthRuntimeCacheEntries(fakeStorage, ["earth-manifests"])
		expect(removed).toBe(1)
		expect([...stored.keys()]).toEqual(["https://tiles.mailwoman.post/planet-2026-12-16-geography.json"])
	})
})
