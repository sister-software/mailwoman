// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `createCapabilityEngine` builds the shared Node API stack for `mailwoman serve`,
 * container images, and framework plugins (`@mailwoman/hono`, `@mailwoman/fastify`).
 *
 * Omitted `capabilities` and `profile` preserve degraded-boot `501` and `503` responses.
 *
 * Explicit capabilities skip unused databases so startup preflight succeeds without a data directory.
 */

import type { APICapability, APIProfile, MailwomanAPIEngine } from "@mailwoman/api"
import { recordTimed } from "@mailwoman/api-kit"
import { resolveCapabilities } from "@mailwoman/api/capabilities"
import type { EngineBatchRow } from "@mailwoman/api/operations/geocode/batch"
import type { ParseBatchRow } from "@mailwoman/api/operations/parse/batch"
import { decodeAsTuples, decodeAsXML } from "@mailwoman/core"
import { walkNodes } from "@mailwoman/core/decoder"
import type { ResolveOpts } from "@mailwoman/core/resolver"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { type PathBuilder, type PathBuilderLike, resolvePathBuilder } from "path-ts"

import { readReleaseManifest } from "#data/catalog/release"
import { buildCapabilityReadiness, buildHealthData } from "#engine/api/readiness"
import { createServeOGC, createStatelessOGCEngine, type ServeOGC } from "#engine/ogc"
import { buildNoGazetteerMessage } from "#engine/resolver-backend"
import { createServeReverseHandler, openServeReverseGeocoder } from "#engine/reverse"
import { NodeFileTileSource } from "#engine/tiles"
import { $public } from "#env"
import { deriveGeocodeRegister } from "#geocode/core"
import {
	createGeocodeSessionOptions,
	type GeocodeSessionOptions,
	type GeocodeSessionOptionsInput,
} from "#geocode/options"
import {
	buildStandardizedProjection,
	buildTreeFromComponents,
	renderComponentInput,
} from "#geocode/result/standardized"
import { createGeocodeProcessScope, createGeocodeSession } from "#geocode/session"
import { GeocodeSessionSlot } from "#geocode/session/slot"
import { ClassifierService } from "#services/classifier"
import { createForkEntityProbeLayer, forkEntityProbe, NODE_LAYER_CONTRIBUTIONS } from "#services/entry/node"

function resolveDataRootBuilder(dataRoot?: PathBuilderLike): PathBuilder {
	return dataRoot != null ? resolvePathBuilder(dataRoot) : dataRootPath()
}

/**
 * A boot preflight message that a stranger's first `mailwoman serve` reads:
 * it reports exactly what data is missing and the one command that fixes it.
 */
function buildPreflightMessage(dataRoot: PathBuilder): string {
	return buildNoGazetteerMessage({
		dataRoot,
		docsPath: "/docs/reference/data-and-locales",
	})
}

function collectStreetTier(
	node: AddressTree["roots"][number]
): Array<"address_point" | "interpolated" | "street" | "admin"> {
	const out: Array<"address_point" | "interpolated" | "street" | "admin"> = []

	for (const n of walkNodes([node])) {
		if (n.tag !== "street") continue
		const tier = n.metadata?.["resolution_tier"]

		if (tier === "address_point" || tier === "interpolated" || tier === "street") {
			out.push(tier)
		}
	}

	return out
}

/**
 * {@link createCapabilityEngine} and {@link createServeEngine}'s return value.
 *
 * Its async disposal waits for in-flight requests, closes the geocode session, and releases the classifier.
 */
export interface ServeEngine extends AsyncDisposable {
	engine: MailwomanAPIEngine

	/**
	 * Live OGC API surface backed by the same geocode session slot, or `null` when OGC is disabled.
	 */
	ogc: ServeOGC | null

	/**
	 * Local PMTiles archive provider opened from `tilesDir`, or `null` when tiles are not configured.
	 */
	tiles: NodeFileTileSource | null

	/**
	 * Active capability selection (`null` in degraded-boot compatibility mode).
	 */
	capabilities: ReadonlySet<APICapability> | null

	/**
	 * The options every session of this engine builds from, a failed preflight included.
	 */
	sessionOptions: GeocodeSessionOptions
	/**
	 * Non-fatal boot notices (such as missing neural weights disabling `/parse`).
	 *
	 * Returned to the server entrypoint so it reports them once instead of per worker.
	 */
	warnings: readonly string[]
	preflight: { ok: true } | { ok: false; message: string }
}

