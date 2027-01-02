// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Restricted first-party Earth runtime delivery routes (`POST /earth-runtime/v1/session`,
 * `GET|HEAD /earth-runtime/v1/catalog.json`, and `GET|HEAD /earth-runtime/v1/landmarks/:file`).
 *
 * Security and rights invariants:
 * - Fail closed (`503`) whenever `MAILWOMAN_EARTH_RUNTIME_BUCKET`
 *   or `MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET` is absent.
 *   Never fall back to `MAILWOMAN_TILES_BUCKET`.
 * - Preserve anonymous Earth viewing by issuing short-lived, origin-bound and path-bound
 *   HMAC tokens solely for paths active in the trusted runtime catalog.
 *   Never sign arbitrary client paths.
 * - Require an admitted first-party `Origin` header and a valid short-lived
 *   HMAC `x-mailwoman-token` before any R2 lookup on catalog and mesh routes,
 *   including conditional (`If-None-Match`) and `Range` requests.
 * - Enforce higher-priority withdrawal kill switches (`MAILWOMAN_EARTH_RUNTIME_WITHDRAWN_IDS`
 *   env plus optional `earth-runtime/v1/withdrawn.json` in the restricted bucket) on session
 *   issuance, catalog reads, and mesh reads, returning `410 Gone` immediately for withdrawn IDs.
 * - Refuse uncataloged mesh paths (`404`) and always emit `Cache-Control: private, no-store`
 *   (or bounded private cache when the active catalog entry explicitly authorizes `private-bounded`),
 *   `Vary: Origin`, and `X-Mailwoman-Distribution: service-runtime`.
 */

import {
	isOriginAdmitted,
	REQUEST_TOKEN_HEADER,
	signPrefixRequestToken,
	signRequestToken,
	verifyPrefixRequestToken,
	verifyRequestToken,
} from "@mailwoman/api-kit/admission"
import { jsonError } from "@mailwoman/api-kit/worker-errors"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import type { Context } from "hono"

import type { TileWorkerEnv, TileWorkerHono } from "#caching"
import { LANDMARK_MODEL_FILE } from "#routes/city-models"

/**
 * Path issuing short-lived, catalog-scoped HMAC tokens for an anonymous first-party Earth viewer.
 */
export const EARTH_RUNTIME_SESSION_ROUTE = "/earth-runtime/v1/session"

/**
 * Path serving the active first-party Earth runtime landmark catalog.
 */
export const EARTH_RUNTIME_CATALOG_ROUTE = "/earth-runtime/v1/catalog.json"

/**
 * Path serving one gzipped first-party Earth runtime landmark GLB.
 */
export const EARTH_RUNTIME_LANDMARK_ROUTE = `/earth-runtime/v1/landmarks/:file{${LANDMARK_MODEL_FILE}}`

/**
 * Path serving one gzipped first-party Earth runtime `MWC1` regional mesh tile.
 */
export const EARTH_RUNTIME_MWC1_ROUTE =
	"/earth-runtime/v1/mwc1/:rev{[a-zA-Z0-9._-]+}/:z{\\d+}/:x{\\d+}/:tile{\\d+\\.bin}"

const RUNTIME_CATALOG_KEY = "earth-runtime/v1/catalog.json"
const RUNTIME_WITHDRAWN_KEY = "earth-runtime/v1/withdrawn.json"
const DEFAULT_TOKEN_MAX_AGE_SECONDS = 300
const SESSION_RATE_LIMIT_RETRY_AFTER = "60"
const NO_STORE_CACHE_CONTROL = "private, no-store"
const PRIVATE_BOUNDED_CACHE_CONTROL = "private, max-age=300, must-revalidate"
const GLB_CONTENT_TYPE = "model/gltf-binary"
const MWC1_CONTENT_TYPE = "application/octet-stream"
const MWC1_URL_PREFIX_BASE = "/earth-runtime/v1/mwc1/"
const UNIDENTIFIED_CLIENT = "earth-runtime-session"
const SINGLE_BYTE_RANGE_PATTERN = /^bytes=(\d+)-(\d*)$/u

interface RuntimeCatalogLOD {
	readonly path?: string
}

interface RuntimeCatalogEntry {
	readonly id: string
	readonly distribution?: string
	readonly cacheMode?: string
	readonly model?: {
		readonly path?: string
		readonly lods?: readonly RuntimeCatalogLOD[]
	}
	readonly [key: string]: unknown
}

