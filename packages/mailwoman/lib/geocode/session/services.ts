// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The services a geocode session composes, defined on an `async-init` `ServiceRegistry`.
 *
 *   The services sit in two scopes.
 *   The process scope holds the neural classifier and the resolver module.
 *
 *   A data reload leaves both unchanged.
 *   The generation scope holds every service that reads the data root's active selection:
 *   the selection lease, the parse priors, the resolver backend, the region
 *   and national databases, and the optional layers.
 *
 *   A server keeps one process scope and builds a child generation scope per data generation,
 *   so a reload neither reloads the model nor holds two copies of it.
 *
 *   The generation scope's services split by whether they read the locale.
 *   The data services read none, so sessions of several locales can share one scope of them
 *   (`#geocode/session/routes`), and the locale services sit in each locale's scope below it.
 *
 *   Each service declares the services it needs, and the registry resolves those first.
 *   Independent services therefore build in parallel.
 *
 *   The registry disposes a service after every service built from it.
 *   Every service that reads the selection needs it, so the selection lease is released last.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import {
	memoizeResolverBackend,
	type AddressPointLookup,
	type FormerDivisionLookup,
	type RegionDatabases,
} from "@mailwoman/core/resolver"
import { CommandError } from "@mailwoman/core/scripting/command"
import { isPresent } from "@mailwoman/core/values/objects"
import { readLibPostalSingleWordStopwords } from "@mailwoman/dictionaries/libpostal"
import { createKindClassifier } from "@mailwoman/kind-classifier"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	createToken,
	optional,
	type OptionalNeed,
	type ServiceGraphNode,
	ServiceRegistry,
	type ServiceToken,
} from "async-init"

import type { LayerCatalog } from "#data/catalog"
import { holdActiveSelection } from "#data/install/retention"
import { loadBundledPlaceCountry, PlaceCountryService } from "#default/placer"
import {
	createResolverBackend,
	existingWOFDatabasePaths,
	loadCapitalIndex,
	resolveCandidateDBPath,
	resolveWOFDatabasePaths,
} from "#engine/resolver-backend"
import { $public } from "#env"
import type { GeocodeDeps } from "#geocode/core"
import {
	firstCoveringSource,
	type LayerContribution,
	type NationalDatabaseSource,
	type RegionDatabaseSource,
	type UnavailableLayer,
} from "#geocode/layers/contributions"
import { selectedParsePriorArtifacts } from "#geocode/layers/fst"
import type { openOSMRegionDatabases } from "#geocode/layers/osm"
import { GEOCODE_DEFAULT_LOCALE, type GeocodeSessionOptions } from "#geocode/options"
import type { ForkEntityProbe, LayerRoutes } from "#geocode/session/layers"
import { createStopwordPOIPhraseLookup } from "#poi/intent"
import { ClassifierService, registerClassifierService } from "#services/classifier"
import { defineUnlessProvided } from "#services/define"
import { ParsePriorArtifactsService, ParsePriorsService, registerParsePriorsService } from "#services/parse-priors"
import { registerResolverModuleService, ResolverModuleService } from "#services/resolver-module"

type ResolverModule = typeof import("@mailwoman/resolver-wof-sqlite")

type ActiveSelection = Awaited<ReturnType<typeof holdActiveSelection>>

type ResolverBackend = Awaited<ReturnType<typeof createResolverBackend>>

type OSMRegionDatabases = Awaited<ReturnType<typeof openOSMRegionDatabases>>

/**
 * The tokens of the generation scope, besides {@link ParsePriorArtifactsService},
 * {@link ParsePriorsService} and `PlaceCountryService` in `#default/placer`.
 *
 * A caller reads a session's service, or substitutes one in a child scope, by its token here.
 *
 * @public
 */
