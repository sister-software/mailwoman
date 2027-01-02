// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Fastify plugin for Mailwoman's capability-filtered native API, OGC API surfaces,
 * local PMTiles serving, and the typed `fastify.mailwoman` decorator.
 *
 * Native JSON sugar routes register directly on Fastify with Zod validation
 * so `@fastify/swagger` and Fastify hooks stay idiomatic.
 * OGC API (`Common`, `Features`, `DGGS`, `Tiles`, `Processes`) and auxiliary routes
 * forward through an encapsulated Fetch-to-Fastify bridge to `createMailwomanAPI`.
 */

import { createMailwomanAPI } from "@mailwoman/api/app"
import { type APICapability, resolveCapabilities } from "@mailwoman/api/capabilities"
import type { MailwomanAPIEngine } from "@mailwoman/api/engine"
import { GeocodeAddressOperation } from "@mailwoman/api/operations/geocode/address"
import { ParseAddressOperation } from "@mailwoman/api/operations/parse/address"
import { ParseAddressQueryOperation } from "@mailwoman/api/operations/parse/address/query"
import { RetrieveHealthOperation } from "@mailwoman/api/operations/retrieve/health"
import { SearchPOIOperation } from "@mailwoman/api/operations/search-poi"
import { reportSupport } from "@mailwoman/api/support"
import type { decodeAsTuples } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { OutcomeRequestError } from "@mailwoman/core/resolver/outcome"
import { memoizeResettable } from "@mailwoman/sdk/async/memoize"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import type { FastifyPluginAsync } from "fastify"
import fp from "fastify-plugin"
import {
	hasZodFastifySchemaValidationErrors,
	serializerCompiler,
	validatorCompiler,
	type ZodTypeProvider,
} from "fastify-type-provider-zod"
import { createCapabilityEngine, type ServeEngine } from "mailwoman/engine/api"
import type { extractGeocodeResult } from "mailwoman/geocode"
import type { GeocodeRequestOptions } from "mailwoman/geocode/session"

import { bridgeToFetchApp } from "#bridge"
import type { InjectedPipeline, MailwomanDecorator, MailwomanFastifyOptions } from "#shared"
import { POINotConfiguredError } from "#shared"

interface PipelineHelpers {
	decodeAsTuples: typeof decodeAsTuples
	extractGeocodeResult: typeof extractGeocodeResult
}

async function loadHelpers(): Promise<PipelineHelpers> {
	const [{ decodeAsTuples }, { extractGeocodeResult }] = await Promise.all([
		import("@mailwoman/core/decoder"),
		import("mailwoman/geocode"),
	])

	return { decodeAsTuples, extractGeocodeResult }
}

interface ResolvedFastifyRuntime {
	readonly apiEngine: MailwomanAPIEngine
	readonly fetchApp: ReturnType<typeof createMailwomanAPI>
	readonly owned: ServeEngine | null
	readonly pipeline: InjectedPipeline | null
}

const { default: packageJSON } = await import("@mailwoman/fastify/package.json", {
	with: { type: "json" },
})