interface RuntimeCatalogMWC1 {
	readonly rev?: string
	readonly zoom?: number
	readonly cacheMode?: string
	readonly tiles?: readonly string[]
	readonly bounds?: ReadonlyArray<readonly [number, number, number, number]>
	readonly basePath?: string
}

interface RuntimeCatalogDocument {
	readonly version?: number
	readonly distribution?: string
	readonly generatedAt?: string
	readonly catalogRevision?: string
	readonly landmarks: readonly RuntimeCatalogEntry[]
	readonly mwc1?: RuntimeCatalogMWC1
	readonly [key: string]: unknown
}

function mwc1PrefixForRevision(rev: string): string {
	return `${MWC1_URL_PREFIX_BASE}${rev}/`
}

function isMWC1Withdrawn(withdrawn: ReadonlySet<string>, rev: string, tileID?: string): boolean {
	if (withdrawn.has("mwc1") || withdrawn.has(`mwc1:${rev}`)) return true

	return Boolean(tileID && withdrawn.has(`mwc1:${rev}/${tileID}`))
}

function parseTokenMaxAge(raw: string | undefined): number {
	if (!raw) return DEFAULT_TOKEN_MAX_AGE_SECONDS

	const parsed = Number.parseInt(raw, 10)

	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_TOKEN_MAX_AGE_SECONDS
}

function parseCSVSet(raw: string | undefined): Set<string> {
	const set = new Set<string>()

	if (!raw) return set

	for (const part of raw.split(",")) {
		const trimmed = part.trim()

		if (trimmed) {
			set.add(trimmed)
		}
	}

	return set
}

function landmarkIDFromFile(file: string): string {
	const slash = file.indexOf("/")

	if (slash > 0) return file.slice(0, slash)

	return file.replace(/\.glb$/u, "")
}

function runtimeHeaders(extra: Record<string, string> = {}): Record<string, string> {
	return {
		Vary: "Origin",
		"X-Content-Type-Options": "nosniff",
		"X-Mailwoman-Distribution": "service-runtime",
		...extra,
	}
}

function runtimeError(status: number, message: string, extraHeaders: Record<string, string> = {}): Response {
	return jsonError(status, message, runtimeHeaders({ "Cache-Control": NO_STORE_CACHE_CONTROL, ...extraHeaders }))
}

function validateRuntimeOriginAndBindings(c: Context<TileWorkerHono>):
	| {
			readonly bucket: R2Bucket
			readonly secret: string
			readonly origin: string
			readonly env: TileWorkerEnv
			readonly maxAgeSeconds: number
	  }
	| { readonly rejection: Response } {
	const env = c.env

	if (!env?.MAILWOMAN_EARTH_RUNTIME_BUCKET || !env?.MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET) {
		return { rejection: runtimeError(503, "earth runtime delivery is not configured") }
	}

	const origin = c.req.header("origin")?.trim() ?? ""

	if (!origin || !isOriginAdmitted(origin, env.MAILWOMAN_EARTH_RUNTIME_ALLOWED_ORIGINS ?? null)) {
		return { rejection: runtimeError(403, "earth runtime origin not allowed") }
	}

	return {
		bucket: env.MAILWOMAN_EARTH_RUNTIME_BUCKET,
		secret: env.MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET,
		origin,
		env,
		maxAgeSeconds: parseTokenMaxAge(env.MAILWOMAN_EARTH_RUNTIME_TOKEN_MAX_AGE_SECONDS),
	}
}

/**
 * Validates restricted Earth runtime bindings, Origin admission, and HMAC request token
 * before any R2 storage read occurs.
 */
async function admitEarthRuntimeRequest(
	c: Context<TileWorkerHono>
): Promise<{ readonly bucket: R2Bucket; readonly env: TileWorkerEnv } | { readonly rejection: Response }> {
	const checked = validateRuntimeOriginAndBindings(c)

	if ("rejection" in checked) return checked

	const token = c.req.header(REQUEST_TOKEN_HEADER)?.trim() ?? ""

	if (!token) {
		return { rejection: runtimeError(401, "missing earth runtime request token") }
	}

	const path = new URL(c.req.url).pathname

	const valid = await verifyRequestToken({
		secret: checked.secret,
		token,
		path,
		origin: checked.origin,
		maxAgeSeconds: checked.maxAgeSeconds,
	})

	if (!valid) {
		return { rejection: runtimeError(403, "invalid or expired earth runtime request token") }
	}

	return { bucket: checked.bucket, env: checked.env }
}

