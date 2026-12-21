// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `createServeEngine` builds the shared stack once at boot.
 *
 * The CLI's `serve` command awaits it before listening, so a misconfigured deployment
 * fails at boot rather than on the first request.
 * A degraded boot is deliberate: `parse` needs only the model weights and still answers `/parse` without
 * WOF data, while `geocode`/`batch`/`resolveTree`/`reload` are absent and their routes answer 503.
 *
 * When the weights are unresolvable `parse` is absent too and its routes answer 501 with no rules fallback.
 * `health` always answers.
 */

import type { HealthData, MailwomanAPIEngine } from "@mailwoman/api"
import { recordTimed } from "@mailwoman/api-kit"
import type { EngineBatchRow } from "@mailwoman/api/operations/geocode/batch"
import type { ParseBatchRow } from "@mailwoman/api/operations/parse/batch"
import { decodeAsTuples, decodeAsXML } from "@mailwoman/core"
import { dataRootPath } from "@mailwoman/core/data-root"
import { walkNodes, type AddressTree } from "@mailwoman/core/decoder"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { resolveModulePath } from "@mailwoman/core/module/resolvers"
import type { ResolveOpts } from "@mailwoman/core/resolver"
import { extractDelimited } from "@mailwoman/core/scripting/arguments"
import { CommandError } from "@mailwoman/core/scripting/command"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { Globerator } from "spliterator/node/fs"

import { readReleaseManifest } from "#data/catalog/release"
import { createServeOGC, type ServeOGC } from "#engine/ogc"
import { buildNoGazetteerMessage, existingWOFDatabasePaths } from "#engine/resolver-backend"
import { createServeReverseHandler, openServeReverseGeocoder } from "#engine/reverse"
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

const DATA_ROOT = dataRootPath()

async function wofPaths(): Promise<string[]> {
	const env = $public.MAILWOMAN_WOF_DB

	// The env override is comma-split and probed like the convention set: a listed database
	// that's not on disk is dropped here rather than handed to the resolver to fail on open.
	const explicit = env ? extractDelimited(env) : null

	return existingWOFDatabasePaths(explicit)
}

/**
 * A boot preflight message that a stranger's first `mailwoman serve` reads:
 * it reports exactly what data is missing and the one command that fixes it.
 */
function buildPreflightMessage(): string {
	return buildNoGazetteerMessage({
		dataRoot: DATA_ROOT,
		docsPath: "/docs/reference/data-and-locales",
	})
}

async function readModelCard(): Promise<Record<string, unknown> | null> {
	const candidates: string[] = []

	if ($public.MAILWOMAN_MODEL_CARD) {
		candidates.push($public.MAILWOMAN_MODEL_CARD)
	}

	try {
		// `@mailwoman/neural-weights-*` packages have no `exports` map.
		// The subpath resolves as a plain file inside the package.
		// `import.meta.resolve` realpaths through the workspace symlink.
		// It throws only for an unresolvable package and resolves a missing file inside one.
		// `pathExists` below therefore checks every candidate.
		candidates.push(resolveModulePath("@mailwoman/neural-weights-en-us/model-card.json"))
	} catch {
		// A weights package that doesn't resolve here falls through to the next candidate.
	}

	candidates.push("packages/neural-weights-en-us/model-card.json")

	for (const p of candidates) {
		try {
			if (await pathExists(p)) {
				const card = tryParsingJSON<Record<string, unknown>>(await readLocalTextFile(p))

				if (card) return card
			}
		} catch {
			// Unreadable — try the next candidate.
		}
	}

	return null
}

async function countDatabases(subdir: string, prefix: string): Promise<number> {
	try {
		const re = new RegExp(`^${prefix}-us-[a-z]{2}\\.db$`)

		return await Globerator.from("*.db", { cwd: `${DATA_ROOT}/${subdir}`, absolute: false })
			.filter((file) => re.test(file))
			.reduce((count) => count + 1, 0)
	} catch {
		return 0
	}
}

/**
 * The `/health` data block: the model card plus the data-root inventory, best-effort
 * and never throwing regardless of preflight status.
 */
