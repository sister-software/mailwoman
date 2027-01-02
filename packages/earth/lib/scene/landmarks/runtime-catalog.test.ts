// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { REQUEST_TOKEN_HEADER } from "@mailwoman/api-kit/admission"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { Landmark } from "@mailwoman/structures/landmarks"
import { AssetDistribution, EarthDeliveryCacheMode } from "@mailwoman/structures/types"
import { describe, expect, it } from "vitest"

import {
	collectActiveLandmarkCredits,
	EarthRuntimeSessionStore,
	fetchPublicLandmarkCatalog,
	mergeLandmarkCatalogs,
	resolveLandmarkFetchRequest,
	shouldSuppressRetryAfterFailure,
} from "#scene/landmarks/runtime-catalog"

const PUBLIC_ARCH: Landmark = {
	id: "washington-square-arch",
	name: "Washington Square Arch",
	wikidata: "Q7972226",
	osm: "way/248166269",
	anchor: [-73.9971025, 40.7312347],
	height: 23.5,
	yaw: 32.71,
	suppressRadius: 15,
	model: {
		format: "glb",
		version: 2,
		source: "us-loc-habs-haer",
		sourceURL: "https://www.loc.gov/",
		path: "landmarks/washington-square-arch/a1b2c3d4-lod0.glb",
	},
}

const RUNTIME_TOWER: Landmark = {
	id: "test-earth-tower",
	name: "Synthetic Earth Runtime Tower",
	wikidata: "Q42",
	osm: "way/1",
	anchor: [-74.0182, 40.7014],
	height: 44,
	yaw: 0,
	suppressRadius: 18,
	distribution: AssetDistribution.ServiceRuntime,
	cacheMode: EarthDeliveryCacheMode.NoStore,
	policyRevision: "rights:xx-test-earth-tower@v1:rev1",
	credit: {
		text: "Synthetic Earth Runtime Tower — Mailwoman Earth runtime only",
		url: "https://tiles.mailwoman.post/earth-runtime/v1/landmarks/test-earth-tower/a1b2c3d4-lod0.glb",
	},
	model: {
		format: "glb",
		version: 2,
		source: "xx-synthetic-test",
		sourceURL: "https://earth.mailwoman.post/sources",
		path: "landmarks/test-earth-tower/a1b2c3d4-lod0.glb",
	},
}

describe("mergeLandmarkCatalogs", () => {
	it("falls back cleanly to public landmarks when runtime catalog is unavailable", () => {
		const merged = mergeLandmarkCatalogs([PUBLIC_ARCH], null)

		expect(merged.landmarks.map((entry) => entry.id)).toEqual(["washington-square-arch"])
		expect(merged.activeRuntimeIDs).toEqual([])
		expect(merged.conflicts).toEqual([])
	})

	it("merges active service-runtime landmarks, omits withdrawn IDs, rejects unapproved ID collisions, and honors replacesPublicID", () => {
		const colliding: Landmark = {
			...RUNTIME_TOWER,
			id: "washington-square-arch",
		}

		const merged = mergeLandmarkCatalogs([PUBLIC_ARCH], {
			version: 1,
			distribution: "service-runtime",
			landmarks: [RUNTIME_TOWER, colliding],
			withdrawnIDs: [],
		})

		expect(merged.landmarks.map((entry) => entry.id)).toEqual(["washington-square-arch", "test-earth-tower"])
		expect(merged.activeRuntimeIDs).toEqual(["test-earth-tower"])
		expect(merged.conflicts).toHaveLength(1)
		expect(merged.conflicts[0]).toContain("collides with public landmark")

		// Withdrawn runtime entry is excluded from the merged list.
		const withdrawn = mergeLandmarkCatalogs([PUBLIC_ARCH], {
			version: 1,
			distribution: "service-runtime",
			landmarks: [RUNTIME_TOWER],
			withdrawnIDs: ["test-earth-tower"],
		})

		expect(withdrawn.landmarks.map((entry) => entry.id)).toEqual(["washington-square-arch"])
		expect(withdrawn.activeRuntimeIDs).toEqual([])

		// Explicit replacesPublicID supersedes public landmark while active.
		const replacement: Landmark = {
			...RUNTIME_TOWER,
			id: "washington-square-arch-runtime",
			replacesPublicID: "washington-square-arch",
		}

		const replaced = mergeLandmarkCatalogs([PUBLIC_ARCH], {
			version: 1,
			distribution: "service-runtime",
			landmarks: [replacement],
		})

		expect(replaced.landmarks.map((entry) => entry.id)).toEqual(["washington-square-arch-runtime"])
		expect(replaced.replacedPublicIDs).toEqual(["washington-square-arch"])
	})
})