async function loadWithdrawnIDs(bucket: R2Bucket, env: TileWorkerEnv): Promise<Set<string>> {
	const withdrawn = parseCSVSet(env.MAILWOMAN_EARTH_RUNTIME_WITHDRAWN_IDS)
	const object = await bucket.get(RUNTIME_WITHDRAWN_KEY)

	if (!object) return withdrawn

	try {
		const raw = parseJSONStrict<unknown>(await object.text())

		const list = Array.isArray(raw)
			? raw
			: raw && typeof raw === "object" && Array.isArray((raw as { withdrawnIDs?: unknown }).withdrawnIDs)
				? (raw as { withdrawnIDs: unknown[] }).withdrawnIDs
				: []

		for (const item of list) {
			if (typeof item === "string" && item.trim()) {
				withdrawn.add(item.trim())
			}
		}
	} catch {
		// Fail closed on corrupt kill-switch metadata.
		withdrawn.add("*")
	}

	return withdrawn
}

async function loadRuntimeCatalog(bucket: R2Bucket): Promise<RuntimeCatalogDocument | null> {
	const object = await bucket.get(RUNTIME_CATALOG_KEY)

	if (!object) return null

	const parsed = parseJSONStrict<unknown>(await object.text())

	if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { landmarks?: unknown }).landmarks)) {
		return null
	}

	return parsed as RuntimeCatalogDocument
}

function normalizeRuntimeAssetPath(rawPath: string): string {
	const trimmed = rawPath.replace(/^\/+/u, "")

	if (trimmed.startsWith("earth-runtime/v1/")) {
		return `/${trimmed}`
	}

	return `/earth-runtime/v1/${trimmed}`
}

function catalogEntryOwnsPath(entry: RuntimeCatalogEntry, relativeLandmarkPath: string): boolean {
	const expected = normalizeRuntimeAssetPath(relativeLandmarkPath)

	if (entry.model?.path && normalizeRuntimeAssetPath(entry.model.path) === expected) return true

	for (const lod of entry.model?.lods ?? []) {
		if (lod.path && normalizeRuntimeAssetPath(lod.path) === expected) return true
	}

	return false
}

function collectActiveAssetPaths(entries: readonly RuntimeCatalogEntry[]): readonly string[] {
	const paths = new Set<string>()

	for (const entry of entries) {
		if (entry.model?.path) {
			paths.add(normalizeRuntimeAssetPath(entry.model.path))
		}

		for (const lod of entry.model?.lods ?? []) {
			if (lod.path) {
				paths.add(normalizeRuntimeAssetPath(lod.path))
			}
		}
	}

	return [...paths].toSorted()
}

function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
	if (!ifNoneMatch) return false

	return ifNoneMatch
		.split(",")
		.map((part) => part.trim())
		.some((candidate) => candidate === "*" || candidate === etag || candidate === `W/${etag}`)
}

function parseSingleByteRange(
	rangeHeader: string,
	totalBytes: number
): { readonly start: number; readonly end: number } | null {
	const match = SINGLE_BYTE_RANGE_PATTERN.exec(rangeHeader.trim())

	if (!match || totalBytes <= 0) return null

	const start = Number.parseInt(match[1]!, 10)
	const end = match[2] ? Math.min(Number.parseInt(match[2], 10), totalBytes - 1) : totalBytes - 1

	if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= totalBytes) {
		return null
	}

	return { start, end }
}

/**
 * Issues short-lived, path-and-origin-bound HMAC tokens (`POST /earth-runtime/v1/session`)
 * for an anonymous first-party Mailwoman Earth viewer.
 *
 * The server resolves every signed path exclusively from the active runtime catalog
 * after applying the withdrawal kill switch and never signs arbitrary client-supplied paths.
 */