async function buildHealthData(): Promise<HealthData> {
	const card = await readModelCard()
	// This field drops env-supplied paths that are not on disk, so "what's deployed" lists only existing paths.
	const wofDBs: string[] = []

	for (const p of await wofPaths()) {
		if (await pathExists(p)) {
			wofDBs.push(p)
		}
	}

	return {
		model: card
			? {
					name: card["name"],
					version: card["version"],
					locale: card["locale"],
					labels: Array.isArray(card["labels"]) ? card["labels"].length : null,
					format: card["format"],
				}
			: null,
		data: {
			data_root: DATA_ROOT,
			// Versioned-switchover provenance: the releases.json pin, or null in legacy mode.
			versions: await readReleaseManifest(DATA_ROOT),
			wof_dbs: wofDBs,
			situs_states: await countDatabases("address-points", "address-points"),
			interpolation_states: await countDatabases("interpolation", "interpolation"),
		},
	}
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
 * {@link createServeEngine}'s return value.
 *
 * Its async disposal waits for in-flight requests, closes the geocode session, and releases the classifier.
 */
export interface ServeEngine extends AsyncDisposable {
	engine: MailwomanAPIEngine

	/**
	 * Live OGC API surface backed by the same geocode session slot.
	 * Null on a degraded boot without a gazetteer.
	 */
	ogc: ServeOGC | null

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
 * The options the server's sessions build from: the library defaults over the process data root.
 *
 * The server states no locale, so each session records its locale as the default.
 * `$MAILWOMAN_WOF_DB` and `$MAILWOMAN_CANDIDATE_DB` pin the gazetteer as they do for `mailwoman geocode`.
 */
function serveSessionOptions(stated: Omit<ServeSessionOptionsInput, "serveItems" | "poiDB">): GeocodeSessionOptions {
	return createGeocodeSessionOptions({ ...stated, dataRoot: DATA_ROOT })
}

/**
 * The session options a server may state on top of the library defaults.
 *
 * The data root is the process's, so a caller can't state another.
 */
export type ServeSessionOptionsInput = Omit<GeocodeSessionOptionsInput, "dataRoot"> & {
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
}

/**
 * Builds the wired `mailwoman serve` engine, awaited once at boot so a misconfigured
 * deployment reports its preflight failure before the process starts listening.
 *
 * The engine geocodes through the same {@link createGeocodeSession} as `mailwoman geocode`.
 * The classifier lives in a process scope that every session shares,
 * and `reload` builds a session for the data root's current generation, swaps it in,
 * and closes the previous session once its in-flight requests finish.
 *
 * @param stated The session options the server states, such as the container image's `countryScope: "none"`.
 * `mailwoman serve` states none and takes the library defaults.
 */
export async function createServeEngine(stated: ServeSessionOptionsInput = {}): Promise<ServeEngine> {
	const { serveItems = false, poiDB = null, ...sessionInput } = stated

	if (poiDB && !(await pathExists(poiDB))) {
		throw new CommandError(`--poi-db not found: ${poiDB}`)
	}

	// `health` reads files best-effort and never throws, so it is wired unconditionally.
	const health: MailwomanAPIEngine["health"] = () => buildHealthData()
	const options = serveSessionOptions(sessionInput)
	const processScope = createGeocodeProcessScope(options)

	const sessionLayers = poiDB
		? NODE_LAYER_CONTRIBUTIONS.map((layer) =>
				layer === forkEntityProbe ? createForkEntityProbeLayer({ forkEntity: true, poiDB }) : layer
			)
		: undefined

	let reverseGeocoder = await openServeReverseGeocoder(processScope, options.dataRoot)

	const reverse: MailwomanAPIEngine["reverse"] = reverseGeocoder
		? createServeReverseHandler(() => reverseGeocoder!)
		: undefined

	const disposeProcessScope = async () => {
		reverseGeocoder?.[Symbol.dispose]()
		reverseGeocoder = null
		await processScope[Symbol.asyncDispose]()
	}

	// Parse needs only the model weights.
	// The session below reads them from the same process scope.
	// `/parse` and `/parse/batch` therefore answer even on a geocode-degraded boot.
	let parse: MailwomanAPIEngine["parse"]
	let parseBatch: MailwomanAPIEngine["parseBatch"]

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
		return {
			engine: { ...(reverse ? { reverse } : {}), health },
			ogc: null,
			sessionOptions: options,
			warnings: ["Neural weights not found; /parse is disabled (501)."],
			preflight: { ok: false, message: buildPreflightMessage() },
			[Symbol.asyncDispose]: disposeProcessScope,
		}
	}

	let slot: GeocodeSessionSlot

	try {
		slot = new GeocodeSessionSlot(
			await createGeocodeSession(options, { parent: processScope, ...(sessionLayers ? { layers: sessionLayers } : {}) })
		)
	} catch (error) {
		// A missing gazetteer or resolver package is a preflight failure the operator fixes.
		// Any other construction failure is a fault, and boot stops on it.
		if (!(error instanceof CommandError)) throw error

		return {
			engine: { parse, parseBatch, ...(reverse ? { reverse } : {}), health },
			ogc: null,
			sessionOptions: options,
			warnings: [],
			preflight: { ok: false, message: buildPreflightMessage() },
			[Symbol.asyncDispose]: disposeProcessScope,
		}
	}

	// The route already records the whole-call metric, so the engine records no extra metric here.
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

	// Sequential because `onnxruntime-node`'s `session.run()` blocks the JS thread
	// and `node:sqlite` reads are synchronous, so a geocode cannot overlap another in-process.
	// Results land in input order and a thrown row is isolated to its own `{ input, error }` slot.
	// The whole batch reads one data generation.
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

	// Unlike `/geocode`, the route wraps no try/catch around `resolveTree`,
	// so the tier metric and the rethrow both happen here.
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

		return { reloaded: true, versions: await readReleaseManifest(DATA_ROOT) }
	}

	let ogc: ServeOGC

	try {
		ogc = await createServeOGC(slot, {
			serveItems,
			candidateDB: options.candidateDB ?? null,
			poiDB,
			dataRoot: options.dataRoot,
		})
	} catch (error) {
		await slot[Symbol.asyncDispose]()
		await disposeProcessScope()
		throw error
	}

	return {
		engine: {
			parse,
			parseBatch,
			geocode,
			standardize,
			batch,
			...(reverse ? { reverse } : {}),
			resolveTree,
			reload,
			health,
		},
		ogc,
		sessionOptions: options,
		warnings: [],
		preflight: { ok: true },
		[Symbol.asyncDispose]: async () => {
			ogc[Symbol.dispose]()
			await slot[Symbol.asyncDispose]()
			await disposeProcessScope()
		},
	}
}
