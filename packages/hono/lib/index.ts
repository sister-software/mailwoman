// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Node.js Hono adapter for Mailwoman.
 *
 * Mounts Mailwoman's capability-filtered native API, OGC API surfaces, and local PMTiles
 * inside any existing Hono application via `app.route("/geo", mailwomanHono({ ... }))`.
 *
 * Cloudflare Workers and other edge runtimes should mount `createMailwomanAPI` from
 * `@mailwoman/api/app` directly instead of this Node-only package.
 */

import { createMailwomanAPI, type MailwomanAPIOGCOptions } from "@mailwoman/api/app"
import { type APICapability, type APIProfile, resolveCapabilities } from "@mailwoman/api/capabilities"
import type { MailwomanAPIEngine } from "@mailwoman/api/engine"
import type { TileArchiveProvider } from "@mailwoman/api/tiles/source"
import { memoizeResettable } from "@mailwoman/sdk/async/memoize"
import { Hono } from "hono"
import { matchedRoutes, routePath as getRoutePath } from "hono/route"
import { createCapabilityEngine, type ServeEngine } from "mailwoman/engine/api"
import type { GeocodeSessionOptionsInput } from "mailwoman/geocode/options"

/**
 * Context variables attached by {@link mailwomanHono} so downstream middleware
 * and route handlers can read the active engine via `c.get("mailwoman")`.
 *
 * @public
 */
export interface MailwomanHonoVariables {
	mailwoman: MailwomanAPIEngine
}

/**
 * Options for {@link mailwomanHono}.
 *
 * @public
 */
export interface MailwomanHonoOptions {
	/**
	 * Explicit capabilities to expose (`parse`, `format`, `geocode`, `reverse`,
	 * `poi`, `tiles`, `ogc`, `processes`).
	 */
	enable?: Iterable<APICapability> | null
	/**
	 * Preset capability profile (`parse-only`, `geocoder`, `tiles-only`, `full`).
	 */
	profile?: APIProfile | null
	/**
	 * Optional pre-built engine (such as a test double).
	 * When supplied, skips lazy local engine construction.
	 */
	engine?: MailwomanAPIEngine
	/**
	 * Optional pre-built OGC options used with an injected `engine`.
	 */
	ogc?: MailwomanAPIOGCOptions
	/**
	 * Optional pre-built tile archive provider used with an injected `engine` or overriding `tilesDir`.
	 */
	tiles?: TileArchiveProvider
	/**
	 * Override the Mailwoman data root directory (defaults to `$MAILWOMAN_DATA_ROOT`).
	 */
	dataRoot?: string
	/**
	 * Optional directory of local `.pmtiles` archives served when `tiles` is enabled.
	 */
	tilesDir?: string | null
	/**
	 * Optional path to a candidate gazetteer database (`candidate.db`).
	 */
	candidateDatabasePath?: string | null
	/**
	 * Optional path to a Who's On First admin SQLite database.
	 */
	resolveDatabasePath?: string | null
	/**
	 * Optional path to a POI SQLite database.
	 */
	poiDatabasePath?: string | null
	/**
	 * Optional BCP-47 locale pinning model weights for lazy local engine creation.
	 */
	locale?: Intl.UnicodeBCP47LocaleIdentifier
	/**
	 * Optional country-scope mode (`"auto"`, `"locale"`, or `"none"`).
	 */
	countryScope?: GeocodeSessionOptionsInput["countryScope"]
	/**
	 * Opt-in flag enabling `/collections/{collectionId}/items` on the OGC surface.
	 */
	serveItems?: boolean
	/**
	 * Optional `MAILWOMAN_DATA_POLICY` expression enforced at the HTTP boundary.
	 */
	dataPolicy?: string | null
	/**
	 * Maximum row count accepted by `POST /batch` and `POST /parse/batch`.
	 */
	batchMax?: number
}

/**
 * Mountable Hono application returned by {@link mailwomanHono}, supporting `await using` disposal.
 *
 * @public
 */
export type MailwomanHonoApp = Hono<{ Variables: MailwomanHonoVariables }> & AsyncDisposable

