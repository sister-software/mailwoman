// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Policy-aware landmark catalog merger, scoped fetch request builder, failure-retry classifier,
 * and active landmark credit collector shared by Earth's 3D landmark layer and footer.
 *
 * Keeps public-redistribution landmarks and first-party `service-runtime` landmarks strictly
 * separated: runtime tokens are never sent to public or third-party origins, runtime entries
 * never silently collide with public IDs without `replacesPublicID`, withdrawal immediately
 * restores the fallback, and `service-runtime` credits never expose standalone GLB download links.
 */

import { REQUEST_TOKEN_HEADER } from "@mailwoman/api-kit/admission"
import { isPublicLandmark, isServiceRuntimeLandmark, type Landmark } from "@mailwoman/structures/landmarks"
import { AssetDistribution, EarthDeliveryCacheMode } from "@mailwoman/structures/types"

const DEFAULT_SOURCES_POLICY_URL = "https://earth.mailwoman.post/sources"
const RUNTIME_PREFIX = "/earth-runtime/v1/"
const RUNTIME_SESSION_PATH = "/earth-runtime/v1/session"
const RUNTIME_CATALOG_PATH = "/earth-runtime/v1/catalog.json"
const GLB_PATH_PATTERN = /\.glb(?:$|\?)/iu
const HTTP_NOT_FOUND = 404
const HTTP_GONE = 410
const DEFAULT_RENEWAL_LEAD_SECONDS = 15
const DEFAULT_MAX_RENEWALS_PER_WINDOW = 6
const DEFAULT_RENEWAL_WINDOW_MS = 60_000

/**
 * Short-lived token bundle returned by `POST /earth-runtime/v1/session`.
 *
 * Kept strictly in memory inside {@link EarthRuntimeSessionStore}.
 */
export interface EarthRuntimeSessionPayload {
	readonly version?: number
	readonly distribution?: string
	readonly catalogPath: string
	readonly catalogToken: string
	readonly assetTokens: Readonly<Record<string, string>>
	readonly prefixTokens?: Readonly<Record<string, string>>
	readonly issuedAt: number
	readonly expiresAt: number
	readonly ttlSeconds?: number
	readonly catalogRevision?: string | null
	readonly withdrawnIDs?: readonly string[]
}

/**
 * Options for {@link EarthRuntimeSessionStore}.
 */
export interface EarthRuntimeSessionStoreOptions {
	readonly runtimeOrigin: URL
	readonly fetchImpl?: typeof fetch
	readonly nowSeconds?: () => number
	readonly renewalLeadSeconds?: number
	readonly maxRenewalsPerWindow?: number
	readonly renewalWindowMs?: number
}

/**
 * In-memory first-party session and token manager for restricted `/earth-runtime/v1/*` delivery.
 *
 * Acquires short-lived, origin-and-path-bound HMAC tokens via `POST /earth-runtime/v1/session`,
 * fetches the active catalog from the same catalog URL with `x-mailwoman-token` and `no-store`,
 * deduplicates concurrent renewals, bounds renewal frequency so denied or expired states
 * never loop, and never writes credentials to persistent storage, URLs, or console logs.
 */
export class EarthRuntimeSessionStore {
	readonly #runtimeOrigin: URL
	readonly #fetchImpl: typeof fetch
	readonly #nowSeconds: () => number
	readonly #renewalLeadSeconds: number
	readonly #maxRenewalsPerWindow: number
	readonly #renewalWindowMs: number
	#session: EarthRuntimeSessionPayload | null = null
	#inFlightSession: Promise<EarthRuntimeSessionPayload | null> | null = null
	#renewalTimestampsMs: number[] = []
	#sessionCount = 0

