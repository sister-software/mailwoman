// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 *   The layer products' acquisition clients share this paced, disk-cached client factory.
 *
 *   It provides courtesy pacing and bounded retries.
 *   It also stores response cache entries under the data root.
 *
 *   The `@mailwoman/core/api` barrel doesn't export this factory because it reaches `#api/disk-storage`.
 *   That module imports `node:fs/promises`.
 *
 *   The barrel serves a browser bundle.
 *   Import the factory from the `@mailwoman/core/api/paced-client` subpath.
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import type { ClockLike } from "@mailwoman/sdk/async/clock"

import type { APIClient, APIClientConfig } from "#APIClient"
import { buildDiskStorage } from "#disk-storage"

/**
 * The options every paced-cached client factory accepts.
 */
export interface CreatePacedCachedClientOptions {
	clock?: ClockLike
	cacheDirectory?: string
	minRequestIntervalMs?: number
}

/**
 * The product's own side of the configuration.
 */
export interface PacedCachedClientProduct {
	displayName: string
	/**
	 * The product's courtesy-pacing default, in milliseconds between requests.
	 */
	minRequestIntervalMs: number
	/**
	 * How long a cached response stays fresh — chosen against the product's own cadence,
	 * so it lives with the product.
	 */
	cacheTTLMs: number
	/**
	 * Data-root segments of the default on-disk cache directory.
	 */
	cacheDirectory: readonly string[]
}

/**
 * Build one acquisition client with the disk cache and pacing its package's acquisition path expects.
 */
export function createPacedCachedClient<Client extends APIClient>(
	ctor: new (config: APIClientConfig) => Client,
	product: PacedCachedClientProduct,
	options: CreatePacedCachedClientOptions = {}
): Client {
	return new ctor({
		displayName: product.displayName,
		minRequestIntervalMs: options.minRequestIntervalMs ?? product.minRequestIntervalMs,
		retry: true,
		...(options.clock ? { clock: options.clock } : {}),
		caching: {
			ttl: product.cacheTTLMs,
			storage: buildDiskStorage({
				directory: options.cacheDirectory ?? dataRootPath(...product.cacheDirectory),
			}),
		},
	})
}