interface ResolvedRuntime {
	readonly engine: MailwomanAPIEngine
	readonly inner: ReturnType<typeof createMailwomanAPI>
	readonly owned: ServeEngine | null
}

function stripRoutePrefix(pathname: string, routePath: string): string {
	const prefix = routePath.endsWith("/*") ? routePath.slice(0, -2) : routePath === "/" ? "" : routePath

	if (!prefix) return pathname

	if (pathname === prefix) return "/"

	if (pathname.startsWith(`${prefix}/`)) {
		return pathname.slice(prefix.length)
	}

	return pathname
}

/**
 * Creates a mountable Hono application backed by Mailwoman's capability-aware Node engine.
 *
 * The local engine boots lazily on the first request so mounting under `app.route("/geo", ...)`
 * adds zero startup delay and skips unused databases for disabled capabilities.
 *
 * @public
 */
export function mailwomanHono(options: MailwomanHonoOptions = {}): MailwomanHonoApp {
	const capabilities = resolveCapabilities({
		capabilities: options.enable,
		profile: options.profile,
	})

	let ownedServeEngine: ServeEngine | null = null

	const resolveRuntime = memoizeResettable(async (): Promise<ResolvedRuntime> => {
		if (options.engine) {
			const inner = createMailwomanAPI(options.engine, {
				...(capabilities ? { capabilities } : {}),
				...(options.ogc ? { ogc: options.ogc } : {}),
				...(options.tiles ? { tiles: { provider: options.tiles } } : {}),
				...(options.dataPolicy != null ? { dataPolicy: options.dataPolicy } : {}),
				...(options.batchMax != null ? { batchMax: options.batchMax } : {}),
			})

			return { engine: options.engine, inner, owned: null }
		}

		const built = await createCapabilityEngine({
			lazy: true,
			...(capabilities ? { capabilities } : {}),
			...(options.profile ? { profile: options.profile } : {}),
			...(options.dataRoot ? { dataRoot: options.dataRoot } : {}),
			...(options.tilesDir !== undefined ? { tilesDir: options.tilesDir } : {}),
			...(options.candidateDatabasePath ? { candidateDB: options.candidateDatabasePath } : {}),
			...(options.resolveDatabasePath ? { resolveDB: options.resolveDatabasePath } : {}),
			...(options.poiDatabasePath !== undefined ? { poiDB: options.poiDatabasePath } : {}),
			...(options.locale ? { locale: options.locale } : {}),
			...(options.countryScope !== undefined ? { countryScope: options.countryScope } : {}),
			...(options.serveItems !== undefined ? { serveItems: options.serveItems } : {}),
		})

		ownedServeEngine = built

		const tileProvider = options.tiles ?? built.tiles

		const inner = createMailwomanAPI(built.engine, {
			...(built.capabilities ? { capabilities: built.capabilities } : {}),
			...(built.ogc ? { ogc: { engine: built.ogc.engine, serveItems: Boolean(options.serveItems) } } : {}),
			...(tileProvider ? { tiles: { provider: tileProvider } } : {}),
			...(options.dataPolicy != null ? { dataPolicy: options.dataPolicy } : {}),
			...(options.batchMax != null ? { batchMax: options.batchMax } : {}),
		})

		return { engine: built.engine, inner, owned: built }
	})

	const app = new Hono<{ Variables: MailwomanHonoVariables }>()

	app.use("*", async (c, next) => {
		const runtime = await resolveRuntime()

		c.set("mailwoman", runtime.engine)

		if (matchedRoutes(c).length > 1) {
			await next()

			return
		}

		const incoming = new URL(c.req.url)
		const innerPath = stripRoutePrefix(incoming.pathname, getRoutePath(c))
		const routed = new URL(innerPath + incoming.search, incoming.origin)
		const forwarded = new Request(routed, c.req.raw)

		return runtime.inner.fetch(forwarded)
	})

	const disposableApp = Object.assign(app, {
		[Symbol.asyncDispose]: async () => {
			const toClose = ownedServeEngine

			ownedServeEngine = null
			await toClose?.[Symbol.asyncDispose]()
		},
	})

	return disposableApp
}