export const GenerationServices = {
	selection: createToken<ActiveSelection>("selection"),
	candidateDB: createToken<string | null>("candidate-db"),
	wofPaths: createToken<string[]>("wof-paths"),
	lookup: createToken<ResolverBackend>("resolver-backend"),
	capitals: createToken<Awaited<ReturnType<typeof loadCapitalIndex>>>("capitals"),
	formerDivisions: createToken<FormerDivisionLookup | null>("former-divisions"),
	regionDatabases: createToken<RegionDatabaseSource>("region-databases"),
	explicitAddressPoints: createToken<(AddressPointLookup & Disposable) | null>("explicit-address-points"),
	explicitInterpolation: createToken<InstanceType<ResolverModule["StreetInterpolator"]> | null>(
		"explicit-interpolation"
	),
	nationalSources: createToken<NationalDatabaseSource[]>("national-sources"),
	nationalDatabases: createToken<(country: string) => RegionDatabases>("national-databases"),
	osm: createToken<OSMRegionDatabases>("osm"),
	classifyKind: createToken<NonNullable<GeocodeDeps["classifyKind"]>>("kind-classifier"),
	forkEntity: createToken<ForkEntityProbe>("fork-entity"),
	layerRoutes: createToken<LayerRoutes>("layer-routes"),
} as const

/**
 * Registers the process-scope services: the routed neural classifier and the resolver module.
 *
 * A scope serves only sessions built with the same `locale`, `dataRoot` and `weightsCacheRoot`,
 * because the classifier reads its weights from those options.
 */
export function registerProcessServices(
	registry: ServiceRegistry,
	options: Pick<GeocodeSessionOptions, "locale" | "dataRoot" | "weightsCacheRoot">
): void {
	registerClassifierService(registry, options)
	registerResolverModuleService(registry)
}

async function resolveWOFPath(
	options: Pick<GeocodeSessionOptions, "dataRoot" | "resolveDB">,
	catalog: LayerCatalog
): Promise<string[]> {
	// A pinned list (`--resolve-db` or `$MAILWOMAN_WOF_DB`) is read as given.
	// Otherwise the active selection's WOF extracts, else the conventional set.
	const pinned = options.resolveDB || $public.MAILWOMAN_WOF_DB ? resolveWOFDatabasePaths(options.resolveDB) : null
	const paths = await existingWOFDatabasePaths(pinned, options.dataRoot, catalog)

	if (!paths.length) {
		throw new CommandError(
			`geocode found no resolver database under ${options.dataRoot}. Run \`mailwoman data pull candidate\`, ` +
				"set $MAILWOMAN_DATA_ROOT, or pass --candidate-db / --resolve-db."
		)
	}

	return paths
}

/**
 * Registers the generation-scope services on `registry`, which reads the process-scope
 * services from itself or from a parent scope.
 *
 * Each of `contributions` registers one data layer.
 * The national sources they add are consulted in the order of the list.
 */
export function registerGenerationServices(
	registry: ServiceRegistry,
	options: GeocodeSessionOptions,
	contributions: readonly LayerContribution[]
): void {
	registerDataServices(registry, options, contributions)
	registerLocaleServices(registry, options)
}

/**
 * Builds the kind classifier a session of `locale` reads, with the POI phrase
 * lookup of that language's stopwords.
 */
export async function createLocaleKindClassifier(locale: string): Promise<NonNullable<GeocodeDeps["classifyKind"]>> {
	const leadingStopwords = await readLibPostalSingleWordStopwords(locale.split("-")[0]!)
	const classify = createKindClassifier({ poiLexicon: createStopwordPOIPhraseLookup(leadingStopwords) })

	return (input, shape) =>
		classify(input, shape, {
			locale,
			confidence: 1,
			alternatives: [],
			script: [],
			evidence: null,
			source: "caller",
		})
}

/**
 * Registers the generation-scope services that read the session's locale: the parse-prior artifacts
 * and the priors loaded from them, an address-point database passed by path, and the kind classifier.
 *
 * They read the classifier, so `registry` or a parent scope holds the process-scope services.
 */
