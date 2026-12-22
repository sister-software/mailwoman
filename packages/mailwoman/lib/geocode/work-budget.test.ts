// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressTree } from "@mailwoman/core/decoder"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { LayerFreshnessPolicy, LayerTier } from "@mailwoman/core/layers"
import {
	type AddressPointLookup,
	type ResolvedPlace,
	type Resolver,
	type ResolverBackend,
	WORK_BUDGET_NODE_DEFAULT,
	WORK_BUDGET_WORKER_DEFAULT,
	WorkBudgetTracker,
} from "@mailwoman/core/resolver"
import { sleep } from "@mailwoman/core/utils/sleep"
import { createWOFResolver } from "@mailwoman/resolver"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { localAddressStatementRunner } from "@mailwoman/resolver-wof-sqlite/address/keys/local-runner"
import type { AddressStatementRunner } from "@mailwoman/resolver-wof-sqlite/address/keys/lookup"
import { AddressKeyPointLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/point-lookup"
import { AddressNameForm, type AddressRecord } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKey,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it, vi } from "vitest"

import { geocodeAddress } from "#geocode/core"
import {
	type LearnedRoutingDiagnostic,
	type LearnedSpanRetriever,
	runLearnedCorrectionRouting,
} from "#geocode/correction/learned-routing"
import { GEOCODE_SESSION_DEFAULTS } from "#geocode/options"

function makeAddressRecord(
	number: string,
	streetRaw: string,
	postcode: string,
	locality: string,
	lat: number,
	lon: number
): AddressRecord {
	const streetKey = normalizeStreetForKey(streetRaw)

	return {
		source: "usgov-nad",
		sourceRecordID: `nad-${number}-${lat}`,
		country: "US",
		subdivision: "US-WI",
		number,
		unit: null,
		streetRaw,
		streetKey,
		routeKey: canonicalizeRouteKey(streetKey),
		postcode,
		names: [
			{
				level: "locality",
				form: AddressNameForm.Written,
				value: locality,
				key: normalizeLocalityForKey(locality),
			},
		],
		adminCode: null,
		authority: null,
		lat,
		lon,
		placement: "rooftop",
	}
}

function makePlace(overrides: Partial<ResolvedPlace> & { id: number; name: string }): ResolvedPlace {
	return {
		placetype: "locality",
		country: "US",
		lat: 43.05,
		lon: -88.01,
		parent_id: null,
		score: 5,
		prominence: 5,
		population: 48_000,
		referential: 0.5,
		encyclopedic: 0.5,
		importance: 0.5,
		exactMatch: true,
		bbox: { minLat: 43, maxLat: 43.1, minLon: -88.1, maxLon: -87.9 },
		...overrides,
	}
}

function makeFixtureResolver(): Resolver {
	const wauwatosa = makePlace({ id: 85_950_101, name: "Wauwatosa", placetype: "locality" })
	const wisconsin = makePlace({ id: 85_688_517, name: "Wisconsin", placetype: "region" })
	const zip53213 = makePlace({ id: 900_053_213, name: "53213", placetype: "postalcode" })

	const backend: ResolverBackend = {
		findPlace: async (query) => {
			const text = query.text.toLowerCase()

			if (text === "wauwatosa") return [wauwatosa]

			if (text === "wi" || text === "wisconsin") return [wisconsin]

			if (text === "53213") return [zip53213]

			return []
		},
		ancestors: (id) => {
			if (id === wauwatosa.id || id === zip53213.id) {
				return [{ id: wisconsin.id, name: "Wisconsin", placetype: "region", country: "US" }]
			}

			return []
		},
	}

	return createWOFResolver(backend)
}

function makeParsedStreetTree(input: string, number: string, street: string): AddressTree {
	const numStart = input.indexOf(number)
	const streetStart = input.indexOf(street)
	const locStart = input.indexOf("Wauwatosa")
	const regStart = input.indexOf("WI")
	const pcStart = input.indexOf("53213")

	return {
		raw: input,
		roots: [
			{
				tag: "house_number",
				value: number,
				start: numStart,
				end: numStart + number.length,
				confidence: 0.99,
				children: [],
			},
			{
				tag: "street",
				value: street,
				start: streetStart,
				end: streetStart + street.length,
				confidence: 0.99,
				children: [],
			},
			{ tag: "locality", value: "Wauwatosa", start: locStart, end: locStart + 9, confidence: 0.99, children: [] },
			{ tag: "region", value: "WI", start: regStart, end: regStart + 2, confidence: 0.99, children: [] },
			{ tag: "postcode", value: "53213", start: pcStart, end: pcStart + 5, confidence: 0.99, children: [] },
		],
	}
}

