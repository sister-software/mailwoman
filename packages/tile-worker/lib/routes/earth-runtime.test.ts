// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { REQUEST_TOKEN_HEADER, signPrefixRequestToken, signRequestToken } from "@mailwoman/api-kit/admission"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { ExecutionContext as HonoExecutionContext } from "hono"
import { describe, expect, it } from "vitest"

import { createTileWorkerApp } from "#app"
import type { ResponseCache, TileWorkerEnv } from "#caching"

const TEST_SECRET = "test-earth-runtime-hmac-secret-2027"
const EARTH_ORIGIN = "https://earth.mailwoman.post"
const SAMPLE_PATH = "landmarks/test-earth-tower/a1b2c3d4-lod0.glb"

function memoryCache(): ResponseCache & { entries: Map<string, Response> } {
	const entries = new Map<string, Response>()

	return {
		entries,
		match: async (url) => entries.get(url)?.clone() ?? null,
		put: async (url, response) => {
			entries.set(url, response)
		},
	}
}

const executionContext: HonoExecutionContext = {
	waitUntil: () => {},
	passThroughOnException: () => {},
	props: {},
}

function makeFakeR2Bucket(objects: Readonly<Record<string, Uint8Array | string>>): {
	readonly bucket: R2Bucket
	readonly requestedKeys: string[]
} {
	const requestedKeys: string[] = []

	const bucket: Partial<R2Bucket> = {
		get: (async (key: string) => {
			requestedKeys.push(key)
			const raw = objects[key]

			if (raw == null) return null

			const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : raw

			return {
				key,
				size: bytes.byteLength,
				httpEtag: `"etag-${key}"`,
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(bytes)
						controller.close()
					},
				}),
				text: async () => new TextDecoder().decode(bytes),
			}
		}) as R2Bucket["get"],
	}

	return { bucket: bucket as R2Bucket, requestedKeys }
}

const ACTIVE_CATALOG_JSON = stringifyJSON({
	version: 1,
	distribution: "service-runtime",
	generatedAt: "2027-01-01T00:00:00.000Z",
	landmarks: [
		{
			id: "test-earth-tower",
			name: "Synthetic Earth Runtime Tower",
			distribution: "service-runtime",
			cacheMode: "no-store",
			policyRevision: "rights:xx-test-earth-tower@v1:rev1",
			model: {
				format: "glb",
				version: 2,
				path: SAMPLE_PATH,
				lods: [{ lod: 0, path: SAMPLE_PATH }],
			},
		},
	],
})

const SAMPLE_GZIP_BYTES = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00])

