// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   End-to-end OGC `/search` and `/collections/addresses` integration test over a synthetic
 *   Ordnance Survey AddressBase Core CSV built locally with `os-addressbase`.
 *
 *   Zero real Ordnance Survey or Royal Mail PAF records appear in this file.
 */

import { createMailwomanAPI, MAILWOMAN_API_DOC_INFO, mergeOGCDocInfo } from "@mailwoman/api"
import { geocodeSearchHits, OGCCollectionID, type OGCEngine } from "@mailwoman/api/ogc"
import { ObligationRefusal } from "@mailwoman/license/refusals"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { afterAll, describe, expect, it } from "vitest"

import {
	createOSAddressBaseRecipe,
	DEFAULT_OS_ADDRESSBASE_LICENSE,
	OS_ADDRESSBASE_CORE_HEADERS,
} from "#data/build/os-addressbase"
import { executeBuild, planBuild } from "#data/install/build"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { readFreshness } from "#diagnostics/freshness"
import { createServeOGC, createStatelessOGCEngine } from "#engine/ogc"
import { CustomerAddressPointDatabaseProvider } from "#geocode/layers/customer-address-points"
import { extractGeocodeResult } from "#geocode/result"
import type { GeocodeSession } from "#geocode/session"
import { GeocodeSessionSlot } from "#geocode/session/slot"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

const SYNTHETIC_UPRN = "100099900002"
const SYNTHETIC_USRN = "99000421"
const SYNTHETIC_TOID = "osgb1000009990002"

describe("OGC /search and /collections over synthetic local AddressBase build", () => {
	it("surfaces UPRN, USRN, TOID on /search and layer_manifest metadata on /collections/addresses", async () => {
		const dir = fixtures.use(await temporaryDirectory("ogc-os-addressbase-"))
		const dataRoot = dir.path("root").toString()
		const csvPath = dir.path("synthetic-ab.csv").toString()

		const header = OS_ADDRESSBASE_CORE_HEADERS.join(",")

		const row = [
			SYNTHETIC_UPRN,
			"",
			"",
			SYNTHETIC_USRN,
			SYNTHETIC_TOID,
			"RD06",
			"530002",
			"180002",
			"51.50122",
			"-0.14122",
			"1",
			"2026-12-01",
			'"BLUE HERON CLINIC, FLAT 2, 42 FICTIONAL WAY, TESTMINSTER, SW1A 9ZZ"',
			"",
			"Blue Heron Clinic",
			"Flat 2",
			"",
			"42",
			"Fictional Way",
			"",
			"Testminster",
			"TESTMINSTER",
			"",
			"SW1A 9ZZ",
			"1B",
			"E09000999",
			"I",
		].join(",")

		await writeLocalTextFile(`${header}\n${row}\n`, csvPath)

		const recipe = createOSAddressBaseRecipe()

		const built = await executeBuild(
			await planBuild(dataRoot, recipe, { countries: ["GB"], region: null, inputPath: csvPath }),
			recipe,
			{ builderSHA: "mailwoman@test", activate: true }
		)

		const dbPath = built.outputs[0]!.path
		const { artifacts } = await readFreshness([{ name: "os-addressbase-gb", path: dbPath }])
		const artifact = artifacts[0]!

		using provider = await CustomerAddressPointDatabaseProvider.create(dataRoot, {
			admit: (layerManifest, path) =>
				assertLayerObligationsAccepted(layerManifest, path, [ObligationRefusal.ShareAlike]),
		})

		const hit = await provider.for("GB").addressPoints?.find({
			street: "Fictional Way",
			number: "42",
			unit: "Flat 2",
			postcode: "SW1A 9ZZ",
			locality: "Testminster",
			bbox: null,
		})

		expect(hit).not.toBeNull()

		const queryText = "Blue Heron Clinic, Flat 2, 42 Fictional Way, Testminster, SW1A 9ZZ"

		const tree: AddressTree = {
			raw: queryText,
			roots: [
				{ tag: "venue", value: "Blue Heron Clinic", start: 0, end: 17, confidence: 0.99, children: [] },
				{ tag: "unit", value: "Flat 2", start: 19, end: 25, confidence: 0.99, children: [] },
				{
					tag: "street",
					value: "Fictional Way",
					start: 30,
					end: 43,
					confidence: 0.99,
					metadata: {
						resolution_tier: "address_point",
						address_point: {
							lat: hit!.lat,
							lon: hit!.lon,
							source: hit!.source,
							release: hit!.release,
							locality_norm: hit!.localityNorm,
							postcode: hit!.postcode,
							source_record_id: hit!.sourceRecordID,
							external_ids: hit!.externalIDs,
						},
					},
					children: [{ tag: "house_number", value: "42", start: 27, end: 29, confidence: 0.99, children: [] }],
				},
				{
					tag: "locality",
					value: "Testminster",
					start: 45,
					end: 56,
					confidence: 0.99,
					metadata: { resolver_country: "GB", resolver_name: "Testminster" },
					lat: 51.501,
					lon: -0.141,
					children: [],
				},
				{ tag: "postcode", value: "SW1A 9ZZ", start: 58, end: 66, confidence: 0.99, children: [] },
			],
		}

		const geocode = extractGeocodeResult(queryText, tree)

		const ogcEngine: OGCEngine = {
			collections: [
				{
					id: OGCCollectionID.Addresses,
					regions: ["GB"],
					layers: [
						{
							name: artifact.name,
							license: artifact.license,
							attribution: artifact.attribution,
							source: artifact.sources?.[0] ?? null,
						},
					],
				},
				{ id: OGCCollectionID.Places, regions: null, layers: [] },
			],
			search: async () => geocodeSearchHits(geocode),
		}

		const app = createMailwomanAPI({}, { docInfo: MAILWOMAN_API_DOC_INFO, ogc: { engine: ogcEngine } })
		const searchResponse = await app.request(`/search?q=${encodeURIComponent(queryText)}`)

		expect(searchResponse.status).toBe(200)

		const searchBody = (await searchResponse.json()) as {
			features: Array<{ properties: Record<string, unknown>; geometry: { coordinates: [number, number] } }>
		}

		expect(searchBody.features[0]?.geometry.coordinates).toEqual([-0.14122, 51.50122])

		expect(searchBody.features[0]?.properties).toMatchObject({
			collection_id: "addresses",
			source_record_id: SYNTHETIC_UPRN,
			external_ids: {
				uprn: SYNTHETIC_UPRN,
				usrn: SYNTHETIC_USRN,
				toid: SYNTHETIC_TOID,
			},
		})

		const collectionResponse = await app.request("/collections/addresses")

		expect(collectionResponse.status).toBe(200)

		const collectionBody = (await collectionResponse.json()) as { description: string }

		expect(collectionBody.description).toContain(DEFAULT_OS_ADDRESSBASE_LICENSE)
		expect(collectionBody.description).toContain("os-addressbase")
	})
})