async function buildFixtureAddressDB() {
	const dir = await temporaryDirectory("mw-geocode-budget-")

	await buildAddressLayer({
		records: (async function* () {
			yield makeAddressRecord("6840", "Blanchard St", "53213", "Wauwatosa", 43.0512, -87.9974)
			yield makeAddressRecord("100", "Elmwood Ave", "53213", "Wauwatosa", 43.0551, -87.9991)
		})(),
		sources: new Map([["usgov-nad", { license: "CC0-1.0", authority: null }]]),
		manifest: {
			name: "addresses-us-wi",
			version: "test",
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: "usgov-nad",
			sourceVintage: "test",
			buildCmd: "vitest",
			buildSHA: "0000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			createdAt: "2026-12-22T00:00:00Z",
		},
		lookupPath: dir.path("lookup.db"),
		detailPath: dir.path("detail.db"),
	})

	const lookupDB = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
	const detailDB = new DatabaseClient<unknown>(dir.path("detail.db"), { readOnly: true })

	return { dir, lookupDB, detailDB }
}

function makeDelayedAddressLookup(
	lookupDB: DatabaseClient<unknown>,
	detailDB: DatabaseClient<unknown>,
	delayMs: number
): AddressPointLookup {
	const wrap = (db: DatabaseClient<unknown>): AddressStatementRunner => {
		const base = localAddressStatementRunner(db)

		return {
			async query<Row>(sql: string, parameters: readonly (string | number)[]): Promise<Row[]> {
				if (delayMs > 0) {
					await sleep(delayMs)
				}

				return base.query<Row>(sql, parameters)
			},
		}
	}

	return new AddressKeyPointLookup(wrap(lookupDB), {
		country: "US",
		detail: wrap(detailDB),
	})
}

const stubClassifier = {
	parse: async (input: string): Promise<AddressTree> => ({ raw: input, roots: [] }),
}

