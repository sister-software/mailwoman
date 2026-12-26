// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createMailwomanAPI } from "@mailwoman/api"
import { OSM_ATTRIBUTION_HEADER } from "@mailwoman/api-kit"
import type { AddressTree } from "@mailwoman/core/decoder"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { ScopeStrength, type ResolverBackend } from "@mailwoman/core/resolver"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { OSMStandardizationRefusedError } from "@mailwoman/license/refusals"
import { ServiceRegistry } from "async-init"
import { afterAll, afterEach, describe, expect, test, vi } from "vitest"

import { PlaceCountryService } from "#default/placer"
import { createCapabilityEngine } from "#engine/api"
import { createGeocodeSessionOptions } from "#geocode/options"
import { SOURCE_ORDER } from "#geocode/options/source-order"
import { createGeocodeSession } from "#geocode/session"
import { GenerationServices } from "#geocode/session/services"
import { ClassifierService } from "#services/classifier"
import { ParsePriorsService } from "#services/parse-priors"
import { ResolverModuleService } from "#services/resolver-module"

function testStub<T>(value: unknown): T {
	return value as T
}

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

afterEach(() => {
	vi.unstubAllEnvs()
})

describe("POST /batch -> session.geocode excludeOSMSources upstream suppression", () => {
	test("forwards excludeOSMSources from POST /batch into session.geocode so mounted OSM layers receive zero calls", async () => {
		const dir = fixtures.use(await temporaryDirectory("mw-batch-osm-zero-calls-"))

		const osmAddressFind = vi.fn(() => ({
			lat: 52.5208,
			lon: 13.3883,
			source: "openstreetmap:de",
			release: "2026-10-26",
		}))

		const osmStreetFind = vi.fn(() => ({
			lat: 52.5208,
			lon: 13.3883,
			uncertaintyM: 80,
			source: "openstreetmap:de",
			release: "2026-10-26",
		}))

		const osmPOISearch = vi.fn(() => [
			{
				name: "Brandenburger Tor",
				categoryID: "monument",
				brandWikidata: null,
				latitude: 52.5163,
				longitude: 13.3777,
				country: "DE",
				confidence: 0.99,
				gersID: "osm-1",
				distanceM: null,
			},
		])

		const osmPlacesFind = vi.fn(() => [
			{
				qid: "osm:W1",
				name: "Berlin",
				kind: "settlement" as const,
				country: "DE",
				lat: 52.52,
				lon: 13.4,
				sitelinks: 0,
				primary: true,
				code: false,
			},
		])

		const stubTree = (input: string): AddressTree => ({
			raw: input,
			roots: [
				{
					tag: "street",
					value: "Friedrichstraße",
					start: 0,
					end: 15,
					confidence: 1,
					children: [{ tag: "house_number", value: "100", start: 16, end: 19, confidence: 1, children: [] }],
				},
				{ tag: "postcode", value: "10117", start: 21, end: 26, confidence: 1, children: [] },
				{ tag: "locality", value: "Berlin", start: 27, end: 33, confidence: 1, children: [] },
			],
		})

		const stubBackend: ResolverBackend & Disposable = {
			findPlace: async ({ text }) => {
				if (text.toLowerCase() === "berlin") {
					return [
						{
							id: 101_748_779,
							name: "Berlin",
							placetype: "locality",
							country: "DE",
							lat: 52.52,
							lon: 13.405,
							parent_id: 85_633_111,
							score: 6.5,
							prominence: 6.5,
							population: 3_600_000,
							referential: 1,
							encyclopedic: 1,
							importance: 1,
							exactMatch: true,
						},
					]
				}

				return []
			},
			ancestors: () => [{ id: 85_633_111, placetype: "country", name: "Germany" }],
			artifactCoverage: null,
			[Symbol.dispose]: () => {},
		}

		const parent = new ServiceRegistry()

		const classifier = {
			parse: async (input: string) => stubTree(input),
			modelIdentity: null,
			resolvedWeights: null,
			lexiconPaths: {},
		}

		parent.define(ClassifierService, {
			build: () =>
				testStub({
					primary: classifier,
					forInput: async () => classifier,
					[Symbol.asyncDispose]: async () => {},
				}),
		})

		parent.define(ResolverModuleService, {
			build: async () => import("@mailwoman/resolver-wof-sqlite"),
		})

		parent.define(ParsePriorsService, {
			build: () =>
				testStub({
					priors: {
						fst: null,
						streetMorphology: null,
						anchorRegions: null,
						venueHeadFor: () => null,
						venueHeadOptsFor: () => undefined,
					},
					artifacts: {},
				}),
		})

		parent.define(GenerationServices.lookup, {
			build: () => testStub(stubBackend),
		})

		parent.define(GenerationServices.capitals, { build: () => null })
		parent.define(GenerationServices.formerDivisions, { build: () => null })
		parent.define(PlaceCountryService, { build: () => null })
		parent.define(GenerationServices.classifyKind, { build: () => undefined })
		parent.define(GenerationServices.explicitAddressPoints, { build: () => null })
		parent.define(GenerationServices.explicitInterpolation, { build: () => null })

		parent.define(GenerationServices.regionDatabases, {
			build: () => testStub({ for: () => ({}), layerDatabases: () => [], [Symbol.dispose]: () => {} }),
		})

		parent.define(GenerationServices.osm, {
			build: () =>
				testStub({
					for: () => ({
						addressPoints: { find: osmAddressFind },
						streetCentroids: { find: osmStreetFind },
					}),
					unreadExtracts: [],
					[Symbol.dispose]: () => {},
				}),
		})

		parent.define(GenerationServices.forkEntity, {
			build: () => ({
				deps: {
					osmPOILookup: { search: osmPOISearch },
					osmStreetTable: () => ({ find: osmStreetFind }),
					osmPlaces: { find: osmPlacesFind },
					isStreetGeneric: () => false,
				},
			}),
		})

		parent.define(GenerationServices.layerRoutes, {
			build: () => ({ designation: null, soil: null, coastal: null, zoning: null }),
		})

		const sessionOptions = createGeocodeSessionOptions({
			dataRoot: dir.path,
			defaultCountry: "DE",
			sourceOrder: SOURCE_ORDER.OSMFirstStrict,
			corroborateSources: true,
		})

		await using session = await createGeocodeSession(sessionOptions, { parent, layers: [] })

		// Wire POST /batch the same way createServeEngine does in packages/mailwoman/lib/engine/api.ts.
		const app = createMailwomanAPI({
			geocode: async (address, init) => {
				const { result, tree } = await session.geocode(address, {
					inputMode: init.inputMode,
					...(init.allowOSMStandardization ? { allowOSMStandardization: true } : {}),
				})

				return { ...result, tree: init.includeTree ? tree : null }
			},
			batch: async (addresses, opts) => {
				const results = []

				for (const address of addresses) {
					const { result } = await session.geocode(address.trim(), {
						inputMode: opts.inputMode,
						...(opts.excludeOSMSources ? { excludeOSMSources: true } : {}),
						...(opts.allowOSMStandardization != null ? { allowOSMStandardization: opts.allowOSMStandardization } : {}),
					})

					results.push(result)
				}

				return { results }
			},
		})

		const batchRes = await app.request("/batch", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ addresses: ["Friedrichstraße 100, 10117 Berlin"] }),
		})

		expect(batchRes.status).toBe(200)
		expect(batchRes.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()

		const batchBody = (await batchRes.json()) as {
			results: Array<{ lat: number | null; resolution_tier: string; coordinate_source: unknown; error?: string }>
		}

		expect(batchBody.results).toHaveLength(1)
		expect(batchBody.results[0]?.error).toBeUndefined()
		expect(batchBody.results[0]?.resolution_tier).toBe("admin")
		expect(batchBody.results[0]?.coordinate_source).toBeNull()

		// Every mounted OSM layer received zero calls during POST /batch.
		expect(osmAddressFind).not.toHaveBeenCalled()
		expect(osmStreetFind).not.toHaveBeenCalled()
		expect(osmPOISearch).not.toHaveBeenCalled()
		expect(osmPlacesFind).not.toHaveBeenCalled()

		// Single /geocode without excludeOSMSources still invokes OSM when mounted under standard policy.
		const singleRes = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "Friedrichstraße 100, 10117 Berlin" }),
		})

		expect(singleRes.status).toBe(200)
		expect(osmAddressFind).toHaveBeenCalled()

		// Request-level allowOSMStandardization=true is refused under MAILWOMAN_DATA_POLICY=no-share-alike and strict.
		vi.stubEnv("MAILWOMAN_DATA_POLICY", "strict")

		await expect(
			session.geocode("Friedrichstraße 100, 10117 Berlin", { allowOSMStandardization: true })
		).rejects.toThrow(OSMStandardizationRefusedError)

		const refusedGeocode = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "Friedrichstraße 100, 10117 Berlin", allow_osm_standardization: true }),
		})

		expect(refusedGeocode.status).toBe(403)
		expect(ScopeStrength.Hard).toBe("hard")
	})
})

