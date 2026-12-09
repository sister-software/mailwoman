// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { isMemoizedResolverBackend, type RegionDatabases } from "@mailwoman/core/resolver"
import {
	type CandidateDatabase,
	createCandidateStagingTables,
	createCandidateTable,
} from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { createToken, ServiceRegistry } from "async-init"
import { expect, test } from "vitest"

import type { LayerContribution, NationalDatabaseSource } from "#geocode/layers/contributions"
import { createGeocodeSessionOptions } from "#geocode/options"
import {
	describeGeocodeServices,
	GenerationServices,
	registerDataServices,
	registerGenerationServices,
	registerProcessServices,
	unavailableLayers,
} from "#geocode/session/services"
import { ClassifierService } from "#services/classifier"
import {
	BANLayerService,
	NationalRegistersLayerService,
	NationalStreetsLayerService,
	NODE_LAYER_CONTRIBUTIONS,
	OvertureLayerService,
} from "#services/entry/node"
import { ParsePriorArtifactsService, ParsePriorsService } from "#services/parse-priors"
import { ResolverModuleService } from "#services/resolver-module"
import { recordServiceTimings, type ServiceTimings } from "#services/timings"

const options = createGeocodeSessionOptions()

test("every service a session composes declares its needs, and each need is registered", async () => {
	const services = await describeGeocodeServices(options, NODE_LAYER_CONTRIBUTIONS)

	expect(services.filter((service) => !service.declared).map((service) => service.token.description)).toEqual([])

	const unregistered = services.flatMap((service) =>
		service.needs
			.filter((need) => !need.registered)
			.map((need) => `${service.token.description} needs ${need.token.description}`)
	)

	expect(unregistered).toEqual([])
})

test("the data services need no classifier, so sessions of several locales can share one scope of them", async () => {
	await using data = new ServiceRegistry()

	registerDataServices(data, options, NODE_LAYER_CONTRIBUTIONS)

	const graph = data.graph()

	expect(graph.map((service) => service.token)).not.toContain(ClassifierService)
	expect(graph.map((service) => service.token)).not.toContain(GenerationServices.classifyKind)

	expect(
		graph.flatMap((service) =>
			service.needs
				.filter((need) => !need.registered)
				.map((need) => `${service.token.description} needs ${need.token.description}`)
		)
	).toEqual([])
})

test("the graph holds every session token, and reading it builds no service", async () => {
	const services = await describeGeocodeServices(options, NODE_LAYER_CONTRIBUTIONS)
	const described = new Set(services.map((service) => service.token))

	const expected = [
		ClassifierService,
		ResolverModuleService,
		ParsePriorArtifactsService,
		ParsePriorsService,
		...Object.values(GenerationServices),
		BANLayerService,
		NationalRegistersLayerService,
		NationalStreetsLayerService,
		OvertureLayerService,
	]

	expect(expected.filter((token) => !described.has(token)).map((token) => token.description)).toEqual([])
	expect(new Set(services.map((service) => service.state))).toEqual(new Set(["idle"]))
})

test("a generation scope reads the process services from its parent, and shadows none of them", async () => {
	await using process = new ServiceRegistry()

	registerProcessServices(process, options)

	const generation = process.createChild()

	// A session registers both sets on its own scope, and the parent's process services win.
	registerProcessServices(generation, options)
	registerGenerationServices(generation, options, NODE_LAYER_CONTRIBUTIONS)

	const inherited = generation
		.graph()
		.filter((service) => service.inherited)
		.map((service) => service.token)

	expect(new Set(inherited)).toEqual(new Set([ClassifierService, ResolverModuleService]))
})

test("a service the parent scope substitutes is read by the services that need it, and its own chain never builds", async () => {
	await using parent = new ServiceRegistry()

	// The session's `candidate-db` needs the selection.
	// The selection takes a lease on the data root.
	parent.define(GenerationServices.candidateDB, { build: () => null })

	const generation = parent.createChild()
	const built: string[] = []

	generation.subscribe((event) => {
		if (event.type === "resolve-start") {
			built.push(event.token.description)
		}
	})

	registerProcessServices(generation, options)

	registerGenerationServices(generation, options, NODE_LAYER_CONTRIBUTIONS)

	// `capitals` declares a need on `candidate-db` and on no other service.
	await generation.resolve(GenerationServices.capitals)

	expect(built).toEqual(["capitals"])

	const states = new Map(generation.graph().map((service) => [service.token, service]))

	expect(states.get(GenerationServices.candidateDB)).toMatchObject({ inherited: true, state: "ready" })
	expect(states.get(GenerationServices.selection)).toMatchObject({ inherited: false, state: "idle" })
})

/**
 * A contribution that adds one national source under `name`.
 *
 * The source covers the countries in `covered`, and records its disposal in `log`.
 * Its open throws `failure` when one is given.
 */