export async function serveEarthRuntimeSession(c: Context<TileWorkerHono>): Promise<Response> {
	const checked = validateRuntimeOriginAndBindings(c)

	if ("rejection" in checked) return checked.rejection

	if (checked.env.LIMITER) {
		const clientKey = c.req.header("cf-connecting-ip") ?? UNIDENTIFIED_CLIENT
		const { success } = await checked.env.LIMITER.limit({ key: `earth-runtime:${clientKey}` })

		if (!success) {
			return runtimeError(429, "earth runtime session rate limited", {
				"Retry-After": SESSION_RATE_LIMIT_RETRY_AFTER,
			})
		}
	}

	const [withdrawn, catalog] = await Promise.all([
		loadWithdrawnIDs(checked.bucket, checked.env),
		loadRuntimeCatalog(checked.bucket),
	])

	if (withdrawn.has("*")) {
		return runtimeError(503, "earth runtime withdrawal list is unreadable")
	}

	if (!catalog) {
		return runtimeError(404, "earth runtime catalog is unavailable")
	}

	const activeLandmarks = catalog.landmarks.filter(
		(entry) => entry.distribution === "service-runtime" && !withdrawn.has(entry.id)
	)

	const issuedAt = Math.floor(Date.now() / 1000)
	const expiresAt = issuedAt + checked.maxAgeSeconds

	const catalogToken = await signRequestToken({
		secret: checked.secret,
		path: EARTH_RUNTIME_CATALOG_ROUTE,
		timestampSeconds: issuedAt,
		origin: checked.origin,
	})

	const activePaths = collectActiveAssetPaths(activeLandmarks)
	const assetTokens: Record<string, string> = {}

	for (const assetPath of activePaths) {
		assetTokens[assetPath] = await signRequestToken({
			secret: checked.secret,
			path: assetPath,
			timestampSeconds: issuedAt,
			origin: checked.origin,
		})
	}

	const prefixTokens: Record<string, string> = {}
	const mwc1Rev = catalog.mwc1?.rev?.trim()

	if (mwc1Rev && /^[a-zA-Z0-9._-]+$/u.test(mwc1Rev) && !isMWC1Withdrawn(withdrawn, mwc1Rev)) {
		const prefix = mwc1PrefixForRevision(mwc1Rev)

		prefixTokens[prefix] = await signPrefixRequestToken({
			secret: checked.secret,
			prefix,
			timestampSeconds: issuedAt,
			origin: checked.origin,
		})
	}

	const payload = stringifyJSON({
		version: 1,
		distribution: "service-runtime",
		catalogPath: EARTH_RUNTIME_CATALOG_ROUTE,
		catalogToken,
		assetTokens,
		prefixTokens,
		issuedAt,
		expiresAt,
		ttlSeconds: checked.maxAgeSeconds,
		catalogRevision: catalog.catalogRevision ?? catalog.generatedAt ?? null,
		withdrawnIDs: [...withdrawn].toSorted(),
	})

	return new Response(payload, {
		status: 200,
		headers: runtimeHeaders({
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": NO_STORE_CACHE_CONTROL,
		}),
	})
}

/**
 * Serves the active first-party Earth runtime catalog (`/earth-runtime/v1/catalog.json`),
 * removing any landmark matching the withdrawal kill switch.
 */
export async function serveEarthRuntimeCatalog(c: Context<TileWorkerHono>): Promise<Response> {
	const admitted = await admitEarthRuntimeRequest(c)

	if ("rejection" in admitted) return admitted.rejection

	const [withdrawn, catalog] = await Promise.all([
		loadWithdrawnIDs(admitted.bucket, admitted.env),
		loadRuntimeCatalog(admitted.bucket),
	])

	if (withdrawn.has("*")) {
		return runtimeError(503, "earth runtime withdrawal list is unreadable")
	}

	if (!catalog) {
		return runtimeError(404, "earth runtime catalog is unavailable")
	}

	const activeLandmarks = catalog.landmarks.filter(
		(entry) => entry.distribution === "service-runtime" && !withdrawn.has(entry.id)
	)

	const payload = stringifyJSON({
		...catalog,
		distribution: "service-runtime",
		landmarks: activeLandmarks,
		withdrawnIDs: [...withdrawn].toSorted(),
	})

	const bodyBytes = new TextEncoder().encode(payload)

	return new Response(c.req.method === "HEAD" ? null : payload, {
		status: 200,
		headers: runtimeHeaders({
			"Content-Type": "application/json; charset=utf-8",
			"Content-Length": String(bodyBytes.byteLength),
			"Cache-Control": NO_STORE_CACHE_CONTROL,
		}),
	})
}

