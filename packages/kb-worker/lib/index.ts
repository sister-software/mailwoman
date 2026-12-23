// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Cloudflare Worker entrypoint for `kb.mailwoman.post`.
 *
 * Shares a pure-data chunk cache across isolate requests while opening every R2
 * read against the active request's `env.KB_BUCKET`.
 */

import type { ExecutionContext, R2Bucket, RateLimit } from "@cloudflare/workers-types"

import { createKBWorkerApp, type KBSearchBackend } from "#app"
import { openKBIndex } from "#r2"
import { KBIndexCache, kbIndexKey, type KBLocale } from "#r2/cache"
import { searchKnowledgeBase } from "#search"

/**
 * Cloudflare Worker bindings declared in `wrangler.toml`.
 */
export interface KBWorkerEnv {
	KB_BUCKET: R2Bucket
	LIMITER?: RateLimit
}

const isolateCache = new KBIndexCache()

function defaultEdgeCache(): Cache | null {
	const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches

	return cacheStorage?.default ?? null
}

function createR2Backend(bucket: R2Bucket): KBSearchBackend {
	return {
		async search(locale: KBLocale, query: string, limit: number) {
			await using index = await openKBIndex(bucket, locale, isolateCache)

			return await searchKnowledgeBase(index, query, limit)
		},
		async hasDefaultIndex(): Promise<boolean> {
			const head = await bucket.head(kbIndexKey("en"))

			return head !== null
		},
	}
}

export default {
	async fetch(request: Request, env: KBWorkerEnv, ctx: ExecutionContext): Promise<Response> {
		const app = createKBWorkerApp(createR2Backend(env.KB_BUCKET), {
			limiter: env.LIMITER,
			edgeCache: defaultEdgeCache(),
			waitUntil: (promise) => ctx.waitUntil(promise),
		})

		return app.fetch(request, env, ctx)
	},
}