/**
 * Options for {@link createCapabilityEngine}.
 */
export interface CapabilityEngineOptions extends Omit<GeocodeSessionOptionsInput, "profile"> {
	/**
	 * Explicit capability set to activate.
	 *
	 * When both `capabilities` and `profile` are omitted, degraded-boot compatibility mode runs.
	 */
	capabilities?: Iterable<APICapability> | null
	/**
	 * Preset capability profile (`parse-only`, `geocoder`, `tiles-only`, `full`).
	 */
	profile?: APIProfile | null
	/**
	 * Defer opening the classifier, gazetteer, and reverse databases until the first request.
	 *
	 * @defaultValue `false`
	 */
	lazy?: boolean
	/**
	 * Explicit path to a POI SQLite database for venue matching and the OGC `venues` collection.
	 */
	poiDB?: string | null
	/**
	 * Optional directory of local `.pmtiles` archives (wired by the tiles capability).
	 */
	tilesDir?: string | null
	/**
	 * Serve `/collections/{collectionId}/items` on the OGC API surface
	 * when `MAILWOMAN_DATA_POLICY` permits it.
	 *
	 * @defaultValue `false`
	 */
	serveItems?: boolean
}

/**
 * The session options a server may state on top of the library defaults.
 */
export type ServeSessionOptionsInput = Omit<GeocodeSessionOptionsInput, "dataRoot" | "profile"> & {
	/**
	 * Serve `/collections/{collectionId}/items` on the OGC API surface
	 * when `MAILWOMAN_DATA_POLICY` permits it.
	 *
	 * @defaultValue `false`
	 */
	serveItems?: boolean
	/**
	 * Explicit path to a POI SQLite database for venue matching and the OGC `venues` collection.
	 */
	poiDB?: string | null
	/**
	 * Explicit capability set to activate.
	 */
	capabilities?: Iterable<APICapability> | null
	/**
	 * Preset capability profile (`parse-only`, `geocoder`, `tiles-only`, `full`).
	 */
	profile?: APIProfile | null
	/**
	 * Optional directory of local `.pmtiles` archives.
	 */
	tilesDir?: string | null
}