	constructor(options: EarthRuntimeSessionStoreOptions) {
		this.#runtimeOrigin = new URL("/", options.runtimeOrigin)
		this.#fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
		this.#nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000))
		this.#renewalLeadSeconds = options.renewalLeadSeconds ?? DEFAULT_RENEWAL_LEAD_SECONDS
		this.#maxRenewalsPerWindow = options.maxRenewalsPerWindow ?? DEFAULT_MAX_RENEWALS_PER_WINDOW
		this.#renewalWindowMs = options.renewalWindowMs ?? DEFAULT_RENEWAL_WINDOW_MS
	}

	/**
	 * Admitted origin for this runtime client.
	 */
	get runtimeOrigin(): URL {
		return this.#runtimeOrigin
	}

	/**
	 * Total number of successful session issuances completed in this client instance.
	 */
	get sessionIssuanceCount(): number {
		return this.#sessionCount
	}

	/**
	 * Clears in-memory credentials without mutating persistent storage.
	 */
	clear(): void {
		this.#session = null
		this.#inFlightSession = null
	}

	#isExpiring(session: EarthRuntimeSessionPayload): boolean {
		const lead = Math.min(this.#renewalLeadSeconds, Math.max(1, Math.floor((session.expiresAt - session.issuedAt) / 3)))

		return this.#nowSeconds() + lead >= session.expiresAt
	}

	#canRenew(nowMs: number): boolean {
		const cutoff = nowMs - this.#renewalWindowMs
		this.#renewalTimestampsMs = this.#renewalTimestampsMs.filter((stamp) => stamp >= cutoff)

		return this.#renewalTimestampsMs.length < this.#maxRenewalsPerWindow
	}

	/**
	 * Acquires or renews a session bundle from `POST /earth-runtime/v1/session`,
	 * deduplicating concurrent callers and bounding renewal attempts per time window.
	 */
	async ensureSession(forceRefresh = false): Promise<EarthRuntimeSessionPayload | null> {
		if (!forceRefresh && this.#session && !this.#isExpiring(this.#session)) {
			return this.#session
		}

		if (this.#inFlightSession) {
			return this.#inFlightSession
		}

		const nowMs = this.#nowSeconds() * 1000

		if (!this.#canRenew(nowMs)) {
			return this.#session && this.#nowSeconds() < this.#session.expiresAt ? this.#session : null
		}

		this.#renewalTimestampsMs.push(nowMs)

		const sessionURL = new URL(RUNTIME_SESSION_PATH, this.#runtimeOrigin).href

		const requestPromise = this.#fetchImpl(sessionURL, {
			method: "POST",
			cache: "no-store",
			credentials: "omit",
		})
			.then(async (response) => {
				if (!response.ok) {
					this.#session = null

					return null
				}

				const payload = (await response.json()) as EarthRuntimeSessionPayload

				if (!payload?.catalogToken || typeof payload.assetTokens !== "object") {
					this.#session = null

					return null
				}

				this.#session = payload
				this.#sessionCount += 1

				return payload
			})
			.catch(() => {
				this.#session = null

				return null
			})
			.finally(() => {
				this.#inFlightSession = null
			})

		this.#inFlightSession = requestPromise

		return requestPromise
	}

	/**
	 * Fetches `/earth-runtime/v1/catalog.json` using an active or refreshed session token.
	 */
	async fetchCatalog(forceRefresh = false): Promise<EarthRuntimeCatalogResponse | null> {
		const session = await this.ensureSession(forceRefresh)

		if (!session) return null

		const catalogPath = session.catalogPath || RUNTIME_CATALOG_PATH
		const catalogURL = new URL(catalogPath, this.#runtimeOrigin)

		if (catalogURL.origin !== this.#runtimeOrigin.origin) {
			return null
		}

		const response = await this.#fetchImpl(catalogURL.href, {
			cache: "no-store",
			credentials: "omit",
			headers: {
				[REQUEST_TOKEN_HEADER]: session.catalogToken,
			},
		})

		if (!response.ok) return null

		return (await response.json()) as EarthRuntimeCatalogResponse
	}

	/**
	 * Returns the short-lived HMAC token scoped specifically to `pathname`,
	 * renewing the session once when nearing or past expiry.
	 */
	async getTokenForPath(pathname: string): Promise<string | null> {
		const session = await this.ensureSession(false)

		if (!session) return null

		return session.assetTokens[pathname] ?? null
	}

	/**
	 * Returns the short-lived domain-separated HMAC token scoped to `prefix`
	 * (which must start and end with `/`), renewing the session once when nearing or past expiry.
	 */
	async getTokenForPrefix(prefix: string): Promise<string | null> {
		if (prefix.length < 2 || !prefix.startsWith("/") || !prefix.endsWith("/")) {
			return null
		}

		const session = await this.ensureSession(false)

		if (!session?.prefixTokens) return null

		return session.prefixTokens[prefix] ?? null
	}
}