describe("resolveLandmarkFetchRequest", () => {
	const publicOrigin = new URL("https://tiles.mailwoman.post/")
	const runtimeOrigin = new URL("https://runtime.mailwoman.post/")

	it("never sends runtime tokens to public landmarks and scopes tokens strictly to admitted runtimeBaseURL", async () => {
		const seenPaths: string[] = []

		const publicPath = PUBLIC_ARCH.model.format === "glb" ? PUBLIC_ARCH.model.path : ""

		const publicReq = await resolveLandmarkFetchRequest(PUBLIC_ARCH, publicPath, {
			publicTileOrigin: publicOrigin,
			runtimeBaseURL: runtimeOrigin,
			getRuntimeToken: (pathname) => {
				seenPaths.push(pathname)

				return "secret-token"
			},
		})

		expect(publicReq.url).toBe("https://tiles.mailwoman.post/landmarks/washington-square-arch/a1b2c3d4-lod0.glb")
		expect(publicReq.init).toBeUndefined()
		expect(seenPaths).toEqual([])

		const runtimePath = RUNTIME_TOWER.model.format === "glb" ? RUNTIME_TOWER.model.path : ""

		const runtimeReq = await resolveLandmarkFetchRequest(RUNTIME_TOWER, runtimePath, {
			publicTileOrigin: publicOrigin,
			runtimeBaseURL: runtimeOrigin,
			getRuntimeToken: (pathname) => {
				seenPaths.push(pathname)

				return "1798778000.signed"
			},
		})

		expect(runtimeReq.url).toBe(
			"https://runtime.mailwoman.post/earth-runtime/v1/landmarks/test-earth-tower/a1b2c3d4-lod0.glb"
		)

		expect(runtimeReq.init?.cache).toBe("no-store")

		expect((runtimeReq.init?.headers as Record<string, string> | undefined)?.[REQUEST_TOKEN_HEADER]).toBe(
			"1798778000.signed"
		)

		expect(seenPaths).toEqual(["/earth-runtime/v1/landmarks/test-earth-tower/a1b2c3d4-lod0.glb"])
	})

	it("fails closed when runtimeBaseURL is missing or a runtime path attempts cross-origin escape", async () => {
		const runtimePath = RUNTIME_TOWER.model.format === "glb" ? RUNTIME_TOWER.model.path : ""

		await expect(
			resolveLandmarkFetchRequest(RUNTIME_TOWER, runtimePath, {
				publicTileOrigin: publicOrigin,
				runtimeBaseURL: null,
			})
		).rejects.toThrow(/requires an admitted runtimeBaseURL/u)

		await expect(
			resolveLandmarkFetchRequest(RUNTIME_TOWER, "https://evil.example/steal.glb", {
				publicTileOrigin: publicOrigin,
				runtimeBaseURL: runtimeOrigin,
			})
		).rejects.toThrow(/cross-origin/u)
	})
})

describe("shouldSuppressRetryAfterFailure and collectActiveLandmarkCredits", () => {
	it("treats 401/403/5xx/network failures as retryable and 404/410 as generation-bound stops", () => {
		expect(shouldSuppressRetryAfterFailure(401)).toBe(false)
		expect(shouldSuppressRetryAfterFailure(403)).toBe(false)
		expect(shouldSuppressRetryAfterFailure(503)).toBe(false)
		expect(shouldSuppressRetryAfterFailure(null)).toBe(false)
		expect(shouldSuppressRetryAfterFailure(404)).toBe(true)
		expect(shouldSuppressRetryAfterFailure(410)).toBe(true)
	})

	it("surfaces visible credits and strips direct GLB/runtime URLs from service-runtime credits", () => {
		const credits = collectActiveLandmarkCredits([PUBLIC_ARCH, RUNTIME_TOWER])

		expect(credits).toHaveLength(2)
		expect(credits[1]!.isServiceRuntime).toBe(true)
		expect(credits[1]!.text).toContain("Mailwoman Earth runtime only")
		expect(credits[1]!.url).toBe("https://earth.mailwoman.post/sources")
		expect(credits[1]!.url).not.toContain(".glb")
	})
})