async function buildEagerCapabilityEngine(stated: CapabilityEngineOptions): Promise<ServeEngine> {
	const {
		capabilities: rawCapabilities = null,
		profile = null,
		lazy: _lazy,
		serveItems: rawServeItems = false,
		poiDB = null,
		tilesDir = null,
		dataRoot: rawDataRoot,
		...sessionInput
	} = stated

	const resolvedCapabilities = resolveCapabilities({ capabilities: rawCapabilities, profile })

	const wants = (capability: APICapability): boolean =>
		resolvedCapabilities === null || resolvedCapabilities.has(capability)

	const serveItems = rawServeItems === true || resolvedCapabilities?.has("ogc:items") === true
	const dataRoot = resolveDataRootBuilder(rawDataRoot)

	const options = createGeocodeSessionOptions({
		...sessionInput,
		dataRoot,
	})

	const effectivePOIDB = wants("poi") ? poiDB : null

	if (effectivePOIDB && !(await pathExists(effectivePOIDB))) {
		throw new CommandError(`--poi-db not found: ${effectivePOIDB}`)
	}

	const health: MailwomanAPIEngine["health"] = () => buildHealthData(dataRoot)
	const needsClassifier = wants("parse") || wants("geocode")
	const needsGeocode = wants("geocode")
	const needsReverse = wants("reverse")
	const needsOGC = wants("ogc")
	const needsTiles = wants("tiles")
	const effectiveTilesDir = needsTiles ? (tilesDir ?? $public.MAILWOMAN_TILES_DIR ?? null) : null

	if (tilesDir && needsTiles && !(await pathExists(tilesDir))) {
		throw new CommandError(`--tiles-dir not found: ${tilesDir}`)
	}

	const tilesSource =
		effectiveTilesDir && (await pathExists(effectiveTilesDir))
			? await NodeFileTileSource.openDirectory(effectiveTilesDir)
			: null

	const hasTiles = tilesSource != null

	// Skip opening classifier and database handles when no active capability needs them.
	if (!needsClassifier && !needsGeocode && !needsReverse) {
		const statelessOGC: ServeOGC | null = needsOGC
			? {
					engine: createStatelessOGCEngine(),
					serveItems: false,
					bannerLines: ["  ogc: stateless mode (collections + dggs)"],
					[Symbol.dispose]: () => {},
				}
			: null

		const readiness = buildCapabilityReadiness({
			capabilities: resolvedCapabilities,
			hasParse: false,
			hasGeocode: false,
			hasReverse: false,
			hasPOI: false,
			hasTiles,
			hasOGC: statelessOGC != null,
			dataRoot,
		})

		return {
			engine: { health, readiness },
			ogc: statelessOGC,
			tiles: tilesSource,
			capabilities: resolvedCapabilities,
			sessionOptions: options,
			warnings: [],
			preflight: { ok: true },
			[Symbol.asyncDispose]: async () => {
				statelessOGC?.[Symbol.dispose]()
				await tilesSource?.[Symbol.asyncDispose]()
			},
		}
	}

	const processScope = createGeocodeProcessScope(options)

	const sessionLayers = effectivePOIDB
		? NODE_LAYER_CONTRIBUTIONS.map((layer) =>
				layer === forkEntityProbe ? createForkEntityProbeLayer({ forkEntity: true, poiDB: effectivePOIDB }) : layer
			)
		: undefined

	let reverseGeocoder = needsReverse ? await openServeReverseGeocoder(processScope, options.dataRoot) : null

	const reverse: MailwomanAPIEngine["reverse"] = reverseGeocoder
		? createServeReverseHandler(() => reverseGeocoder!)
		: undefined

	const disposeProcessScope = async () => {
		reverseGeocoder?.[Symbol.dispose]()
		reverseGeocoder = null
		await processScope[Symbol.asyncDispose]()
	}

	let parse: MailwomanAPIEngine["parse"]
	let parseBatch: MailwomanAPIEngine["parseBatch"]

	if (needsClassifier) {
		try {
			const classifier = (await processScope.resolve(ClassifierService)).primary

			parse = async (address, opts) => {
				const inputMode = opts.inputMode === "auto" ? deriveGeocodeRegister(address) : opts.inputMode
				const tree = await classifier.parse(address, { postcodeRepair: true, inputMode })

				return {
					input: address,
					components: decodeAsTuples(tree).map(([tag, value]) => ({ tag, value })),
					tree,
					debug: opts.debug ? decodeAsXML(tree) : null,
				}
			}

			parseBatch = async (addresses, opts) => {
				const results: ParseBatchRow[] = []

				for (const address of addresses) {
					const input = address.trim()

					if (!input) {
						results.push({ input, error: "address is required" })

						continue
					}

					try {
						results.push(await parse!(input, opts))
					} catch (error) {
						results.push({ input, error: error instanceof Error ? error.message : String(error) })
					}
				}

				return { results }
			}
		} catch {
			const readiness = buildCapabilityReadiness({
				capabilities: resolvedCapabilities,
				hasParse: false,
				hasGeocode: false,
				hasReverse: reverse != null,
				hasPOI: false,
				hasTiles,
				hasOGC: false,
				dataRoot,
			})

			return {
				engine: { ...(reverse ? { reverse } : {}), health, readiness },
				ogc: null,
				tiles: tilesSource,
				capabilities: resolvedCapabilities,
				sessionOptions: options,
				warnings: ["Neural weights not found; /parse is disabled (501)."],
				preflight: { ok: false, message: buildPreflightMessage(dataRoot) },
				[Symbol.asyncDispose]: async () => {
					await tilesSource?.[Symbol.asyncDispose]()
					await disposeProcessScope()
				},
			}
		}
	}

	// Parse-only or reverse-only mode without geocode skips candidate.db and passes preflight.
	if (!needsGeocode) {
		const statelessOGC: ServeOGC | null = needsOGC
			? {
					engine: createStatelessOGCEngine(),
					serveItems: false,
					bannerLines: ["  ogc: stateless mode (collections + dggs)"],
					[Symbol.dispose]: () => {},
				}
			: null

		const readiness = buildCapabilityReadiness({
			capabilities: resolvedCapabilities,
			hasParse: parse != null,
			hasGeocode: false,
			hasReverse: reverse != null,
			hasPOI: false,
			hasTiles,
			hasOGC: statelessOGC != null,
			dataRoot,
		})

		return {
			engine: {
				...(parse ? { parse } : {}),
				...(parseBatch ? { parseBatch } : {}),
				...(reverse ? { reverse } : {}),
				health,
				readiness,
			},
			ogc: statelessOGC,
			tiles: tilesSource,
			capabilities: resolvedCapabilities,
			sessionOptions: options,
			warnings: [],
			preflight: { ok: true },
			[Symbol.asyncDispose]: async () => {
				statelessOGC?.[Symbol.dispose]()
				await tilesSource?.[Symbol.asyncDispose]()
				await disposeProcessScope()
			},
		}
	}

	let slot: GeocodeSessionSlot

	try {
		slot = new GeocodeSessionSlot(
			await createGeocodeSession(options, { parent: processScope, ...(sessionLayers ? { layers: sessionLayers } : {}) })
		)
	} catch (error) {
		if (!(error instanceof CommandError)) throw error

		const readiness = buildCapabilityReadiness({
			capabilities: resolvedCapabilities,
			hasParse: parse != null,
			hasGeocode: false,
			hasReverse: reverse != null,
			hasPOI: false,
			hasTiles,
			hasOGC: false,
			dataRoot,
		})

		return {
			engine: {
				...(parse ? { parse } : {}),
				...(parseBatch ? { parseBatch } : {}),
				...(reverse ? { reverse } : {}),
				health,
				readiness,
			},
			ogc: null,
			tiles: tilesSource,
			capabilities: resolvedCapabilities,
			sessionOptions: options,
			warnings: [],
			preflight: { ok: false, message: buildPreflightMessage(dataRoot) },
			[Symbol.asyncDispose]: async () => {
				await tilesSource?.[Symbol.asyncDispose]()
				await disposeProcessScope()
			},
		}
	}

	const geocode: MailwomanAPIEngine["geocode"] = (address, init) =>
		slot.run(async (session) => {
			const { result, tree } = await session.geocode(address, {
				inputMode: init.inputMode,
				bias: init.bias.map((point) => ({ ...point })),
				...(init.parent ? { parentPlace: { id: init.parent.id, source: "caller", strength: init.parent.scope } } : {}),
				...(init.outcomeHint != null ? { outcomeHint: init.outcomeHint } : {}),
				...(init.outcomeFilter ? { outcomeFilter: init.outcomeFilter } : {}),
				...(init.includePositions ? { includePositions: true } : {}),
				...(init.positionPreference ? { positionPreference: init.positionPreference } : {}),
				...(init.profile ? { profile: init.profile } : {}),
				...(init.allowOSMStandardization ? { allowOSMStandardization: true } : {}),
				...(init.includeStandardized ? { includeStandardized: true } : {}),
				...(init.postalStandard ? { postalStandard: init.postalStandard } : {}),
				...(init.excludeOSMSources ? { excludeOSMSources: true } : {}),
				...(init.signal ? { signal: init.signal } : {}),
			})

			return { ...result, tree: init.includeTree ? tree : null }
		})

	const standardize: MailwomanAPIEngine["standardize"] = (input, init) =>
		slot.run(async (session) => {
			const trimmedAddress = input.address?.trim() ?? ""
			const hasComponents = Boolean(input.components && Object.keys(input.components).length > 0)
			const rawInput = trimmedAddress || (hasComponents ? renderComponentInput(input.components!, input.country) : "")

			const parsedTree =
				!trimmedAddress && hasComponents ? buildTreeFromComponents(input.components!, rawInput) : undefined

			const { result, tree } = await session.geocode(rawInput, {
				inputMode: init.inputMode,
				...(input.country ? { defaultCountry: input.country } : {}),
				...(parsedTree ? { parsedTree } : {}),
				includeStandardized: true,
				postalStandard: init.postalStandard,
				allowOSMStandardization: init.allowOSMStandardization,
				excludeOSMSources: !init.allowOSMStandardization,
				...(init.signal ? { signal: init.signal } : {}),
			})

			const standardized =
				result.standardized ??
				buildStandardizedProjection(result, tree, {
					standard: init.postalStandard,
					allowOSMStandardization: init.allowOSMStandardization,
					...(input.country ? { country: input.country } : {}),
				})

			return {
				...standardized,
				input: rawInput,
				parsed_components: result.components,
				countryCode: result.countryCode,
				lat: result.lat,
				lon: result.lon,
				resolution_tier: result.resolution_tier,
				epistemic_status: result.epistemic_status,
			}
		})

	const batch: MailwomanAPIEngine["batch"] = (addresses, opts) =>
		slot.run(async (session) => {
			const results: EngineBatchRow[] = []

			for (const address of addresses) {
				const input = address.trim()
				const t0 = performance.now()

				try {
					const { result } = await session.geocode(input, {
						inputMode: opts.inputMode,
						...(opts.excludeOSMSources ? { excludeOSMSources: true } : {}),
						...(opts.allowOSMStandardization != null ? { allowOSMStandardization: opts.allowOSMStandardization } : {}),
					})

					recordTimed(performance.now() - t0, result.resolution_tier)
					results.push(result)
				} catch (error) {
					recordTimed(performance.now() - t0, "error")
					results.push({ input, error: error instanceof Error ? error.message : String(error) })
				}
			}

			return { results }
		})

	const resolveTree: MailwomanAPIEngine["resolveTree"] = (tree, rawOpts) =>
		slot.run(async (session) => {
			const t0 = performance.now()

			try {
				const resolved = await session.resolveTree(tree, (rawOpts ?? {}) as ResolveOpts)
				const street = resolved.roots.flatMap((r) => collectStreetTier(r)).find(Boolean)

				recordTimed(performance.now() - t0, street ?? "admin")

				return { tree: resolved }
			} catch (error) {
				recordTimed(performance.now() - t0, "error")
				throw error
			}
		})

	const reload: MailwomanAPIEngine["reload"] = async () => {
		const previous = slot.session

		await slot.replace(() =>
			createGeocodeSession(options, { parent: processScope, ...(sessionLayers ? { layers: sessionLayers } : {}) })
		)

		previous.clearResolverCache()

		if (reverseGeocoder) {
			const nextReverse = await openServeReverseGeocoder(processScope, options.dataRoot)

			if (nextReverse) {
				const previousReverse = reverseGeocoder

				reverseGeocoder = nextReverse
				previousReverse[Symbol.dispose]()
			}
		}

		return { reloaded: true, versions: await readReleaseManifest(dataRoot) }
	}

	let ogc: ServeOGC | null = null

	if (needsOGC) {
		try {
			ogc = await createServeOGC(slot, {
				serveItems,
				candidateDB: options.candidateDB ?? null,
				poiDB: effectivePOIDB,
				dataRoot: options.dataRoot,
			})
		} catch (error) {
			await slot[Symbol.asyncDispose]()
			await disposeProcessScope()
			throw error
		}
	}

	const hasPOI = slot.session.services.forkEntity.deps.poiLookup != null

	const readiness = buildCapabilityReadiness({
		capabilities: resolvedCapabilities,
		hasParse: parse != null,
		hasGeocode: true,
		hasReverse: reverse != null,
		hasPOI,
		hasTiles,
		hasOGC: ogc != null,
		dataRoot,
	})

	return {
		engine: {
			...(parse ? { parse } : {}),
			...(parseBatch ? { parseBatch } : {}),
			geocode,
			standardize,
			batch,
			...(reverse ? { reverse } : {}),
			resolveTree,
			reload,
			health,
			readiness,
		},
		ogc,
		tiles: tilesSource,
		capabilities: resolvedCapabilities,
		sessionOptions: options,
		warnings: [],
		preflight: { ok: true },
		[Symbol.asyncDispose]: async () => {
			ogc?.[Symbol.dispose]()
			await tilesSource?.[Symbol.asyncDispose]()
			await slot[Symbol.asyncDispose]()
			await disposeProcessScope()
		},
	}
}