/**
 * Optional `MWC1` regional custom mesh tile configuration stored in the runtime catalog.
 */
export interface EarthRuntimeMWC1Config {
	readonly rev: string
	readonly zoom: number
	readonly cacheMode?: string
	readonly tiles?: readonly string[]
	readonly bounds: ReadonlyArray<readonly [number, number, number, number]>
	readonly basePath?: string
}

/**
 * JSON payload returned by `/earth-runtime/v1/catalog.json` or a local staging demo catalog.
 */
export interface EarthRuntimeCatalogResponse {
	readonly version?: number
	readonly distribution?: string
	readonly catalogRevision?: string
	readonly generatedAt?: string
	readonly landmarks: readonly Landmark[]
	readonly mwc1?: EarthRuntimeMWC1Config
	readonly withdrawnIDs?: readonly string[]
}

/**
 * Result of merging the committed public landmarks catalog with an optional active runtime catalog.
 */
export interface MergedLandmarkCatalog {
	readonly landmarks: readonly Landmark[]
	readonly activeRuntimeIDs: readonly string[]
	readonly replacedPublicIDs: readonly string[]
	readonly conflicts: readonly string[]
}

/**
 * Visible attribution entry surfaced in Earth's footer for one currently loaded landmark.
 */
export interface ActiveLandmarkCredit {
	readonly id: string
	readonly name: string
	readonly distribution: AssetDistribution
	readonly text: string
	readonly url: string
	readonly isServiceRuntime: boolean
}

/**
 * Resolved fetch URL and `RequestInit` for one landmark LOD artifact.
 */
export interface ResolvedLandmarkRequest {
	readonly url: string
	readonly init?: RequestInit
}

/**
 * Options for {@link resolveLandmarkFetchRequest}.
 */
export interface LandmarkFetchPolicyOptions {
	readonly publicTileOrigin: URL
	readonly runtimeBaseURL?: URL | null
	readonly getRuntimeToken?: (pathname: string) => Promise<string | null> | string | null
}

/**
 * Merges `publicLandmarks` with an optional active `service-runtime` catalog.
 *
 * - Falls back to public landmarks when `runtimeCatalog` is `null` or empty.
 * - Excludes any runtime landmark listed in `withdrawnIDs` or not marked `service-runtime`.
 * - Rejects conflicting duplicate IDs unless the runtime landmark explicitly
 *   declares `replacesPublicID` matching that public entry.
 */