const pluginImpl: FastifyPluginAsync<MailwomanFastifyOptions> = async (fastify, opts) => {
	const localeHint = opts.locale ? { locale: opts.locale } : {}
	const prefix = opts.prefix ?? ""
	const poiEnabled = Boolean(opts.poiDatabasePath)
	const startedAt = Date.now()

	const capabilities = resolveCapabilities({
		capabilities: opts.enable,
		profile: opts.profile,
	})

	const capEnabled = (capability: APICapability): boolean => capabilities === null || capabilities.has(capability)

	const { decodeAsTuples, extractGeocodeResult } = await loadHelpers()
	let ownedServeEngine: ServeEngine | null = null

	const buildPipelineEngine = (pipeline: InjectedPipeline): MailwomanAPIEngine => ({
		parse: async (address, parseInit) => {
			const result = await pipeline(address, { inputMode: parseInit.inputMode, ...localeHint })

			return {
				input: address,
				components: decodeAsTuples(result.tree).map(([tag, value]) => ({ tag, value })),
				tree: result.tree,
				debug: null,
			}
		},
		geocode: async (address, init) => {
			const { tree } = await pipeline(address, {
				...localeHint,
				inputMode: init.inputMode,
				resolveOpts: {
					...(init.bias.length ? { bias: [...init.bias] } : {}),
					...(init.parent
						? { parentPlace: { id: init.parent.id, source: "caller", strength: init.parent.scope } }
						: {}),
				},
			})

			return {
				...extractGeocodeResult(address, tree),
				tree: init.includeTree ? tree : null,
			}
		},
	})

	const resolveRuntime = memoizeResettable(async (): Promise<ResolvedFastifyRuntime> => {
		if (opts.engine) {
			const fetchApp = createMailwomanAPI(opts.engine, {
				...(capabilities ? { capabilities } : {}),
				...(opts.ogc ? { ogc: opts.ogc } : {}),
				...(opts.tiles ? { tiles: { provider: opts.tiles } } : {}),
				...(opts.dataPolicy != null ? { dataPolicy: opts.dataPolicy } : {}),
			})

			return { apiEngine: opts.engine, fetchApp, owned: null, pipeline: opts.pipeline ?? null }
		}

		if (opts.pipeline) {
			const apiEngine = buildPipelineEngine(opts.pipeline)

			const fetchApp = createMailwomanAPI(apiEngine, {
				...(capabilities ? { capabilities } : {}),
				...(opts.ogc ? { ogc: opts.ogc } : {}),
				...(opts.tiles ? { tiles: { provider: opts.tiles } } : {}),
				...(opts.dataPolicy != null ? { dataPolicy: opts.dataPolicy } : {}),
			})

			return { apiEngine, fetchApp, owned: null, pipeline: opts.pipeline }
		}

		const built = await createCapabilityEngine({
			lazy: true,
			countryScope: "none",
			...(capabilities ? { capabilities } : {}),
			...(opts.profile ? { profile: opts.profile } : {}),
			...(opts.dataRoot ? { dataRoot: opts.dataRoot } : {}),
			...(opts.tilesDir !== undefined ? { tilesDir: opts.tilesDir } : {}),
			...(opts.candidateDatabasePath ? { candidateDB: opts.candidateDatabasePath } : {}),
			...(opts.resolveDatabasePath ? { resolveDB: opts.resolveDatabasePath } : {}),
			...(opts.poiDatabasePath ? { poiDB: opts.poiDatabasePath } : {}),
			...(opts.locale ? { locale: opts.locale } : {}),
			...(opts.serveItems !== undefined ? { serveItems: opts.serveItems } : {}),
		})

		ownedServeEngine = built

		const tileProvider = opts.tiles ?? built.tiles

		const fetchApp = createMailwomanAPI(built.engine, {
			...(built.capabilities ? { capabilities: built.capabilities } : {}),
			...(built.ogc ? { ogc: { engine: built.ogc.engine, serveItems: Boolean(opts.serveItems) } } : {}),
			...(tileProvider ? { tiles: { provider: tileProvider } } : {}),
			...(opts.dataPolicy != null ? { dataPolicy: opts.dataPolicy } : {}),
		})

		return { apiEngine: built.engine, fetchApp, owned: built, pipeline: null }
	})

	fastify.addHook("onClose", async () => {
		const toClose = ownedServeEngine

		ownedServeEngine = null
		await toClose?.[Symbol.asyncDispose]()
	})

	const runGeocode = async (
		text: string,
		request: GeocodeRequestOptions = {}
	): Promise<{ result: GeocodeResult; tree: AddressTree | null }> => {
		const runtime = await resolveRuntime()

		if (runtime.pipeline) {
			const { tree } = await runtime.pipeline(text, {
				...localeHint,
				...(request.inputMode ? { inputMode: request.inputMode } : {}),
				resolveOpts: {
					...(request.bias?.length ? { bias: request.bias } : {}),
					...(request.parentPlace ? { parentPlace: request.parentPlace } : {}),
					...(request.defaultCountry
						? { defaultCountry: { country: request.defaultCountry, source: "caller" as const } }
						: {}),
				},
			})

			return { result: extractGeocodeResult(text, tree), tree }
		}

		if (!runtime.apiEngine.geocode) {
			throw new Error("Geocoding is disabled for the configured capability profile.")
		}

		try {
			const geocoded = await runtime.apiEngine.geocode(text, {
				inputMode: request.inputMode ?? "auto",
				bias: request.bias ?? [],
				parent: request.parentPlace
					? { id: request.parentPlace.id, scope: request.parentPlace.strength === "hard" ? "hard" : "soft" }
					: null,
				includeTree: true,
				...(request.outcomeHint != null ? { outcomeHint: request.outcomeHint } : {}),
				...(request.outcomeFilter ? { outcomeFilter: request.outcomeFilter } : {}),
			})

			return { result: geocoded, tree: geocoded.tree }
		} catch (error) {
			if (error instanceof Error && error.message === "geocoder not available" && runtime.apiEngine.parse) {
				const parsed = await runtime.apiEngine.parse(text, {
					inputMode: request.inputMode ?? "auto",
					debug: false,
				})

				return { result: extractGeocodeResult(text, parsed.tree), tree: parsed.tree }
			}

			throw error
		}
	}

	const mailwoman: MailwomanDecorator = {
		async parse(text, runOpts) {
			const runtime = await resolveRuntime()

			if (runtime.pipeline) {
				const result = await runtime.pipeline(text, { ...runOpts, ...localeHint })

				return {
					input: text,
					path: result.path,
					components: decodeAsTuples(result.tree).map(([tag, value]) => ({ tag, value })),
					tree: result.tree,
					debug: null,
				}
			}

			if (!runtime.apiEngine.parse) {
				throw new Error("Parsing is disabled for the configured capability profile.")
			}

			const parsed = await runtime.apiEngine.parse(text, {
				inputMode: runOpts?.inputMode ?? "auto",
				debug: false,
			})

			return { ...parsed, path: "full" }
		},

		async geocode(text, request) {
			return (await runGeocode(text, request)).result
		},

		async poi(text, runOpts) {
			if (!poiEnabled) throw new POINotConfiguredError()

			const runtime = await resolveRuntime()

			if (runtime.pipeline) {
				const result = await runtime.pipeline(text, { ...runOpts, ...localeHint })

				return result.poiIntent ?? { type: "not_poi_query" }
			}

			return { type: "not_poi_query" }
		},
	}

	fastify.decorate("mailwoman", mailwoman)

	// Register native Fastify routes dynamically from the active capability selection,
	// and bridge OGC / Tiles / Processes / auxiliary endpoints to `createMailwomanAPI`.
	fastify.register(
		(operations) => {
			const api = operations.withTypeProvider<ZodTypeProvider>()

			api.setValidatorCompiler(validatorCompiler)
			api.setSerializerCompiler(serializerCompiler)

			api.setErrorHandler((error, _request, reply) => {
				if (hasZodFastifySchemaValidationErrors(error)) {
					return reply.code(400).send({ error: "invalid request", detail: error.message })
				}

				throw error
			})

			const forwardToBridge = async (
				request: Parameters<typeof bridgeToFetchApp>[0],
				reply: Parameters<typeof bridgeToFetchApp>[1]
			) => {
				const runtime = await resolveRuntime()

				return bridgeToFetchApp(request, reply, prefix, (webReq) => runtime.fetchApp.fetch(webReq))
			}

			api.route({
				method: RetrieveHealthOperation.method,
				url: RetrieveHealthOperation.pathname,
				schema: RetrieveHealthOperation.schema,
				handler: () => ({
					status: "ok" as const,
					uptime_s: Math.round((Date.now() - startedAt) / 1000),
					version: packageJSON.version,
				}),
			})

			operations.get("/ready", forwardToBridge)

			if (capEnabled("parse")) {
				api.route({
					method: ParseAddressOperation.method,
					url: ParseAddressOperation.pathname,
					schema: ParseAddressOperation.schema,
					handler: async (request, reply) => {
						const address = request.body.address.trim()

						if (!address) return reply.code(400).send({ error: "address is required", detail: null })

						const { input, components, tree, debug } = await mailwoman.parse(address, {
							inputMode: request.body.input_mode,
						})

						return { input, components, tree, debug }
					},
				})

				api.route({
					method: ParseAddressQueryOperation.method,
					url: ParseAddressQueryOperation.pathname,
					schema: ParseAddressQueryOperation.schema,
					handler: async (request, reply) => {
						const address = request.query.address?.trim()

						if (!address) return reply.code(400).send({ error: "address is required", detail: null })

						const { input, components, tree, debug } = await mailwoman.parse(address, {
							inputMode: request.query.input_mode,
						})

						return { input, components, tree, debug }
					},
				})

				operations.post("/parse/batch", forwardToBridge)
			}

			if (capEnabled("format")) {
				operations.post("/format", forwardToBridge)
			}

			if (capEnabled("geocode")) {
				api.route({
					method: GeocodeAddressOperation.method,
					url: GeocodeAddressOperation.pathname,
					schema: GeocodeAddressOperation.schema,
					handler: async (request, reply) => {
						const { input_mode, bias, parent, include_tree, outcome_hint, outcome_filter } = request.body
						const address = request.body.address.trim()

						if (!address) return reply.code(400).send({ error: "address is required", detail: null })

						let run: Awaited<ReturnType<typeof runGeocode>>

						try {
							run = await runGeocode(address, {
								inputMode: input_mode,
								...(bias.length ? { bias: bias.map((point) => ({ ...point })) } : {}),
								...(parent ? { parentPlace: { id: parent.id, source: "caller", strength: parent.scope } } : {}),
								...(outcome_hint != null ? { outcomeHint: outcome_hint } : {}),
								...(outcome_filter ? { outcomeFilter: outcome_filter } : {}),
							})
						} catch (error) {
							if (error instanceof OutcomeRequestError) {
								return reply.code(400).send({ error: error.code, detail: error.message })
							}

							throw error
						}

						const { result: geocoded, tree } = run

						return {
							...geocoded,
							tree: include_tree ? tree : null,
							support: reportSupport(address, geocoded.countryCode),
						}
					},
				})

				operations.post("/standardize", forwardToBridge)
				operations.post("/batch", forwardToBridge)
			}

			if (capEnabled("reverse")) {
				operations.get("/reverse", forwardToBridge)
				operations.post("/reverse", forwardToBridge)
			}

			if (capEnabled("poi")) {
				api.route({
					method: SearchPOIOperation.method,
					url: SearchPOIOperation.pathname,
					schema: SearchPOIOperation.schema,
					handler: async (request, reply) => {
						if (!poiEnabled) {
							return reply.code(501).send({
								error: "poi search not configured",
								detail: `register @mailwoman/fastify with { poiDatabasePath } to enable POST ${SearchPOIOperation.pathname}`,
							})
						}

						const query = request.body.query.trim()

						if (!query) return reply.code(400).send({ error: "query is required", detail: null })

						return mailwoman.poi(query)
					},
				})
			}

			operations.get("/openapi.json", forwardToBridge)

			if (capEnabled("ogc") || capEnabled("tiles") || capEnabled("processes")) {
				operations.get("/", forwardToBridge)
				operations.get("/conformance", forwardToBridge)
				operations.get("/api", forwardToBridge)
				operations.get("/collections", forwardToBridge)
				operations.get("/collections/*", forwardToBridge)
				operations.get("/search", forwardToBridge)
				operations.get("/dggs/*", forwardToBridge)
				operations.get("/tileMatrixSets", forwardToBridge)
				operations.get("/tileMatrixSets/*", forwardToBridge)
				operations.get("/tiles", forwardToBridge)
				operations.get("/tiles/*", forwardToBridge)
				operations.get("/styles/*", forwardToBridge)
				operations.get("/processes", forwardToBridge)
				operations.get("/processes/*", forwardToBridge)
				operations.post("/processes/*", forwardToBridge)
			}
		},
		{ prefix }
	)
}

/**
 * Fastify plugin.
 *
 * Register with `fastify.register(mailwomanFastify, options)`.
 */
export const mailwomanFastify = fp(pluginImpl, { fastify: ">=5", name: "@mailwoman/fastify" })