export function registerLocaleServices(registry: ServiceRegistry, options: GeocodeSessionOptions): void {
	const S = GenerationServices

	// The FSTs the active selection lists, else the files beside the weights.
	defineUnlessProvided(registry, ParsePriorArtifactsService, {
		needs: { routed: ClassifierService, selection: S.selection },
		build: ({ routed, selection }) =>
			selectedParsePriorArtifacts(routed.primary, options.locale, options.dataRoot, selection.catalog),
	})

	registerParsePriorsService(registry, {
		gazetteerPrior: options.gazetteerPrior,
		label: `locale ${options.locale}`,
	})

	// An address-point database passed by path is read under the street locale
	// of the session locale's country.
	// A locale tag without a region takes the default locale's country.
	const explicitAddressPointRegion = options.locale.split("-")[1] ?? GEOCODE_DEFAULT_LOCALE.split("-")[1]!

	defineUnlessProvided(registry, S.explicitAddressPoints, {
		needs: { mod: ResolverModuleService },
		build: ({ mod }) => {
			if (!options.addressPointsDB) return null

			if (mod.isAddressLayerLookupDatabase(options.addressPointsDB)) {
				return mod.openAddressLayerLookup(options.addressPointsDB, explicitAddressPointRegion)
			}

			return new mod.AddressPointSqliteLookup(options.addressPointsDB, {
				streetLocale: streetLocaleForCountry(explicitAddressPointRegion),
			})
		},
	})

	defineUnlessProvided(registry, S.classifyKind, {
		build: () => createLocaleKindClassifier(options.locale ?? GEOCODE_DEFAULT_LOCALE),
	})
}

/**
 * Registers the generation-scope services that read no locale: the selection lease, the resolver
 * backend, the capital index, the former divisions table, the coarse placer and the data layers.
 *
 * It registers the resolver module they read unless a parent scope provides it.
 */
export function registerDataServices(
	registry: ServiceRegistry,
	options: GeocodeSessionOptions,
	contributions: readonly LayerContribution[]
): void {
	const S = GenerationServices

	registerResolverModuleService(registry)

	// A session reading an active selection holds a lease on its generation,
	// so a prune keeps those artifacts until the session is disposed.
	// A data root with no selection takes no lease and receives no write.
	// Every service below reads this one snapshot, so the session reads one generation throughout.
	defineUnlessProvided(registry, S.selection, {
		build: () => holdActiveSelection(options.dataRoot),
		release: (selection) => selection.lease?.[Symbol.dispose](),
	})

	defineUnlessProvided(registry, S.candidateDB, {
		needs: { selection: S.selection },
		build: ({ selection }) => resolveCandidateDBPath(options.candidateDB, options.dataRoot, selection.catalog),
	})

	defineUnlessProvided(registry, S.wofPaths, {
		needs: { candidateDB: S.candidateDB, selection: S.selection },
		build: ({ candidateDB, selection }) => (candidateDB ? [] : resolveWOFPath(options, selection.catalog)),
	})

	defineUnlessProvided(registry, S.lookup, {
		needs: {
			mod: ResolverModuleService,
			candidateDB: S.candidateDB,
			wofPaths: S.wofPaths,
			selection: S.selection,
		},
		build: async ({ mod, candidateDB, wofPaths, selection }) => {
			const backend = await createResolverBackend(mod, {
				candidateDB,
				catalog: selection.catalog,
				dataRoot: options.dataRoot,
				wofPaths,
			})

			return options.resolverCache ? memoizeResolverBackend(backend, options.resolverCacheOptions) : backend
		},
	})

	defineUnlessProvided(registry, S.capitals, {
		needs: { candidateDB: S.candidateDB },
		build: ({ candidateDB }) => loadCapitalIndex({ candidateDB, missing: "degrade" }),
	})

	// The table is read when the switch is on, and a missing table fails the scope.
	defineUnlessProvided(registry, S.formerDivisions, {
		build: async () => {
			if (!options.formerDivisions) return null

			const { readFormerDivisionLookup } = await import("@mailwoman/resolver-wof-sqlite/lookup/former-divisions")

			return readFormerDivisionLookup(options.formerDivisionsTable)
		},
	})

	defineUnlessProvided(registry, S.explicitInterpolation, {
		needs: { mod: ResolverModuleService },
		build: ({ mod }) =>
			options.interpolationDB ? new mod.StreetInterpolator({ dbPath: options.interpolationDB }) : null,
	})

	// The session reads the place-country function every runtime pipeline reads, at the session's threshold.
	// A session asked for the prior fails to start when the bundled placer can't be loaded.
	defineUnlessProvided(registry, PlaceCountryService, {
		build: async () => {
			if (!options.placeCountry) return null

			const placeCountry = await loadBundledPlaceCountry({ abstainBelow: options.placeCountryThreshold })

			if (!placeCountry) {
				throw new CommandError(
					"geocode could not load the bundled coarse placer. Reinstall `mailwoman`, or turn the `placeCountry` option off."
				)
			}

			return placeCountry
		},
	})

	const nationalSources: ServiceToken<NationalDatabaseSource>[] = []

	for (const contribute of contributions) {
		contribute({ registry, options, nationalSource: (token) => void nationalSources.push(token) })
	}

	// Each source is an optional need, so a source that fails to open is left out and the others still answer.
	const sourceNeeds: Record<string, OptionalNeed<NationalDatabaseSource>> = Object.fromEntries(
		nationalSources.map((token) => [token.description, optional(token)])
	)

	// The sources that opened, in the order the contributions added them.
	defineUnlessProvided(registry, S.nationalSources, {
		needs: sourceNeeds,
		build: (sources) => Object.values(sources).filter(isPresent),
	})

	defineUnlessProvided(registry, S.nationalDatabases, {
		needs: { sources: S.nationalSources },
		build: ({ sources }) => firstCoveringSource(sources),
	})
}