describe("EarthRuntimeSessionStore bounded renewal", () => {
	it("acquires anonymous session tokens, renews once past expiry, and caps repeated renewals", async () => {
		let now = 1_700_000_000
		let sessionCalls = 0
		const meshPath = "/earth-runtime/v1/landmarks/test-earth-tower/a1b2c3d4-lod0.glb"

		const fetchImpl: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url

			if (url.endsWith("/earth-runtime/v1/session")) {
				sessionCalls += 1

				return new Response(
					stringifyJSON({
						version: 1,
						distribution: "service-runtime",
						catalogPath: "/earth-runtime/v1/catalog.json",
						catalogToken: `${now}.cat${sessionCalls}`,
						assetTokens: { [meshPath]: `${now}.mesh${sessionCalls}` },
						issuedAt: now,
						expiresAt: now + 10,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } }
				)
			}

			return new Response(
				stringifyJSON({
					version: 1,
					distribution: "service-runtime",
					landmarks: [RUNTIME_TOWER],
					withdrawnIDs: [],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } }
			)
		}

		const client = new EarthRuntimeSessionStore({
			runtimeOrigin: new URL("https://runtime.mailwoman.post/"),
			fetchImpl,
			nowSeconds: () => now,
			renewalLeadSeconds: 2,
			maxRenewalsPerWindow: 2,
			renewalWindowMs: 60_000,
		})

		const catalog = await client.fetchCatalog()
		expect(catalog?.landmarks).toHaveLength(1)
		expect(sessionCalls).toBe(1)

		// While fresh, token reuse requires zero extra session calls.
		expect(await client.getTokenForPath(meshPath)).toBe("1700000000.mesh1")
		expect(sessionCalls).toBe(1)

		// Advance clock past expiry -> single bounded renewal occurs.
		now += 11
		expect(await client.getTokenForPath(meshPath)).toBe("1700000011.mesh2")
		expect(sessionCalls).toBe(2)

		// Advance again past maxRenewalsPerWindow=2 -> bounded, returns null rather than looping!
		now += 11
		expect(await client.getTokenForPath(meshPath)).toBeNull()
		expect(sessionCalls).toBe(2)
	})
})

describe("fetchPublicLandmarkCatalog", () => {
	const tileOrigin = new URL("https://tiles.mailwoman.post/")

	const REMOTE_LANDMARK: Landmark = {
		...PUBLIC_ARCH,
		id: "eiffel-tower",
		name: "Eiffel Tower",
	}

	const OVERRIDDEN_ARCH: Landmark = {
		...PUBLIC_ARCH,
		name: "Washington Square Arch v2",
	}

	it("accepts a raw array payload, filters non-public entries, and merges over fallback", async () => {
		const fetchImpl: typeof fetch = async (input) => {
			expect(input).toBe("https://tiles.mailwoman.post/landmarks/catalog.json")

			return new Response(stringifyJSON([REMOTE_LANDMARK, OVERRIDDEN_ARCH, RUNTIME_TOWER]), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})
		}

		const result = await fetchPublicLandmarkCatalog(tileOrigin, [PUBLIC_ARCH], fetchImpl)
		expect(result.map((entry) => entry.id)).toEqual(["washington-square-arch", "eiffel-tower"])
		expect(result[0]!.name).toBe("Washington Square Arch v2")
	})

	it("accepts a { landmarks } envelope payload", async () => {
		const fetchImpl: typeof fetch = async () =>
			new Response(stringifyJSON({ landmarks: [REMOTE_LANDMARK] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})

		const result = await fetchPublicLandmarkCatalog(tileOrigin, [PUBLIC_ARCH], fetchImpl)
		expect(result.map((entry) => entry.id)).toEqual(["washington-square-arch", "eiffel-tower"])
	})

	it("falls back to seed entries on HTTP, network, or empty errors", async () => {
		const notFound = await fetchPublicLandmarkCatalog(
			tileOrigin,
			[PUBLIC_ARCH],
			async () => new Response("nope", { status: 404 })
		)

		expect(notFound).toEqual([PUBLIC_ARCH])

		const offline = await fetchPublicLandmarkCatalog(tileOrigin, [PUBLIC_ARCH], async () => {
			throw new TypeError("offline")
		})

		expect(offline).toEqual([PUBLIC_ARCH])

		const empty = await fetchPublicLandmarkCatalog(
			tileOrigin,
			[PUBLIC_ARCH],
			async () => new Response("[]", { status: 200 })
		)

		expect(empty).toEqual([PUBLIC_ARCH])
	})
})