function nationalLayer(name: string, covered: string[], log: string[], failure?: Error) {
	const token = createToken<NationalDatabaseSource>(name)
	const addressPoints: NonNullable<RegionDatabases["addressPoints"]> = { find: () => null }

	const contribute: LayerContribution = ({ registry, nationalSource }) => {
		registry.define(token, {
			build: () => {
				if (failure) throw failure

				return {
					for: (country) => (covered.includes(country) ? { addressPoints } : {}),
					[Symbol.dispose]: () => void log.push(`closed ${name}`),
				}
			},
			release: (source) => source[Symbol.dispose](),
		})

		nationalSource(token)
	}

	return { contribute, addressPoints }
}

test("the national databases read the first contributed source that covers a country", async () => {
	const log: string[] = []
	const registry = new ServiceRegistry()
	const register = nationalLayer("register", ["fr"], log)
	const openData = nationalLayer("open-data", ["fr", "nl"], log)

	registerGenerationServices(registry, options, [register.contribute, openData.contribute])

	const databases = await registry.resolve(GenerationServices.nationalDatabases)

	expect(databases("fr").addressPoints).toBe(register.addressPoints)
	expect(databases("nl").addressPoints).toBe(openData.addressPoints)
	expect(databases("de")).toEqual({})
	expect(unavailableLayers(registry)).toEqual([])

	await registry.dispose()

	expect(log.toSorted()).toEqual(["closed open-data", "closed register"])
})

test("a national source whose open throws is left out, and the next source still answers", async () => {
	const failure = new Error("SQLITE_CANTOPEN: unable to open database file")

	await using registry = new ServiceRegistry()

	const openData = nationalLayer("open-data", ["fr", "nl"], [])

	registerGenerationServices(registry, options, [
		nationalLayer("register", ["fr"], [], failure).contribute,
		openData.contribute,
	])

	const databases = await registry.resolve(GenerationServices.nationalDatabases)

	expect(databases("fr").addressPoints).toBe(openData.addressPoints)
	expect(unavailableLayers(registry)).toEqual([{ layer: "register", error: failure }])
})

test("recordServiceTimings writes each built service's duration under its token's description", async () => {
	await using registry = new ServiceRegistry()

	const timings: ServiceTimings = {}

	recordServiceTimings(registry, timings)
	registry.define(GenerationServices.candidateDB, { build: () => null })

	registry.define(GenerationServices.capitals, {
		needs: { candidateDB: GenerationServices.candidateDB },
		build: () => null,
	})

	await registry.resolve(GenerationServices.capitals)

	expect(Object.keys(timings).toSorted()).toEqual(["candidate-db", "capitals"])
	expect(timings.capitals).toBeGreaterThanOrEqual(0)
})

test("S.lookup wraps the backend only when resolverCache is enabled and clears the cache on disposal", async () => {
	await using scratch = await temporaryDirectory("mw-services-resolver-cache-")
	const dbPath = scratch.path("candidate.db")

	{
		using db = new DatabaseClient<CandidateDatabase>(dbPath)

		await createCandidateStagingTables(db)
		await createCandidateTable(db)
		await db.insertInto("country_codes").values({ id: 1, code: "US" }).execute()
		await db.insertInto("placetype_codes").values({ id: 1, placetype: "locality" }).execute()

		await db
			.insertInto("candidate")
			.values({
				name_key: normalizeLocalityForKey("Austin"),
				spr_id: 85_922_583,
				name: "Austin",
				country_id: 1,
				placetype_id: 1,
				region_id: 85_688_753,
				latitude: 30.2672,
				longitude: -97.7431,
				min_lat: 30.1,
				min_lon: -97.9,
				max_lat: 30.5,
				max_lon: -97.5,
				neg_rank: -6,
				is_primary: 1,
				population: 960_000,
			})
			.execute()
	}

	const buildWith = async (resolverCache: boolean) => {
		const registry = new ServiceRegistry()

		registerDataServices(
			registry,
			createGeocodeSessionOptions({
				dataRoot: scratch.path,
				candidateDB: dbPath.toString(),
				resolverCache,
				resolverCacheOptions: { maxEntries: 4, maxHistory: 8 },
			}),
			[]
		)

		const lookup = await registry.resolve(GenerationServices.lookup)

		return { registry, lookup }
	}

	// Off by default: lookup stays unwrapped.
	const off = await buildWith(false)

	expect(isMemoizedResolverBackend(off.lookup)).toBe(false)
	await off.registry.dispose()

	// Enabled: lookup is wrapped, admits on the second call, hits on the third, and clears on disposal.
	const on = await buildWith(true)

	expect(isMemoizedResolverBackend(on.lookup)).toBe(true)

	if (!isMemoizedResolverBackend(on.lookup)) {
		throw new Error("Expected resolverCache: true to wrap GenerationServices.lookup")
	}

	await on.lookup.findPlace({ text: "Austin", placetype: "locality", country: "US" })
	await on.lookup.findPlace({ text: "Austin", placetype: "locality", country: "US" })
	await on.lookup.findPlace({ text: "Austin", placetype: "locality", country: "US" })

	expect(on.lookup.cache.stats()).toMatchObject({ entries: 1, hits: 1, misses: 2, admissions: 1 })

	await on.registry.dispose()
	expect(on.lookup.cache.size).toBe(0)
})