describe("createStatelessOGCEngine and createServeOGC lifecycle", () => {
	it("mounts grid collections, DGGS routes, and merged OGC OpenAPI tags via createStatelessOGCEngine", async () => {
		const engine = createStatelessOGCEngine()
		const app = createMailwomanAPI({}, { docInfo: MAILWOMAN_API_DOC_INFO, ogc: { engine } })

		const dggsResponse = await app.request("/dggs")

		expect(dggsResponse.status).toBe(200)

		const dggsBody = (await dggsResponse.json()) as { dggrs: Array<{ id: string }> }

		expect(dggsBody.dggrs.map((entry) => entry.id)).toEqual(["h3", "spatial-id-v1.2", "plus-codes", "digipin"])

		const merged = mergeOGCDocInfo(MAILWOMAN_API_DOC_INFO, undefined)

		expect(merged.tags?.map((tag) => tag.name)).toEqual(expect.arrayContaining(["capabilities", "data", "dggs"]))
	})

	it("reads search and ancestors from the active session inside slot.run across reload", async () => {
		let initialDisposed = false
		let secondAncestorsCalled = false

		const makeSession = (label: string, lat: number, lon: number, isInitial: boolean): GeocodeSession => {
			const stub: Record<string, unknown> = {
				services: {
					lookup: {
						ancestors: (id: number) => {
							if (isInitial && initialDisposed) {
								throw new Error("called ancestors on disposed initial session")
							}

							if (!isInitial) {
								secondAncestorsCalled = true
							}

							return [{ id, name: label, placetype: "locality" }]
						},
					},
					regionDatabases: { regions: () => [], for: () => ({}) },
					nationalSources: [],
					osm: null,
					forkEntity: { deps: {} },
					selection: { catalog: undefined },
				},
				geocode: async () => ({
					result: {
						input: label,
						formatted: label,
						components: [],
						hierarchy: [],
						country: "US",
						confidence: 0.9,
						resolution_tier: "admin",
						lat,
						lon,
						candidates: [
							{
								placeID: "wof:101736545",
								name: label,
								placetype: "locality",
								lat,
								lon,
								score: 1,
							},
						],
					},
				}),
				clearResolverCache: () => {},
				[Symbol.asyncDispose]: async () => {
					if (isInitial) {
						initialDisposed = true
					}
				},
			}

			return Object.assign(Object.create(null), stub)
		}

		await using slot = new GeocodeSessionSlot(makeSession("v1-session", 40.71, -74, true))
		using ogc = await createServeOGC(slot, { serveItems: false })

		await slot.replace(async () => makeSession("v2-session", 37.77, -122.42, false))

		expect(initialDisposed).toBe(true)

		const hits = await ogc.engine.search("San Francisco")

		expect(hits).toHaveLength(1)
		expect({ lat: hits[0]?.lat, lon: hits[0]?.lon }).toEqual({ lat: 37.77, lon: -122.42 })
		expect(secondAncestorsCalled).toBe(true)
	})
})