export function mergeLandmarkCatalogs(
	publicLandmarks: readonly Landmark[],
	runtimeCatalog: EarthRuntimeCatalogResponse | null
): MergedLandmarkCatalog {
	const publicEntries = publicLandmarks.filter(isPublicLandmark)

	if (!runtimeCatalog?.landmarks?.length) {
		return {
			landmarks: publicEntries,
			activeRuntimeIDs: [],
			replacedPublicIDs: [],
			conflicts: [],
		}
	}

	const withdrawn = new Set(runtimeCatalog.withdrawnIDs)
	const publicByID = new Map(publicEntries.map((entry) => [entry.id, entry]))
	const acceptedRuntime: Landmark[] = []
	const seenRuntimeIDs = new Set<string>()
	const replacedPublicIDs = new Set<string>()
	const conflicts: string[] = []

	for (const candidate of runtimeCatalog.landmarks) {
		if (!isServiceRuntimeLandmark(candidate)) {
			conflicts.push(`runtime catalog entry "${candidate.id}" is not marked service-runtime`)

			continue
		}

		if (withdrawn.has(candidate.id)) {
			continue
		}

		if (seenRuntimeIDs.has(candidate.id)) {
			conflicts.push(`duplicate runtime catalog entry "${candidate.id}"`)

			continue
		}

		if (publicByID.has(candidate.id) && candidate.replacesPublicID !== candidate.id) {
			conflicts.push(
				`runtime catalog entry "${candidate.id}" collides with public landmark "${candidate.id}" without explicit replacesPublicID`
			)

			continue
		}

		if (candidate.replacesPublicID) {
			if (!publicByID.has(candidate.replacesPublicID)) {
				conflicts.push(
					`runtime catalog entry "${candidate.id}" declares replacesPublicID "${candidate.replacesPublicID}" which is not in the public catalog`
				)

				continue
			}

			replacedPublicIDs.add(candidate.replacesPublicID)
		}

		seenRuntimeIDs.add(candidate.id)
		acceptedRuntime.push(candidate)
	}

	const merged: Landmark[] = [...publicEntries.filter((entry) => !replacedPublicIDs.has(entry.id)), ...acceptedRuntime]

	return {
		landmarks: merged,
		activeRuntimeIDs: acceptedRuntime.map((entry) => entry.id),
		replacedPublicIDs: [...replacedPublicIDs],
		conflicts,
	}
}

function normalizeRuntimePath(path: string): string {
	const cleaned = path.replace(/^\/+/u, "")

	if (cleaned.startsWith("earth-runtime/")) {
		return `/${cleaned}`
	}

	return `${RUNTIME_PREFIX}${cleaned}`
}

/**
 * Resolves the exact fetch URL and request options for one landmark LOD while strictly scoping
 * runtime auth headers and `no-store` caching to the admitted `runtimeBaseURL` origin.
 *
 * Public landmarks never receive runtime tokens.
 * Restricted `service-runtime` landmarks fail closed if `runtimeBaseURL` is absent
 * or if `path` attempts to escape the runtime origin.
 */
export async function resolveLandmarkFetchRequest(
	landmark: Landmark,
	path: string,
	options: LandmarkFetchPolicyOptions
): Promise<ResolvedLandmarkRequest> {
	if (!isServiceRuntimeLandmark(landmark)) {
		const url = path.startsWith("/") ? path : new URL(path, options.publicTileOrigin).href

		return { url }
	}

	if (!options.runtimeBaseURL) {
		throw new Error(`${landmark.id}: service-runtime landmark requires an admitted runtimeBaseURL`)
	}

	if (/^[a-z][a-z0-9+.-]*:/iu.test(path) || path.startsWith("//")) {
		throw new Error(`${landmark.id}: refusing cross-origin service-runtime path "${path}"`)
	}

	const normalizedPath = normalizeRuntimePath(path)
	const resolved = new URL(normalizedPath, options.runtimeBaseURL)

	if (resolved.origin !== options.runtimeBaseURL.origin) {
		throw new Error(`${landmark.id}: resolved runtime URL escaped admitted origin ${options.runtimeBaseURL.origin}`)
	}

	const headers: Record<string, string> = {}

	if (options.getRuntimeToken) {
		const token = await options.getRuntimeToken(resolved.pathname)

		if (token) {
			headers[REQUEST_TOKEN_HEADER] = token
		}
	}

	const cache: RequestCache = landmark.cacheMode === EarthDeliveryCacheMode.PrivateBounded ? "default" : "no-store"

	return {
		url: resolved.href,
		init: {
			cache,
			credentials: "omit",
			...(Object.keys(headers).length ? { headers } : {}),
		},
	}
}