/**
 * The services a session with these options would compose, each with the services it declares a need on.
 *
 * It registers the process and generation services on a registry of its own and reads the graph.
 * It builds no service, so it opens no database and loads no weights.
 */
export async function describeGeocodeServices(
	options: GeocodeSessionOptions,
	contributions: readonly LayerContribution[]
): Promise<ServiceGraphNode[]> {
	await using registry = new ServiceRegistry()

	registerProcessServices(registry, options)
	registerGenerationServices(registry, options, contributions)

	return registry.graph()
}

/**
 * Every generation-scope service, resolved together.
 *
 * A service that fails rejects this call.
 * The caller then disposes the scope.
 * Its disposal releases every service that did open.
 */
export async function resolveGenerationServices(registry: ServiceRegistry) {
	const S = GenerationServices

	return allKeyed({
		routed: registry.resolve(ClassifierService),
		selection: registry.resolve(S.selection),
		candidateDB: registry.resolve(S.candidateDB),
		parsePriors: registry.resolve(ParsePriorsService),
		lookup: registry.resolve(S.lookup),
		capitals: registry.resolve(S.capitals),
		formerDivisions: registry.resolve(S.formerDivisions),
		regionDatabases: registry.resolve(S.regionDatabases),
		explicitAddressPoints: registry.resolve(S.explicitAddressPoints),
		explicitInterpolation: registry.resolve(S.explicitInterpolation),
		nationalSources: registry.resolve(S.nationalSources),
		nationalDatabases: registry.resolve(S.nationalDatabases),
		osm: registry.resolve(S.osm),
		classifyKind: registry.resolve(S.classifyKind),
		placeCountry: registry.resolve(PlaceCountryService),
		forkEntity: registry.resolve(S.forkEntity),
		layerRoutes: registry.resolve(S.layerRoutes),
	})
}

/**
 * The layers whose service failed to build, among the services another service declares an optional need on.
 *
 * Read it after the scope's services have resolved.
 */
export function unavailableLayers(registry: ServiceRegistry): UnavailableLayer[] {
	const graph = registry.graph()

	const optionalTokens = new Set(
		graph.flatMap((service) => service.needs.filter((need) => need.optional).map((need) => need.token))
	)

	return graph
		.filter((service) => service.state === "failed" && optionalTokens.has(service.token))
		.map((service) => ({ layer: service.token.description, error: service.error }))
}