describe("deterministic WorkBudget integration in geocodeAddress", () => {
	it("produces bit-identical results and identical workBudgetUsage under 25 ms vs 0 ms per-query SQLite delay", async () => {
		const { dir, lookupDB, detailDB } = await buildFixtureAddressDB()

		await using _dir = dir
		using _lookupDB = lookupDB
		using _detailDB = detailDB

		const fastAddressPoints = makeDelayedAddressLookup(lookupDB, detailDB, 0)
		const slowAddressPoints = makeDelayedAddressLookup(lookupDB, detailDB, 25)
		const resolver = makeFixtureResolver()

		const cases = [
			{
				label: "exact-hit",
				input: "6840 Blanchard St, Wauwatosa, WI 53213",
				tree: makeParsedStreetTree("6840 Blanchard St, Wauwatosa, WI 53213", "6840", "Blanchard St"),
				budget: WORK_BUDGET_WORKER_DEFAULT,
				expectedTier: "address_point",
				expectedTruncated: false,
			},
			{
				label: "fuzzy-recovery",
				input: "6840 Blanchrd St, Wauwatosa, WI 53213",
				tree: makeParsedStreetTree("6840 Blanchrd St, Wauwatosa, WI 53213", "6840", "Blanchrd St"),
				budget: WORK_BUDGET_WORKER_DEFAULT,
				expectedTier: "address_point",
				expectedTruncated: false,
			},
			{
				label: "tight-query-cap",
				input: "6840 Blanchrd St, Wauwatosa, WI 53213",
				tree: makeParsedStreetTree("6840 Blanchrd St, Wauwatosa, WI 53213", "6840", "Blanchrd St"),
				budget: { maxQueries: 2, maxRowsScanned: 500, maxRangeFetches: 16, maxFallbackPasses: 4 },
				expectedTier: "admin",
				expectedTruncated: true,
			},
		]

		for (const item of cases) {
			const fastTracker = new WorkBudgetTracker(item.budget)
			const slowTracker = new WorkBudgetTracker(item.budget)

			const fastResult = await geocodeAddress(item.input, {
				classifier: stubClassifier,
				resolver,
				placeCountry: "none",
				parsedTree: item.tree,
				databases: () => ({ addressPoints: fastAddressPoints }),
				workBudget: fastTracker,
			})

			const slowResult = await geocodeAddress(item.input, {
				classifier: stubClassifier,
				resolver,
				placeCountry: "none",
				parsedTree: item.tree,
				databases: () => ({ addressPoints: slowAddressPoints }),
				workBudget: slowTracker,
			})

			expect(slowResult, item.label).toEqual(fastResult)
			expect(slowTracker.snapshot(), item.label).toEqual(fastTracker.snapshot())
			expect(fastResult.resolution_tier, item.label).toBe(item.expectedTier)
			expect(fastTracker.snapshot().budgetTruncated, item.label).toBe(item.expectedTruncated)

			if (item.expectedTruncated) {
				expect(fastResult.diagnostics?.budget_truncated).toBe(true)
				expect(fastResult.diagnostics?.work_budget_usage).toEqual(fastTracker.snapshot())
				// Canonical parsed fields stay intact under truncation.
				expect(fastResult.street).toBe("Blanchrd St")
				expect(fastResult.house_number).toBe("6840")
				expect(fastResult.postcode).toBe("53213")
			} else {
				expect(fastResult.diagnostics).toBeUndefined()
			}
		}
	})

	it("stops hypothesis arbitration at maxFallbackPasses = 0 while preserving pass-1 top candidate", async () => {
		const input = "30 Rockefeller Plaza, New York, NY 10112"

		const venueTree: AddressTree = {
			raw: input,
			roots: [
				{ tag: "venue", value: "30 Rockefeller Plaza", start: 0, end: 20, confidence: 0.9, children: [] },
				{ tag: "locality", value: "New York", start: 22, end: 30, confidence: 0.98, children: [] },
				{ tag: "region", value: "NY", start: 32, end: 34, confidence: 0.99, children: [] },
				{ tag: "postcode", value: "10112", start: 35, end: 40, confidence: 0.99, children: [] },
			],
		}

		let resolveCalls = 0

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree) => {
				resolveCalls += 1

				const hasStreet = tree.roots.some((node) => node.tag === "street")

				return {
					...tree,
					roots: tree.roots.map((node) => {
						if (node.tag === "locality") {
							return {
								...node,
								placeID: "wof:85977539",
								lat: 40.7128,
								lon: -74.006,
								metadata: { resolver_country: "US", resolver_name: "New York" },
							}
						}

						if (hasStreet && node.tag === "street") {
							return {
								...node,
								metadata: {
									resolution_tier: "address_point",
									address_point: { lat: 40.7587, lon: -73.9787, source: "usgov-nad", release: "test" },
									uncertainty_m: 15,
								},
							}
						}

						return node
					}),
				}
			},
		}

		const zeroFallbackBudget = new WorkBudgetTracker({
			maxQueries: 64,
			maxRowsScanned: 50_000,
			maxRangeFetches: 128,
			maxFallbackPasses: 0,
		})

		const truncated = await geocodeAddress(input, {
			classifier: stubClassifier,
			resolver,
			placeCountry: "none",
			parsedTree: venueTree,
			workBudget: zeroFallbackBudget,
		})

		// Primary pass resolved New York admin candidate.
		// Hypothesis arbitration didn't run.
		expect(resolveCalls).toBe(1)
		expect(truncated.lat).toBeCloseTo(40.7128, 4)
		expect(truncated.resolution_tier).toBe("admin")
		expect(zeroFallbackBudget.snapshot().budgetTruncated).toBe(true)
		expect(zeroFallbackBudget.snapshot().fallbackPasses).toBe(0)
		expect(truncated.diagnostics?.budget_truncated).toBe(true)

		// With default Node budget, hypothesis arbitration runs and upgrades to the rooftop coordinate.
		resolveCalls = 0
		const defaultBudget = new WorkBudgetTracker(WORK_BUDGET_NODE_DEFAULT)

		const arbitrated = await geocodeAddress(input, {
			classifier: stubClassifier,
			resolver,
			placeCountry: "none",
			parsedTree: venueTree,
			workBudget: defaultBudget,
		})

		expect(resolveCalls).toBe(2)
		expect(arbitrated.resolution_tier).toBe("address_point")
		expect(arbitrated.lat).toBeCloseTo(40.7587, 4)
		expect(defaultBudget.snapshot().fallbackPasses).toBe(1)
		expect(defaultBudget.snapshot().budgetTruncated).toBe(false)
	})

	it("keeps learned switches false by default and stops opt-in learned routing when fallback budget is spent", async () => {
		expect(GEOCODE_SESSION_DEFAULTS.learnedRanker).toBe(false)
		expect(GEOCODE_SESSION_DEFAULTS.neuralSpanRetrieval).toBe(false)
		expect(GEOCODE_SESSION_DEFAULTS.corruptionHeadRouting).toBe(false)

		const embedSpy = vi.fn(async () => new Float32Array([1, 0, 0, 0]))
		const loadBlobSpy = vi.fn(async () => null)

		const retriever: LearnedSpanRetriever = {
			embedSpan: embedSpy,
			loadScopeBlob: loadBlobSpy,
		}

		const diagnostics: LearnedRoutingDiagnostic[] = []

		const spentBudget = new WorkBudgetTracker({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 32,
			maxFallbackPasses: 0,
		})

		const tree: AddressTree = {
			raw: "999 Unknown Rd, Wauwatosa, WI",
			roots: [
				{ tag: "house_number", value: "999", start: 0, end: 3, confidence: 0.9, children: [] },
				{ tag: "street", value: "Unknown Rd", start: 4, end: 14, confidence: 0.9, children: [] },
			],
		}

		const result = await geocodeAddress(tree.raw, {
			classifier: stubClassifier,
			resolver: makeFixtureResolver(),
			placeCountry: "none",
			parsedTree: tree,
		})

		const outcome = await runLearnedCorrectionRouting(result, tree, {
			neuralSpanRetrieval: true,
			spanEmbedRetriever: retriever,
			budget: spentBudget,
			onDiagnostic: (diag) => diagnostics.push(diag),
		})

		expect(outcome.invoked).toBe(false)
		expect(embedSpy).not.toHaveBeenCalled()
		expect(loadBlobSpy).not.toHaveBeenCalled()
		expect(spentBudget.snapshot().budgetTruncated).toBe(true)
		expect(diagnostics.some((d) => d.code === "work_budget_exhausted")).toBe(true)
	})
})