/**
 * Serves one active first-party Earth runtime landmark GLB (`/earth-runtime/v1/landmarks/:file`),
 * failing closed on withdrawal, missing catalog entry, or restricted bucket absence.
 */
export async function serveEarthRuntimeLandmark(c: Context<TileWorkerHono>): Promise<Response> {
	const admitted = await admitEarthRuntimeRequest(c)

	if ("rejection" in admitted) return admitted.rejection

	const file = c.req.param("file") ?? ""

	if (!file) {
		return runtimeError(400, "invalid earth runtime landmark path")
	}

	const landmarkID = landmarkIDFromFile(file)
	const withdrawn = await loadWithdrawnIDs(admitted.bucket, admitted.env)

	if (withdrawn.has("*")) {
		return runtimeError(503, "earth runtime withdrawal list is unreadable")
	}

	if (withdrawn.has(landmarkID)) {
		return runtimeError(410, `landmark "${landmarkID}" has been withdrawn from earth runtime`)
	}

	const catalog = await loadRuntimeCatalog(admitted.bucket)

	if (!catalog) {
		return runtimeError(404, "earth runtime catalog is unavailable")
	}

	const relativePath = `landmarks/${file}`

	const entry = catalog.landmarks.find(
		(item) =>
			item.id === landmarkID && item.distribution === "service-runtime" && catalogEntryOwnsPath(item, relativePath)
	)

	if (!entry) {
		return runtimeError(404, `landmark "${landmarkID}" is not active in the earth runtime catalog`)
	}

	const objectKey = `earth-runtime/v1/${relativePath}`
	const object = await admitted.bucket.get(objectKey)

	if (!object?.body) {
		return runtimeError(404, "earth runtime landmark artifact not found")
	}

	const cacheControl = entry.cacheMode === "private-bounded" ? PRIVATE_BOUNDED_CACHE_CONTROL : NO_STORE_CACHE_CONTROL

	if (etagMatches(c.req.header("if-none-match"), object.httpEtag)) {
		return new Response(null, {
			status: 304,
			headers: runtimeHeaders({
				Etag: object.httpEtag,
				"Cache-Control": cacheControl,
			}),
		})
	}

	const rangeHeader = c.req.header("range")

	if (rangeHeader) {
		const parsedRange = parseSingleByteRange(rangeHeader, object.size)

		if (!parsedRange) {
			return new Response(null, {
				status: 416,
				headers: runtimeHeaders({
					"Content-Range": `bytes */${object.size}`,
					"Cache-Control": NO_STORE_CACHE_CONTROL,
				}),
			})
		}

		const fullBytes = new Uint8Array(await new Response(object.body).arrayBuffer())
		const slice = fullBytes.subarray(parsedRange.start, parsedRange.end + 1)

		return new Response(c.req.method === "HEAD" ? null : slice, {
			status: 206,
			encodeBody: "manual",
			headers: runtimeHeaders({
				"Content-Type": GLB_CONTENT_TYPE,
				"Content-Encoding": "gzip",
				"Content-Range": `bytes ${parsedRange.start}-${parsedRange.end}/${object.size}`,
				"Content-Length": String(slice.byteLength),
				"Accept-Ranges": "bytes",
				Etag: object.httpEtag,
				"Cache-Control": cacheControl,
			}),
		})
	}

	return new Response(c.req.method === "HEAD" ? null : object.body, {
		status: 200,
		encodeBody: "manual",
		headers: runtimeHeaders({
			"Content-Type": GLB_CONTENT_TYPE,
			"Content-Encoding": "gzip",
			"Content-Length": String(object.size),
			"Accept-Ranges": "bytes",
			Etag: object.httpEtag,
			"Cache-Control": cacheControl,
		}),
	})
}

/**
 * Serves one gzipped first-party Earth runtime `MWC1` regional mesh tile
 * (`/earth-runtime/v1/mwc1/:rev/:z/:x/:y.bin`) using domain-separated prefix HMAC verification
 * and failing closed on missing bindings, invalid origin, withdrawal, or absent catalog entries.
 */
