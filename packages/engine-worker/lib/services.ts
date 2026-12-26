// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Engine Worker services backed by `async-init` registries.
 *
 * The release pipeline loads on the first parse request and stays cached.
 * Failed loads are forgotten so the next request retries.
 *
 * The correction ranker loads per request behind a pure-data isolate cache.
 * No `GAZETTEER` RPC promise crosses requests in `workerd`.
 */

import type { R2Bucket } from "@cloudflare/workers-types"
import type { CorrectionRankerQuery, CorrectionRankerResponse } from "@mailwoman/gazetteer-worker/correction-ranker"
import {
	validateLearnedRankerArtifact,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { createToken, ServiceRegistry, type ServiceToken } from "async-init"

import type { ReleasePipeline } from "#engine"
import { loadDefaultReleasePipeline } from "#release-pipeline"

/**
 * RPC surface reading a published `correction-ranker.json` artifact via `mailwoman-gazetteer`.
 */
interface EngineCorrectionRankerLookup {
	read(query?: CorrectionRankerQuery): Promise<CorrectionRankerResponse | null>
}

interface CachedCorrectionRankerEntry {
	readonly artifact: LearnedCandidateRankerArtifact
	readonly sha256: string
	readonly key: string
}

/**
 * Pure-data isolate cache storing validated rankers without request-scoped RPC promises.
 */
interface IsolateCorrectionRankerCache {
	readonly entries: Map<string, CachedCorrectionRankerEntry>
}

function createIsolateCorrectionRankerCache(): IsolateCorrectionRankerCache {
	return { entries: new Map() }
}

const isolateCorrectionRankerCache = createIsolateCorrectionRankerCache()

/**
 * Returns the isolate's pure-data cache for validated correction ranker artifacts.
 */
export function engineCorrectionRankerCache(): IsolateCorrectionRankerCache {
	return isolateCorrectionRankerCache
}

/**
 * The token of the loaded parse stack of the default release.
 */
export const ReleasePipelineService: ServiceToken<ReleasePipeline> = createToken("release-pipeline")

/**
 * The token of the lazily loaded calibrated GBDT correction ranker artifact.
 */
export const CorrectionRankerService: ServiceToken<LearnedCandidateRankerArtifact | null> =
	createToken("correction-ranker")

/**
 * Defines the Worker's isolate-scoped pipeline service on a new registry.
 */
export function createEngineScope(publicBucket?: R2Bucket): ServiceRegistry {
	const scope = new ServiceRegistry()

	scope.define(ReleasePipelineService, { build: () => loadDefaultReleasePipeline(publicBucket) })

	return scope
}

let isolateScope: ServiceRegistry | null = null

/**
 * The isolate's registry, created on the first request.
 */
export function engineScope(publicBucket?: R2Bucket): ServiceRegistry {
	return (isolateScope ??= createEngineScope(publicBucket))
}

/**
 * Options for {@link createCorrectionRankerLoader}.
 */
interface CorrectionRankerLoaderOptions {
	readonly cache?: IsolateCorrectionRankerCache
	readonly fallbackLocale?: string
	readonly fallbackVersion?: string
}

function rankerCacheKey(query: CorrectionRankerQuery): string {
	return [
		query.locale?.trim().toLowerCase() ?? "",
		query.version?.trim() ?? "",
		query.fallbackLocale?.trim().toLowerCase() ?? "",
		query.fallbackVersion?.trim() ?? "",
		query.expectedSHA256?.trim().toLowerCase() ?? "",
	].join("|")
}

/**
 * Creates a request-scoped lazy ranker loader backed by `async-init` and an isolate cache.
 *
 * Triggered only on non-exact fallback misses, so exact matches run zero RPCs.
 * Failed RPCs or schema mismatches are forgotten by `async-init` and retried later.
 */
export function createCorrectionRankerLoader(
	lookup: EngineCorrectionRankerLookup,
	options: CorrectionRankerLoaderOptions = {}
): (query?: CorrectionRankerQuery) => Promise<LearnedCandidateRankerArtifact | null> {
	const cache = options.cache ?? engineCorrectionRankerCache()
	let requestScope: ServiceRegistry | null = null
	let boundQueryKey: string | null = null

	return async (query: CorrectionRankerQuery = {}): Promise<LearnedCandidateRankerArtifact | null> => {
		const resolvedQuery: CorrectionRankerQuery = {
			...(query.locale ? { locale: query.locale } : {}),
			...(query.version ? { version: query.version } : {}),
			...((query.fallbackLocale ?? options.fallbackLocale)
				? { fallbackLocale: query.fallbackLocale ?? options.fallbackLocale }
				: {}),
			...((query.fallbackVersion ?? options.fallbackVersion)
				? { fallbackVersion: query.fallbackVersion ?? options.fallbackVersion }
				: {}),
			...(query.expectedSHA256 ? { expectedSHA256: query.expectedSHA256 } : {}),
		}

		const cacheKey = rankerCacheKey(resolvedQuery)
		const cached = cache.entries.get(cacheKey)

		if (cached != null) {
			return cached.artifact
		}

		if (requestScope == null || boundQueryKey !== cacheKey) {
			boundQueryKey = cacheKey
			requestScope = new ServiceRegistry()

			requestScope.define(CorrectionRankerService, {
				build: async () => {
					const response = await lookup.read(resolvedQuery)

					if (response == null) return null

					if (
						resolvedQuery.expectedSHA256 &&
						response.sha256.trim().toLowerCase() !== resolvedQuery.expectedSHA256.trim().toLowerCase()
					) {
						throw new Error(
							`Correction ranker SHA-256 mismatch: expected ${resolvedQuery.expectedSHA256}, got ${response.sha256}`
						)
					}

					const artifact = validateLearnedRankerArtifact(response.artifact)

					cache.entries.set(cacheKey, {
						artifact,
						sha256: response.sha256,
						key: response.key,
					})

					return artifact
				},
			})
		}

		return requestScope.resolve(CorrectionRankerService)
	}
}