describe("/earth-runtime/v1/* restricted routes", () => {
	it("fails closed with 503 when restricted bucket or secret is missing and never falls back to MAILWOMAN_TILES_BUCKET", async () => {
		const cache = memoryCache()
		const app = createTileWorkerApp({ cache })
		const publicBucket = makeFakeR2Bucket({ [`earth-runtime/v1/${SAMPLE_PATH}`]: SAMPLE_GZIP_BYTES })

		const env: TileWorkerEnv = {
			MAILWOMAN_TILES_BUCKET: publicBucket.bucket,
			PMTILES_PATH: "",
		}

		const res = await app.request(
			`/earth-runtime/v1/${SAMPLE_PATH}`,
			{ headers: { origin: EARTH_ORIGIN } },
			env,
			executionContext
		)

		expect(res.status).toBe(503)
		expect(res.headers.get("cache-control")).toBe("private, no-store")
		expect(publicBucket.requestedKeys).toEqual([])
		expect(cache.entries.size).toBe(0)
	})

	it("rejects missing Origin, third-party Origin, missing token, wrong-path token, and expired token before any R2 read", async () => {
		const cache = memoryCache()
		const app = createTileWorkerApp({ cache })

		const runtimeBucket = makeFakeR2Bucket({
			"earth-runtime/v1/catalog.json": ACTIVE_CATALOG_JSON,
			[`earth-runtime/v1/${SAMPLE_PATH}`]: SAMPLE_GZIP_BYTES,
		})

		const env: TileWorkerEnv = {
			MAILWOMAN_TILES_BUCKET: makeFakeR2Bucket({}).bucket,
			PMTILES_PATH: "",
			MAILWOMAN_EARTH_RUNTIME_BUCKET: runtimeBucket.bucket,
			MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET: TEST_SECRET,
		}

		const nowSeconds = Math.floor(Date.now() / 1000)

		// 1. Missing Origin -> 403
		const noOrigin = await app.request("/earth-runtime/v1/catalog.json", {}, env, executionContext)
		expect(noOrigin.status).toBe(403)

		// 2. Third-party origin (even maplibre.org which public tiles allow!) -> 403 and no CORS reflection
		const maplibreToken = await signRequestToken({
			secret: TEST_SECRET,
			path: "/earth-runtime/v1/catalog.json",
			timestampSeconds: nowSeconds,
			origin: "https://maplibre.org",
		})

		const thirdParty = await app.request(
			"/earth-runtime/v1/catalog.json",
			{ headers: { origin: "https://maplibre.org", [REQUEST_TOKEN_HEADER]: maplibreToken } },
			env,
			executionContext
		)

		expect(thirdParty.status).toBe(403)
		expect(thirdParty.headers.get("access-control-allow-origin")).toBeNull()

		// 3. Valid Origin without token -> 401
		const noToken = await app.request(
			"/earth-runtime/v1/catalog.json",
			{ headers: { origin: EARTH_ORIGIN } },
			env,
			executionContext
		)

		expect(noToken.status).toBe(401)

		// 4. Token signed for catalog reused on landmark path -> 403
		const catalogToken = await signRequestToken({
			secret: TEST_SECRET,
			path: "/earth-runtime/v1/catalog.json",
			timestampSeconds: nowSeconds,
			origin: EARTH_ORIGIN,
		})

		const wrongPath = await app.request(
			`/earth-runtime/v1/${SAMPLE_PATH}`,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: catalogToken } },
			env,
			executionContext
		)

		expect(wrongPath.status).toBe(403)

		// 5. Expired token -> 403
		const expiredToken = await signRequestToken({
			secret: TEST_SECRET,
			path: "/earth-runtime/v1/catalog.json",
			timestampSeconds: nowSeconds - 3600,
			origin: EARTH_ORIGIN,
		})

		const expired = await app.request(
			"/earth-runtime/v1/catalog.json",
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: expiredToken } },
			env,
			executionContext
		)

		expect(expired.status).toBe(403)

		// Zero R2 reads occurred for any rejected request.
		expect(runtimeBucket.requestedKeys).toEqual([])
		expect(cache.entries.size).toBe(0)
	})

	it("serves active catalog and gzipped landmark for GET and HEAD with private no-store, and immediately enforces withdrawal kill switches", async () => {
		const cache = memoryCache()
		const app = createTileWorkerApp({ cache })

		const runtimeBucket = makeFakeR2Bucket({
			"earth-runtime/v1/catalog.json": ACTIVE_CATALOG_JSON,
			[`earth-runtime/v1/${SAMPLE_PATH}`]: SAMPLE_GZIP_BYTES,
		})

		const publicBucket = makeFakeR2Bucket({
			"landmarks/eiffel-tower.glb": SAMPLE_GZIP_BYTES,
		})

		const baseEnv: TileWorkerEnv = {
			MAILWOMAN_TILES_BUCKET: publicBucket.bucket,
			PMTILES_PATH: "",
			MAILWOMAN_EARTH_RUNTIME_BUCKET: runtimeBucket.bucket,
			MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET: TEST_SECRET,
		}

		const nowSeconds = Math.floor(Date.now() / 1000)

		const catalogToken = await signRequestToken({
			secret: TEST_SECRET,
			path: "/earth-runtime/v1/catalog.json",
			timestampSeconds: nowSeconds,
			origin: EARTH_ORIGIN,
		})

		const meshPath = `/earth-runtime/v1/${SAMPLE_PATH}`

		const meshToken = await signRequestToken({
			secret: TEST_SECRET,
			path: meshPath,
			timestampSeconds: nowSeconds,
			origin: EARTH_ORIGIN,
		})

		// Active catalog GET + HEAD
		const catalogRes = await app.request(
			"/earth-runtime/v1/catalog.json",
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: catalogToken } },
			baseEnv,
			executionContext
		)

		expect(catalogRes.status).toBe(200)
		expect(catalogRes.headers.get("cache-control")).toBe("private, no-store")
		expect(catalogRes.headers.get("vary")).toContain("Origin")
		expect(catalogRes.headers.get("x-mailwoman-distribution")).toBe("service-runtime")
		const catalogBody = (await catalogRes.json()) as { landmarks: Array<{ id: string }> }
		expect(catalogBody.landmarks.map((entry) => entry.id)).toEqual(["test-earth-tower"])

		const catalogHead = await app.request(
			"/earth-runtime/v1/catalog.json",
			{ method: "HEAD", headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: catalogToken } },
			baseEnv,
			executionContext
		)

		expect(catalogHead.status).toBe(200)
		expect(await catalogHead.text()).toBe("")

		// Active mesh GET + HEAD
		const meshRes = await app.request(
			meshPath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: meshToken } },
			baseEnv,
			executionContext
		)

		expect(meshRes.status).toBe(200)
		expect(meshRes.headers.get("cache-control")).toBe("private, no-store")
		expect(meshRes.headers.get("content-type")).toBe("model/gltf-binary")
		expect(meshRes.headers.get("content-encoding")).toBe("gzip")
		expect(meshRes.headers.get("vary")).toContain("Origin")

		const meshHead = await app.request(
			meshPath,
			{ method: "HEAD", headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: meshToken } },
			baseEnv,
			executionContext
		)

		expect(meshHead.status).toBe(200)
		expect(meshHead.headers.get("cache-control")).toBe("private, no-store")
		expect((await meshHead.arrayBuffer()).byteLength).toBe(0)

		// Uncataloged path is rejected with 404.
		const uncatalogedPath = "/earth-runtime/v1/landmarks/cristo-redentor/deadbeef-lod0.glb"

		const uncatalogedToken = await signRequestToken({
			secret: TEST_SECRET,
			path: uncatalogedPath,
			timestampSeconds: nowSeconds,
			origin: EARTH_ORIGIN,
		})

		const uncatalogedRes = await app.request(
			uncatalogedPath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: uncatalogedToken } },
			baseEnv,
			executionContext
		)

		expect(uncatalogedRes.status).toBe(404)

		// Withdrawal kill switch removes item from catalog and returns 410 Gone for mesh!
		const withdrawnEnv: TileWorkerEnv = {
			...baseEnv,
			MAILWOMAN_EARTH_RUNTIME_WITHDRAWN_IDS: "test-earth-tower",
		}

		const withdrawnCatalog = await app.request(
			"/earth-runtime/v1/catalog.json",
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: catalogToken } },
			withdrawnEnv,
			executionContext
		)

		expect(withdrawnCatalog.status).toBe(200)
		const withdrawnBody = (await withdrawnCatalog.json()) as { landmarks: unknown[]; withdrawnIDs: string[] }
		expect(withdrawnBody.landmarks).toEqual([])
		expect(withdrawnBody.withdrawnIDs).toContain("test-earth-tower")

		const withdrawnMesh = await app.request(
			meshPath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: meshToken } },
			withdrawnEnv,
			executionContext
		)

		expect(withdrawnMesh.status).toBe(410)
		expect(withdrawnMesh.headers.get("cache-control")).toBe("private, no-store")

		// Edge cache stayed completely untouched, and public /landmarks/ remains unaffected!
		expect(cache.entries.size).toBe(0)

		const publicRes = await app.request("/landmarks/eiffel-tower.glb", {}, baseEnv, executionContext)
		expect(publicRes.status).toBe(200)
		expect(publicRes.headers.get("cache-control")).toContain("public")
	})

	it("issues anonymous catalog-scoped tokens via POST /earth-runtime/v1/session, enforces rate limits, and handles If-None-Match and Range safely", async () => {
		const cache = memoryCache()
		const app = createTileWorkerApp({ cache })

		const runtimeBucket = makeFakeR2Bucket({
			"earth-runtime/v1/catalog.json": ACTIVE_CATALOG_JSON,
			[`earth-runtime/v1/${SAMPLE_PATH}`]: SAMPLE_GZIP_BYTES,
		})

		const env: TileWorkerEnv = {
			MAILWOMAN_TILES_BUCKET: makeFakeR2Bucket({}).bucket,
			PMTILES_PATH: "",
			MAILWOMAN_EARTH_RUNTIME_BUCKET: runtimeBucket.bucket,
			MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET: TEST_SECRET,
		}

		// 1. Third-party origin is refused at session issuer before R2 read.
		const deniedSession = await app.request(
			"/earth-runtime/v1/session",
			{ method: "POST", headers: { origin: "https://example.com" } },
			env,
			executionContext
		)

		expect(deniedSession.status).toBe(403)
		expect(runtimeBucket.requestedKeys).toEqual([])

		// 2. Anonymous Earth origin receives catalogToken + exact active assetTokens only.
		const sessionRes = await app.request(
			"/earth-runtime/v1/session",
			{ method: "POST", headers: { origin: EARTH_ORIGIN } },
			env,
			executionContext
		)

		expect(sessionRes.status).toBe(200)
		expect(sessionRes.headers.get("cache-control")).toBe("private, no-store")
		expect(sessionRes.headers.get("vary")).toContain("Origin")

		const session = (await sessionRes.json()) as {
			catalogPath: string
			catalogToken: string
			assetTokens: Record<string, string>
			expiresAt: number
			issuedAt: number
		}

		expect(session.catalogPath).toBe("/earth-runtime/v1/catalog.json")
		expect(session.expiresAt).toBeGreaterThan(session.issuedAt)
		const meshPath = `/earth-runtime/v1/${SAMPLE_PATH}`
		expect(session.assetTokens[meshPath]).toBeTruthy()
		expect(Object.keys(session.assetTokens)).toEqual([meshPath])

		// 3. Issued catalogToken works on catalog, fails on mesh.
		const catOk = await app.request(
			session.catalogPath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: session.catalogToken } },
			env,
			executionContext
		)

		expect(catOk.status).toBe(200)

		const crossPathFail = await app.request(
			meshPath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: session.catalogToken } },
			env,
			executionContext
		)

		expect(crossPathFail.status).toBe(403)

		// 4. Issued mesh token supports valid Range (206), invalid Range (416), and If-None-Match (304).
		const meshToken = session.assetTokens[meshPath]!

		const partialRes = await app.request(
			meshPath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: meshToken, range: "bytes=0-3" } },
			env,
			executionContext
		)

		expect(partialRes.status).toBe(206)
		expect(partialRes.headers.get("content-range")).toBe(`bytes 0-3/${SAMPLE_GZIP_BYTES.byteLength}`)
		expect(partialRes.headers.get("cache-control")).toBe("private, no-store")
		expect((await partialRes.arrayBuffer()).byteLength).toBe(4)

		const badRange = await app.request(
			meshPath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: meshToken, range: "bytes=999-1000" } },
			env,
			executionContext
		)

		expect(badRange.status).toBe(416)

		const notModified = await app.request(
			meshPath,
			{
				headers: {
					origin: EARTH_ORIGIN,
					[REQUEST_TOKEN_HEADER]: meshToken,
					"if-none-match": `"etag-earth-runtime/v1/${SAMPLE_PATH}"`,
				},
			},
			env,
			executionContext
		)

		expect(notModified.status).toBe(304)
		expect(notModified.headers.get("cache-control")).toBe("private, no-store")

		// 5. After withdrawal, even If-None-Match and Range with a still-valid token answer 410 Gone!
		const withdrawnEnv: TileWorkerEnv = {
			...env,
			MAILWOMAN_EARTH_RUNTIME_WITHDRAWN_IDS: "test-earth-tower",
		}

		const withdrawnCond = await app.request(
			meshPath,
			{
				headers: {
					origin: EARTH_ORIGIN,
					[REQUEST_TOKEN_HEADER]: meshToken,
					"if-none-match": `"etag-earth-runtime/v1/${SAMPLE_PATH}"`,
				},
			},
			withdrawnEnv,
			executionContext
		)

		expect(withdrawnCond.status).toBe(410)

		const withdrawnRange = await app.request(
			meshPath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: meshToken, range: "bytes=0-3" } },
			withdrawnEnv,
			executionContext
		)

		expect(withdrawnRange.status).toBe(410)

		// 6. Rate limiter on session issuance returns 429 with Retry-After.
		const limitedEnv: TileWorkerEnv = {
			...env,
			LIMITER: { limit: async () => ({ success: false }) },
		}

		const limited = await app.request(
			"/earth-runtime/v1/session",
			{ method: "POST", headers: { origin: EARTH_ORIGIN } },
			limitedEnv,
			executionContext
		)

		expect(limited.status).toBe(429)
		expect(limited.headers.get("retry-after")).toBe("60")
		expect(cache.entries.size).toBe(0)
	})

	it("issues and enforces prefix HMAC tokens for /earth-runtime/v1/mwc1/:rev/:z/:x/:y.bin uncached", async () => {
		const cache = memoryCache()
		const app = createTileWorkerApp({ cache })
		const rev = "pilot-v1"
		const tileID = "15/9649/12315"
		const prefix = `/earth-runtime/v1/mwc1/${rev}/`
		const tilePath = `${prefix}${tileID}.bin`

		const catalogWithMWC1 = stringifyJSON({
			version: 1,
			distribution: "service-runtime",
			generatedAt: "2027-01-02T05:00:00.000Z",
			landmarks: [],
			mwc1: {
				rev,
				zoom: 15,
				cacheMode: "no-store",
				tiles: [tileID],
			},
		})

		const runtimeBucket = makeFakeR2Bucket({
			"earth-runtime/v1/catalog.json": catalogWithMWC1,
			[`earth-runtime/v1/mwc1/${rev}/${tileID}.bin`]: SAMPLE_GZIP_BYTES,
		})

		const env: TileWorkerEnv = {
			MAILWOMAN_TILES_BUCKET: makeFakeR2Bucket({}).bucket,
			PMTILES_PATH: "",
			MAILWOMAN_EARTH_RUNTIME_BUCKET: runtimeBucket.bucket,
			MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET: TEST_SECRET,
		}

		const sessionRes = await app.request(
			"/earth-runtime/v1/session",
			{ method: "POST", headers: { origin: EARTH_ORIGIN } },
			env,
			executionContext
		)

		expect(sessionRes.status).toBe(200)
		const sessionBody = (await sessionRes.json()) as { prefixTokens: Record<string, string> }
		const prefixToken = sessionBody.prefixTokens[prefix]
		expect(prefixToken).toBeTruthy()

		const now = Math.floor(Date.now() / 1000)

		const exactToken = await signRequestToken({
			secret: TEST_SECRET,
			path: tilePath,
			timestampSeconds: now,
			origin: EARTH_ORIGIN,
		})

		const badExact = await app.request(
			tilePath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: exactToken } },
			env,
			executionContext
		)

		expect(badExact.status).toBe(403)

		const otherPrefixToken = await signPrefixRequestToken({
			secret: TEST_SECRET,
			prefix: "/earth-runtime/v1/mwc1/pilot-v2/",
			timestampSeconds: now,
			origin: EARTH_ORIGIN,
		})

		const badRev = await app.request(
			tilePath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: otherPrefixToken } },
			env,
			executionContext
		)

		expect(badRev.status).toBe(403)

		const okRes = await app.request(
			tilePath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: prefixToken! } },
			env,
			executionContext
		)

		expect(okRes.status).toBe(200)
		expect(okRes.headers.get("content-encoding")).toBe("gzip")
		expect(okRes.headers.get("cache-control")).toBe("private, no-store")
		expect(okRes.headers.get("vary")).toContain("Origin")
		expect(okRes.headers.get("x-mailwoman-distribution")).toBe("service-runtime")
		expect(cache.entries.size).toBe(0)

		const withdrawnEnv: TileWorkerEnv = {
			...env,
			MAILWOMAN_EARTH_RUNTIME_WITHDRAWN_IDS: `mwc1:${rev}/${tileID}`,
		}

		const goneRes = await app.request(
			tilePath,
			{ headers: { origin: EARTH_ORIGIN, [REQUEST_TOKEN_HEADER]: prefixToken! } },
			withdrawnEnv,
			executionContext
		)

		expect(goneRes.status).toBe(410)
	})
})