export async function serveEarthRuntimeMWC1(c: Context<TileWorkerHono>): Promise<Response> {
	const checked = validateRuntimeOriginAndBindings(c)

	if ("rejection" in checked) return checked.rejection

	const token = c.req.header(REQUEST_TOKEN_HEADER)?.trim() ?? ""

	if (!token) {
		return runtimeError(401, "missing earth runtime request token")
	}

	const rev = c.req.param("rev") ?? ""
	const z = c.req.param("z") ?? ""
	const x = c.req.param("x") ?? ""
	const tile = c.req.param("tile") ?? ""

	if (!rev || !/^\d+$/u.test(z) || !/^\d+$/u.test(x) || !/^\d+\.bin$/u.test(tile)) {
		return runtimeError(400, "invalid earth runtime mwc1 tile path")
	}

	const prefix = mwc1PrefixForRevision(rev)

	const valid = await verifyPrefixRequestToken({
		secret: checked.secret,
		token,
		prefix,
		origin: checked.origin,
		maxAgeSeconds: checked.maxAgeSeconds,
	})

	if (!valid) {
		return runtimeError(403, "invalid or expired earth runtime prefix token")
	}

	const y = tile.slice(0, -4)
	const tileID = `${z}/${x}/${y}`
	const withdrawn = await loadWithdrawnIDs(checked.bucket, checked.env)

	if (withdrawn.has("*")) {
		return runtimeError(503, "earth runtime withdrawal list is unreadable")
	}

	if (isMWC1Withdrawn(withdrawn, rev, tileID)) {
		return runtimeError(410, `mwc1 tile "${rev}/${tileID}" has been withdrawn from earth runtime`)
	}

	const catalog = await loadRuntimeCatalog(checked.bucket)

	if (!catalog?.mwc1 || catalog.mwc1.rev !== rev) {
		return runtimeError(404, `mwc1 revision "${rev}" is not active in the earth runtime catalog`)
	}

	if (catalog.mwc1.tiles && !catalog.mwc1.tiles.includes(tileID)) {
		return runtimeError(404, `mwc1 tile "${tileID}" is not active in revision "${rev}"`)
	}

	const objectKey = `earth-runtime/v1/mwc1/${rev}/${z}/${x}/${tile}`
	const object = await checked.bucket.get(objectKey)

	if (!object?.body) {
		return runtimeError(404, "earth runtime mwc1 tile artifact not found")
	}

	const cacheControl =
		catalog.mwc1.cacheMode === "private-bounded" ? PRIVATE_BOUNDED_CACHE_CONTROL : NO_STORE_CACHE_CONTROL

	if (etagMatches(c.req.header("if-none-match"), object.httpEtag)) {
		return new Response(null, {
			status: 304,
			headers: runtimeHeaders({
				Etag: object.httpEtag,
				"Cache-Control": cacheControl,
			}),
		})
	}

	const rangeHeader = c.req.header("range")

	if (rangeHeader) {
		const parsedRange = parseSingleByteRange(rangeHeader, object.size)

		if (!parsedRange) {
			return new Response(null, {
				status: 416,
				headers: runtimeHeaders({
					"Content-Range": `bytes */${object.size}`,
					"Cache-Control": NO_STORE_CACHE_CONTROL,
				}),
			})
		}

		const fullBytes = new Uint8Array(await new Response(object.body).arrayBuffer())
		const slice = fullBytes.subarray(parsedRange.start, parsedRange.end + 1)

		return new Response(c.req.method === "HEAD" ? null : slice, {
			status: 206,
			encodeBody: "manual",
			headers: runtimeHeaders({
				"Content-Type": MWC1_CONTENT_TYPE,
				"Content-Encoding": "gzip",
				"Content-Range": `bytes ${parsedRange.start}-${parsedRange.end}/${object.size}`,
				"Content-Length": String(slice.byteLength),
				"Accept-Ranges": "bytes",
				Etag: object.httpEtag,
				"Cache-Control": cacheControl,
			}),
		})
	}

	return new Response(c.req.method === "HEAD" ? null : object.body, {
		status: 200,
		encodeBody: "manual",
		headers: runtimeHeaders({
			"Content-Type": MWC1_CONTENT_TYPE,
			"Content-Encoding": "gzip",
			"Content-Length": String(object.size),
			"Accept-Ranges": "bytes",
			Etag: object.httpEtag,
			"Cache-Control": cacheControl,
		}),
	})
}