/**
 * Returns `true` when an HTTP failure status should suppress further retries for the
 * current catalog generation (permanent `404 Not Found` or `410 Gone` withdrawal).
 *
 * Transient auth/session/availability errors (`401`, `403`, `429`, `5xx`, network offline)
 * return `false` so refreshing credentials or reconnecting recovers without a page reload.
 */
export function shouldSuppressRetryAfterFailure(httpStatus: number | null): boolean {
	return httpStatus === HTTP_NOT_FOUND || httpStatus === HTTP_GONE
}

function sanitizeCreditURL(rawURL: string | undefined, isServiceRuntime: boolean): string {
	if (!rawURL) return DEFAULT_SOURCES_POLICY_URL

	try {
		const parsed = new URL(rawURL)

		if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
			return DEFAULT_SOURCES_POLICY_URL
		}

		// Service-runtime credits must never expose direct GLB download links or runtime asset paths.
		if (isServiceRuntime && (GLB_PATH_PATTERN.test(parsed.pathname) || parsed.pathname.includes("/earth-runtime/"))) {
			return DEFAULT_SOURCES_POLICY_URL
		}

		return parsed.href
	} catch {
		return DEFAULT_SOURCES_POLICY_URL
	}
}

const PUBLIC_LANDMARK_CATALOG_PATH = "landmarks/catalog.json"

/**
 * Fetches the public R2-hosted landmarks catalog and merges it over `fallback`.
 *
 * Accepts either a raw landmark array or a `{ landmarks }` envelope, filters strictly to
 * public-redistribution entries, and lets remote entries supersede seed entries by `id`.
 * Falls back cleanly to `fallback` on HTTP, network, or parse errors.
 */
export async function fetchPublicLandmarkCatalog(
	tileWorkerURL: URL,
	fallback: readonly Landmark[],
	fetchImpl: typeof fetch = fetch
): Promise<readonly Landmark[]> {
	try {
		const url = new URL(PUBLIC_LANDMARK_CATALOG_PATH, tileWorkerURL).href
		const response = await fetchImpl(url, { credentials: "omit" })

		if (!response.ok) return fallback

		const raw = (await response.json()) as unknown

		const entries = Array.isArray(raw)
			? raw
			: raw && typeof raw === "object" && "landmarks" in raw && Array.isArray(raw.landmarks)
				? raw.landmarks
				: null

		if (!entries?.length) return fallback

		const merged = new Map<string, Landmark>()

		for (const item of fallback) {
			if (isPublicLandmark(item)) {
				merged.set(item.id, item)
			}
		}

		let accepted = 0

		for (const item of entries) {
			if (!item || typeof item !== "object" || typeof (item as Landmark).id !== "string") continue
			const candidate = item as Landmark

			if (!isPublicLandmark(candidate)) continue

			merged.set(candidate.id, candidate)
			accepted += 1
		}

		if (!accepted) return fallback

		return [...merged.values()]
	} catch {
		return fallback
	}
}

/**
 * Builds deduplicated, accessible footer credit records for currently loaded landmarks.
 *
 * Restricted `service-runtime` landmarks emit their scoped runtime terms notice
 * without exposing standalone GLB download URLs.
 */
export function collectActiveLandmarkCredits(loaded: readonly Landmark[]): readonly ActiveLandmarkCredit[] {
	const seen = new Set<string>()
	const credits: ActiveLandmarkCredit[] = []

	for (const landmark of loaded) {
		if (seen.has(landmark.id)) continue
		seen.add(landmark.id)

		const runtimeOnly = isServiceRuntimeLandmark(landmark)
		const distribution = landmark.distribution ?? AssetDistribution.PublicRedistribution

		const text =
			landmark.credit?.text ??
			(runtimeOnly ? `${landmark.name} (Mailwoman Earth runtime only)` : `${landmark.name} 3D model`)

		const url = sanitizeCreditURL(landmark.credit?.url, runtimeOnly)

		credits.push({
			id: landmark.id,
			name: landmark.name,
			distribution,
			text,
			url,
			isServiceRuntime: runtimeOnly,
		})
	}

	return credits
}