describe("createCapabilityEngine", () => {
	test("parse-only profile boots with an empty data root without requiring a gazetteer", async () => {
		const dir = fixtures.use(await temporaryDirectory("mw-parse-only-empty-"))
		const serveEngine = fixtures.use(await createCapabilityEngine({ profile: "parse-only", dataRoot: dir.path }))

		expect(serveEngine.preflight).toEqual({ ok: true })
		expect(serveEngine.engine.parse).toBeDefined()
		expect(serveEngine.engine.geocode).toBeUndefined()
		expect(serveEngine.engine.reverse).toBeUndefined()
		expect(serveEngine.ogc).toBeNull()

		const app = createMailwomanAPI(serveEngine.engine, {
			capabilities: serveEngine.capabilities,
		})

		const parseRes = await app.request("/parse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "1600 Pennsylvania Ave NW, Washington DC" }),
		})

		expect(parseRes.status).toBe(200)

		const readyRes = await app.request("/ready")

		expect(readyRes.status).toBe(200)

		const readyText = await readyRes.text()

		expect(readyText).not.toContain(dir.path.toString())

		const geocodeRes = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "1600 Pennsylvania Ave NW" }),
		})

		expect(geocodeRes.status).toBe(404)
	})

	test("lazy mode defers classifier startup until the first parse request and disposes cleanly", async () => {
		const dir = fixtures.use(await temporaryDirectory("mw-lazy-parse-only-"))

		const serveEngine = fixtures.use(
			await createCapabilityEngine({ profile: "parse-only", dataRoot: dir.path, lazy: true })
		)

		expect(serveEngine.preflight).toEqual({ ok: true })

		const readyBefore = await serveEngine.engine.readiness?.()

		expect(readyBefore?.capabilities?.["parse"]).toBe("ready")
		expect(readyBefore?.capabilities?.["geocode"]).toBe("disabled")

		const parsed = await serveEngine.engine.parse?.("10 Rue de Rivoli, Paris", { inputMode: "auto", debug: false })

		expect(parsed?.input).toBe("10 Rue de Rivoli, Paris")
		expect(parsed?.components.length).toBeGreaterThan(0)
	})
})