/**
 * Builds a capability-aware Mailwoman Node engine with caller-supplied `dataRoot` and optional lazy startup.
 *
 * Framework plugins (`@mailwoman/hono`, `@mailwoman/fastify`) pass `lazy: true` to defer loading
 * weights and SQLite handles until the first request while preserving deterministic disposal.
 */
export async function createCapabilityEngine(options: CapabilityEngineOptions = {}): Promise<ServeEngine> {
	if (!options.lazy) {
		return buildEagerCapabilityEngine(options)
	}

	const resolvedCapabilities = resolveCapabilities({
		capabilities: options.capabilities ?? null,
		profile: options.profile ?? null,
	})

	const wants = (capability: APICapability): boolean =>
		resolvedCapabilities === null || resolvedCapabilities.has(capability)

	const dataRoot = resolveDataRootBuilder(options.dataRoot)

	const {
		capabilities: _capabilities,
		profile: _profile,
		lazy: _lazy,
		poiDB: _poiDB,
		tilesDir: _tilesDir,
		serveItems: _serveItems,
		...sessionInput
	} = options

	const sessionOptions = createGeocodeSessionOptions({
		...sessionInput,
		dataRoot,
	})

	const lazyTilesDir = wants("tiles") ? (options.tilesDir ?? $public.MAILWOMAN_TILES_DIR ?? null) : null

	if (options.tilesDir && wants("tiles") && !(await pathExists(options.tilesDir))) {
		throw new CommandError(`--tiles-dir not found: ${options.tilesDir}`)
	}

	const lazyTiles =
		lazyTilesDir && (await pathExists(lazyTilesDir)) ? await NodeFileTileSource.openDirectory(lazyTilesDir) : null

	const lazyReadiness = buildCapabilityReadiness({
		capabilities: resolvedCapabilities,
		hasParse: wants("parse"),
		hasGeocode: wants("geocode"),
		hasReverse: wants("reverse"),
		hasPOI: wants("poi"),
		hasTiles: lazyTiles != null,
		hasOGC: wants("ogc"),
		dataRoot,
	})

	let bootPromise: Promise<ServeEngine> | null = null

	const ensureBooted = (): Promise<ServeEngine> => {
		bootPromise ??= buildEagerCapabilityEngine({ ...options, lazy: false })

		return bootPromise
	}

	const engine: MailwomanAPIEngine = {
		health: () => buildHealthData(dataRoot),
		readiness: async () => {
			if (!bootPromise) {
				return lazyReadiness()
			}

			const booted = await bootPromise

			return (await booted.engine.readiness?.()) ?? {}
		},
		...(wants("parse")
			? {
					parse: async (address, init) => {
						const booted = await ensureBooted()

						if (!booted.engine.parse) {
							throw new Error("parse not implemented")
						}

						return booted.engine.parse(address, init)
					},
					parseBatch: async (addresses, init) => {
						const booted = await ensureBooted()

						if (!booted.engine.parseBatch) {
							throw new Error("parse not implemented")
						}

						return booted.engine.parseBatch(addresses, init)
					},
				}
			: {}),
		...(wants("geocode")
			? {
					geocode: async (address, init) => {
						const booted = await ensureBooted()

						if (!booted.engine.geocode) {
							throw new Error("geocoder not available")
						}

						return booted.engine.geocode(address, init)
					},
					standardize: async (input, init) => {
						const booted = await ensureBooted()

						if (!booted.engine.standardize) {
							throw new Error("geocoder not available")
						}

						return booted.engine.standardize(input, init)
					},
					batch: async (addresses, init) => {
						const booted = await ensureBooted()

						if (!booted.engine.batch) {
							throw new Error("geocoder not available")
						}

						return booted.engine.batch(addresses, init)
					},
					resolveTree: async (tree, opts) => {
						const booted = await ensureBooted()

						if (!booted.engine.resolveTree) {
							throw new Error("resolver not available")
						}

						return booted.engine.resolveTree(tree, opts)
					},
					reload: async () => {
						const booted = await ensureBooted()

						if (!booted.engine.reload) {
							throw new Error("geocoder not available")
						}

						return booted.engine.reload()
					},
				}
			: {}),
		...(wants("reverse")
			? {
					reverse: async (lat, lon, init) => {
						const booted = await ensureBooted()

						if (!booted.engine.reverse) {
							throw new Error("reverse geocoder not available")
						}

						return booted.engine.reverse(lat, lon, init)
					},
				}
			: {}),
	}

	const lazyOGC: ServeOGC | null = wants("ogc")
		? {
				engine: {
					collections: createStatelessOGCEngine().collections,
					search: async (q, searchOptions) => {
						const booted = await ensureBooted()

						return booted.ogc ? booted.ogc.engine.search(q, searchOptions) : []
					},
				},
				serveItems: options.serveItems === true || resolvedCapabilities?.has("ogc:items") === true,
				bannerLines: [],
				[Symbol.dispose]: () => {},
			}
		: null

	return {
		engine,
		ogc: lazyOGC,
		tiles: lazyTiles,
		capabilities: resolvedCapabilities,
		sessionOptions,
		warnings: [],
		preflight: { ok: true },
		[Symbol.asyncDispose]: async () => {
			await lazyTiles?.[Symbol.asyncDispose]()

			if (bootPromise) {
				const booted = await bootPromise

				await booted[Symbol.asyncDispose]()
			}
		},
	}
}

/**
 * Builds the wired `mailwoman serve` engine, awaited once at boot so a misconfigured
 * deployment reports its preflight failure before the process starts listening.
 *
 * Thin wrapper around {@link createCapabilityEngine} using the process data root.
 */
export async function createServeEngine(stated: ServeSessionOptionsInput = {}): Promise<ServeEngine> {
	return createCapabilityEngine({ ...stated, dataRoot: dataRootPath() })
}
