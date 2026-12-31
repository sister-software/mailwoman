// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AnalyticsEngineDataset, ExportedHandler } from "@cloudflare/workers-types"
import type { RequestLimiter } from "@mailwoman/api-kit/admission"
import { parseAPIProfile, parseCapabilityList } from "@mailwoman/api/capabilities"

import { createAPIWorkerApp, createOriginBackend, type APIBackend } from "#app"

interface APIWorkerEnv {
	/**
	 * A service binding to the engine.
	 *
	 * Takes precedence over {@link APIWorkerEnv.ENGINE_ORIGIN}.
	 */
	API_BACKEND?: APIBackend
	/**
	 * The HTTP origin of a `mailwoman serve` host, such as `http://127.0.0.1:9895` under `wrangler dev`.
	 */
	ENGINE_ORIGIN?: string
	/**
	 * Optional service binding to `tile-worker` for single-entrypoint `wrangler dev` dispatch.
	 */
	TILES_BACKEND?: APIBackend
	/**
	 * Optional service binding to `gazetteer-worker` for single-entrypoint
	 * `wrangler dev` `/collections/{id}/items` dispatch.
	 */
	GAZETTEER_BACKEND?: APIBackend
	/**
	 * The per-client request budget, the `[[ratelimits]]` binding in `wrangler.toml`.
	 */
	LIMITER?: RequestLimiter
	/**
	 * Optional Workers Analytics Engine dataset for request telemetry without raw address text.
	 */
	ANALYTICS?: AnalyticsEngineDataset
	/**
	 * Optional HMAC-SHA256 secret requiring signed `x-mailwoman-token` headers.
	 */
	REQUEST_SIGNING_SECRET?: string
	/**
	 * Optional comma-separated list of allowed browser origins (or `*`).
	 */
	MAILWOMAN_ALLOWED_ORIGINS?: string
	/**
	 * Set `"true"` to admit non-browser requests with no `Origin` header (such as `curl` and backend SDKs).
	 */
	MAILWOMAN_ALLOW_NON_BROWSER?: string
	/**
	 * Optional static API key required via `x-api-key` or `Authorization: Bearer <key>`.
	 */
	MAILWOMAN_API_KEY?: string
	/**
	 * Optional capability profile (`parse-only`, `geocoder`, `tiles-only`, `full`)
	 * advertised on discovery routes.
	 */
	MAILWOMAN_PROFILE?: string
	/**
	 * Optional comma-separated capabilities advertised on discovery routes.
	 */
	MAILWOMAN_ENABLE?: string
}

const LIMIT_PERIOD_SECONDS = 60

function backendFor(env: APIWorkerEnv): APIBackend | null {
	if (env.API_BACKEND) return env.API_BACKEND

	if (env.ENGINE_ORIGIN) return createOriginBackend(new URL(env.ENGINE_ORIGIN))

	return null
}

function isTruthyFlag(value?: string): boolean {
	return value?.trim().toLowerCase() === "true" || value?.trim() === "1"
}

const handler: ExportedHandler<APIWorkerEnv> = {
	fetch(request, env, ctx) {
		const backend = backendFor(env)

		if (!backend) {
			return Response.json({ error: "backend binding unavailable" }, { status: 503 })
		}

		const capabilities = env.MAILWOMAN_ENABLE ? parseCapabilityList(env.MAILWOMAN_ENABLE) : undefined
		const profile = env.MAILWOMAN_PROFILE ? parseAPIProfile(env.MAILWOMAN_PROFILE) : undefined

		return createAPIWorkerApp(backend, {
			...(env.LIMITER ? { limiter: env.LIMITER } : {}),
			limitPeriodSeconds: LIMIT_PERIOD_SECONDS,
			...(env.ANALYTICS ? { analytics: env.ANALYTICS, waitUntil: (task) => ctx.waitUntil(task) } : {}),
			...(env.REQUEST_SIGNING_SECRET ? { requestSigningSecret: env.REQUEST_SIGNING_SECRET } : {}),
			...(env.MAILWOMAN_ALLOWED_ORIGINS != null ? { allowedOrigins: env.MAILWOMAN_ALLOWED_ORIGINS } : {}),
			allowNonBrowser: isTruthyFlag(env.MAILWOMAN_ALLOW_NON_BROWSER),
			...(env.MAILWOMAN_API_KEY ? { apiKey: env.MAILWOMAN_API_KEY } : {}),
			...(capabilities ? { capabilities } : {}),
			...(profile ? { profile } : {}),
			...(env.TILES_BACKEND ? { tilesBackend: env.TILES_BACKEND } : {}),
			...(env.GAZETTEER_BACKEND ? { gazetteerBackend: env.GAZETTEER_BACKEND } : {}),
		}).fetch(request)
	},
}

export default handler
