// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A request's `defaultCountry` scopes that request's resolver and leaves the session's scope as it was.
 *
 *   Each run states the locale and country scope it answered under.
 *
 *   A session's coarse placer is the place-country service every runtime pipeline reads.
 */

import { walkNodes } from "@mailwoman/core/decoder"
import { WORK_BUDGET_NODE_DEFAULT, WORK_BUDGET_WORKER_DEFAULT } from "@mailwoman/core/resolver"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it, vi } from "vitest"

import {
	createLearnedRoutingTelemetry,
	isExactDeterministicMatch,
	type LearnedSpanRetriever,
} from "#geocode/correction/learned-routing"
import { createGeocodeSessionOptions, GEOCODE_DEFAULT_LOCALE } from "#geocode/options"
import { localeToCountry } from "#geocode/scope/country"
import { createGeocodeSession, type GeocodeRequestOptions } from "#geocode/session"

/**
 * The country the session reads off its default locale.
 */
const GEOCODE_DEFAULT_COUNTRY = localeToCountry(GEOCODE_DEFAULT_LOCALE)

const haveGazetteer = await pathExists(wofDatabasePath("candidate.db"))

describe.skipIf(!haveGazetteer)("a request's default country", () => {
	it("scopes that request, and the next request without one is unscoped again", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions({ countryScope: "none" }))

		const before = await session.geocode("Paris")
		const scoped = await session.geocode("Paris", { defaultCountry: "US" })
		const after = await session.geocode("Paris")

		expect({
			before: before.result.countryCode,
			scoped: scoped.result.countryCode,
			after: after.result.countryCode,
		}).toEqual({ before: "FR", scoped: "US", after: "FR" })

		expect(after.result).toEqual(before.result)
	}, 120_000)
})

describe.skipIf(!haveGazetteer)("the record of what a geocode ran under", () => {
	it("states the scope the resolver was given, its source, and why a locale's scope didn't filter", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions())

		const scopeOf = async (input: string, request?: GeocodeRequestOptions) =>
			(await session.geocode(input, request)).applied.countryScope

		const inferred = { country: GEOCODE_DEFAULT_COUNTRY, source: "inferred", strength: "hard" }

		// An address with no evidence of another country takes the locale's country as a filter.
		expect(await scopeOf("1600 Pennsylvania Avenue NW, Washington, DC 20500")).toEqual({
			resolver: inferred,
			withheld: null,
		})

		// Paris has US namesakes in Texas, Kentucky, and Tennessee.
		// Paris, France outranks them beyond the soft scope's bonus.
		expect(await scopeOf("100 Oak Blvd, Paris")).toEqual({
			resolver: null,
			withheld: { country: GEOCODE_DEFAULT_COUNTRY, reason: "larger_namesake_abroad" },
		})

		// A Singapore street and 6-digit postcode without the `S(...)` prefix has zero match inside the locale's country.
		expect(await scopeOf("10 Meragi Close, 487972")).toEqual({
			resolver: null,
			withheld: { country: GEOCODE_DEFAULT_COUNTRY, reason: "no_match_in_country" },
		})

		// The locale head reads a military address as the locale's country, so a miss keeps the scope.
		expect(await scopeOf("Unit 2050 Box 4190, DPO AP 96278")).toEqual({ resolver: inferred, withheld: null })

		expect(await scopeOf("Paris")).toEqual({
			resolver: null,
			withheld: { country: GEOCODE_DEFAULT_COUNTRY, reason: "bare_locality" },
		})

		expect(await scopeOf("SW1A 1AA")).toEqual({
			resolver: null,
			withheld: { country: GEOCODE_DEFAULT_COUNTRY, reason: "bare_postcode_format_conflict" },
		})

		// The locale head reads a British address, and the postcode's format excludes the locale's country.
		expect(await scopeOf("10 Downing Street, London SW1A 2AA")).toEqual({
			resolver: null,
			withheld: { country: GEOCODE_DEFAULT_COUNTRY, reason: "contradicting_evidence" },
		})

		expect(await scopeOf("Paris", { defaultCountry: "FR" })).toEqual({
			resolver: { country: "FR", source: "caller", strength: "hard" },
			withheld: null,
		})
	}, 120_000)

	it("answers abroad when the address shows the evidence, and in the locale's country when it shows none", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions())

		const countryOf = async (input: string) => (await session.geocode(input)).result.countryCode

		expect({
			namesake: await countryOf("1001 Boulevard Saint-Laurent, Montréal"),
			miss: await countryOf("10 Meragi Close S(487972)"),
			barePostcode: await countryOf("90210"),
			military: await countryOf("PSC 802 Box 74, APO AE 09499"),
		}).toEqual({ namesake: "CA", miss: "SG", barePostcode: GEOCODE_DEFAULT_COUNTRY, military: GEOCODE_DEFAULT_COUNTRY })
	}, 120_000)

	it("keeps the locale's country as a filter for every input under countryScope locale", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions({ countryScope: "locale" }))

		const run = await session.geocode("1001 Boulevard Saint-Laurent, Montréal")

		expect(run.applied.countryScope).toEqual({
			resolver: { country: GEOCODE_DEFAULT_COUNTRY, source: "caller", strength: "hard" },
			withheld: null,
		})

		expect(run.result.countryCode).toBe(GEOCODE_DEFAULT_COUNTRY)
	}, 120_000)

	it("states a locale the caller chose as the caller's, and zero scope under countryScope none", async () => {
		await using session = await createGeocodeSession(
			createGeocodeSessionOptions({ locale: GEOCODE_DEFAULT_LOCALE, countryScope: "none" })
		)

		expect((await session.geocode("1001 Boulevard Saint-Laurent, Montréal")).applied).toEqual({
			locale: { locale: GEOCODE_DEFAULT_LOCALE, source: "caller" },
			countryScope: { resolver: null, withheld: null },
		})
	}, 120_000)

	it("keeps an en-NZ inferred scope for NZ street addresses whose locality has a larger namesake abroad, while still yielding for foreign addresses", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions({ locale: "en-NZ" }))

		const orari = await session.geocode("2 Orari Station Road, Orari")
		const miramar = await session.geocode("69 Miramar North Road, Miramar")
		const london = await session.geocode("10 Downing Street, London")
		const toronto = await session.geocode("100 King St, Toronto")

		expect({
			orari: {
				country: orari.result.countryCode,
				tier: orari.result.resolution_tier,
				withheld: orari.applied.countryScope?.withheld,
			},
			miramar: {
				country: miramar.result.countryCode,
				tier: miramar.result.resolution_tier,
				withheld: miramar.applied.countryScope?.withheld,
			},
			london: {
				country: london.result.countryCode,
				withheld: london.applied.countryScope?.withheld,
			},
			toronto: {
				country: toronto.result.countryCode,
				withheld: toronto.applied.countryScope?.withheld,
			},
		}).toEqual({
			orari: { country: "NZ", tier: "address_point", withheld: null },
			miramar: { country: "NZ", tier: "address_point", withheld: null },
			london: { country: "GB", withheld: { country: "NZ", reason: "larger_namesake_abroad" } },
			toronto: { country: "CA", withheld: { country: "NZ", reason: "larger_namesake_abroad" } },
		})
	}, 120_000)
})

describe.skipIf(!haveGazetteer)("a session's coarse placer", () => {
	it("is the place-country service on its scope, with the full in-map distribution", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions({ countryScope: "none" }))

		// The session hands `geocodeAddress` this function as it is, so the resolver's anchor is its posterior.
		const placed = session.services.placeCountry?.("350 5th Ave, New York, NY 10118")

		expect(placed?.country).toBe("US")
		expect(Object.keys(placed?.posterior ?? {}).length).toBeGreaterThan(1)
	}, 120_000)

	it("is absent when the session's `placeCountry` option is off", async () => {
		await using session = await createGeocodeSession(
			createGeocodeSessionOptions({ countryScope: "none", placeCountry: false })
		)

		expect(session.services.placeCountry).toBeNull()
	}, 120_000)
})

describe.skipIf(!haveGazetteer)("a request's outcome fields", () => {
	// The id check runs before any layer is read, so the refusal shows the session holds the vocabulary.
	it("checks a request's outcome ids against the vocabulary every session loads", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions({ countryScope: "none" }))

		await expect(session.geocode("Mt. Tabor, Portland, Oregon", { outcomeFilter: ["not-a-kind"] })).rejects.toThrow(
			/"not-a-kind" isn't an outcome kind/
		)
	}, 120_000)
})

describe.skipIf(!haveGazetteer)("subregion containment and cross-cultural / overseas disambiguation (#3520)", () => {
	it("resolves subregion-tagged Lyon and Penang via child-place containment on the candidate gazetteer", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions({ countryScope: "none" }))

		const lyon = await session.resolveTree({
			raw: "La Croix-Rousse, Lyon",
			roots: [
				{
					tag: "subregion",
					value: "Lyon",
					start: 17,
					end: 21,
					confidence: 0.48,
					children: [
						{
							tag: "locality",
							value: "La Croix-Rousse",
							start: 0,
							end: 15,
							confidence: 0.83,
							children: [],
						},
					],
				},
			],
		})

		const penang = await session.resolveTree({
			raw: "Georgetown, Penang",
			roots: [
				{
					tag: "subregion",
					value: "Penang",
					start: 12,
					end: 18,
					confidence: 0.6,
					children: [
						{
							tag: "locality",
							value: "Georgetown",
							start: 0,
							end: 10,
							confidence: 0.9,
							children: [],
						},
					],
				},
			],
		})

		const lyonSub = lyon.roots[0]!
		const lyonLoc = lyonSub.children[0]!
		const penangSub = penang.roots[0]!
		const penangLoc = penangSub.children[0]!

		expect(lyonSub.placeID).toBe("wof:102072419")
		expect(lyonLoc.placeID).toBe("wof:1108946247")
		expect(lyonLoc.lat).toBeCloseTo(45.777471, 3)
		expect(lyonLoc.lon).toBeCloseTo(4.826535, 3)

		expect(penangSub.placeID).toBe("wof:85675127")
		expect(penangLoc.placeID).toBe("wof:102023367")
		expect(penangLoc.lat).toBeCloseTo(5.407652, 3)
		expect(penangLoc.lon).toBeCloseTo(100.308282, 3)
	}, 120_000)

	it("keeps explicit geographic containment ahead of script or locale priors for cross-cultural venues, enclaves, and overseas territories", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions())

		const geocode = async (input: string) => (await session.geocode(input)).result

		const [croixRousse, georgetown, bordeauxZip, bordeauxNoZip] = await Promise.all([
			geocode("La Croix-Rousse, Lyon"),
			geocode("Georgetown, Penang"),
			geocode("Bordeaux, St John 00830, USVI"),
			geocode("Bordeaux, St John, USVI"),
		])

		expect(croixRousse.countryCode).toBe("FR")
		expect(croixRousse.lat).toBeCloseTo(45.777, 2)
		expect(georgetown.countryCode).toBe("MY")
		expect(georgetown.lat).toBeCloseTo(5.408, 2)
		expect(bordeauxZip.countryCode).toBe("VI")
		expect(bordeauxZip.lat).toBeCloseTo(18.335, 2)
		expect(bordeauxNoZip.countryCode).toBe("VI")
		expect(bordeauxNoZip.lat).toBeCloseTo(18.34, 2)

		// Chinese restaurants and enclaves in western cities stay in their explicit western jurisdiction.
		const [pekingDuckNYC, sichuanSF, chinatownSF, littleItalyNY] = await Promise.all([
			geocode("北京烤鸭, 123 Pell St, New York, NY 10013"),
			geocode("四川飯店, San Francisco, CA"),
			geocode("Chinatown, San Francisco, CA"),
			geocode("Little Italy, New York, NY"),
		])

		expect(pekingDuckNYC.countryCode).toBe("US")
		expect(pekingDuckNYC.lat).toBeCloseTo(40.715, 2)
		expect(sichuanSF.countryCode).toBe("US")
		expect(sichuanSF.lat).toBeCloseTo(37.778, 2)
		expect(chinatownSF.countryCode).toBe("US")
		expect(chinatownSF.lat).toBeCloseTo(37.794, 2)
		expect(littleItalyNY.countryCode).toBe("US")
		expect(littleItalyNY.lat).toBeCloseTo(40.718, 2)

		// French overseas territories and former colonies resolve to their stated territory coordinates.
		const [martinique, senegal, quebec, reunion] = await Promise.all([
			geocode("Fort-de-France, Martinique"),
			geocode("Saint-Louis, Senegal"),
			geocode("Montréal, Québec"),
			geocode("Saint-Denis, 97400, France"),
		])

		expect(martinique.lat).toBeCloseTo(14.609, 2)
		expect(martinique.lon).toBeCloseTo(-61.073, 2)
		expect(senegal.countryCode).toBe("SN")
		expect(senegal.lat).toBeCloseTo(16.018, 2)
		expect(quebec.countryCode).toBe("CA")
		expect(quebec.lat).toBeCloseTo(45.573, 1)
		expect(reunion.lat).toBeCloseTo(-20.882, 2)
		expect(reunion.lon).toBeCloseTo(55.45, 2)
	}, 120_000)
})

describe.skipIf(!haveGazetteer)("extentAdminWinner session switch and admin_choice provenance (#3508)", () => {
	it("selects 10112 over New York and preserves Tonopah inside 89049 only when extentAdminWinner is enabled", async () => {
		await using offSession = await createGeocodeSession(createGeocodeSessionOptions({ extentAdminWinner: false }))
		await using onSession = await createGeocodeSession(createGeocodeSessionOptions({ extentAdminWinner: true }))

		const nyOff = (await offSession.geocode("New York, NY 10112")).result
		const nyOn = (await onSession.geocode("New York, NY 10112")).result

		expect(nyOff.resolution_tier).toBe("admin")
		expect(nyOff.lat).toBeCloseTo(40.68295, 3)
		expect(nyOff.admin_choice).toBeNull()

		expect(nyOn.resolution_tier).toBe("postcode")
		expect(nyOn.lat).toBeCloseTo(40.759167, 3)
		expect(nyOn.lon).toBeCloseTo(-73.979668, 3)

		expect(nyOn.admin_choice).toMatchObject({
			chosen_tier: "postcode",
			chosen_name: "10112",
			over_tier: "locality",
			rule: "smaller_extent",
			containment: "point_in_bbox",
		})

		const tonopahOff = (await offSession.geocode("99999 Nonexistent Rd, Tonopah, NV 89049")).result
		const tonopahOn = (await onSession.geocode("99999 Nonexistent Rd, Tonopah, NV 89049")).result

		expect(tonopahOff.resolution_tier).toBe("admin")
		expect(tonopahOff.lat).toBeCloseTo(38.364434, 3)
		expect(tonopahOff.admin_choice).toBeNull()

		expect(tonopahOn.resolution_tier).toBe("admin")
		expect(tonopahOn.lat).toBeCloseTo(38.082202, 3)
		expect(tonopahOn.lon).toBeCloseTo(-117.227635, 3)

		expect(tonopahOn.admin_choice).toMatchObject({
			chosen_tier: "locality",
			chosen_name: "Tonopah",
			over_tier: "postcode",
			rule: "smaller_extent",
			containment: "point_in_bbox",
		})
	}, 120_000)
})

describe.skipIf(!haveGazetteer)("deterministic WorkBudget session telemetry and non-truncation (#4116)", () => {
	it("completes normal multi-country panel queries with budgetTruncated false under both Node and Worker presets", async () => {
		await using session = await createGeocodeSession(createGeocodeSessionOptions({ trace: true }))

		const panel = [
			"1600 Pennsylvania Avenue NW, Washington, DC 20500",
			"350 5th Ave, New York, NY 10118",
			"1 Infinite Loop, Cupertino, CA 95014",
			"10 Downing Street, London SW1A 2AA",
			"221B Baker Street, London NW1 6XE",
			"55 Rue du Faubourg Saint-Honoré, 75008 Paris, France",
			"1001 Boulevard Saint-Laurent, Montréal",
			"10 Meragi Close S(487972)",
			"Paris",
			"90210",
			"SW1A 1AA",
			"Unit 2050 Box 4190, DPO AP 96278",
		]

		for (const input of panel) {
			const nodeRun = await session.geocode(input, { workBudget: WORK_BUDGET_NODE_DEFAULT })
			const workerRun = await session.geocode(input, { workBudget: WORK_BUDGET_WORKER_DEFAULT })

			expect(nodeRun.budgetTruncated, `node preset truncated on: ${input}`).toBe(false)
			expect(workerRun.budgetTruncated, `worker preset truncated on: ${input}`).toBe(false)
			expect(nodeRun.workBudgetUsage.budgetTruncated).toBe(false)
			expect(workerRun.workBudgetUsage.budgetTruncated).toBe(false)
			expect(nodeRun.trace?.budgetTruncated).toBe(false)
			expect(nodeRun.trace?.workBudgetUsage).toEqual(nodeRun.workBudgetUsage)
			expect(workerRun.trace?.budgetTruncated).toBe(false)
			expect(workerRun.trace?.workBudgetUsage).toEqual(workerRun.workBudgetUsage)
			expect(workerRun.result).toEqual(nodeRun.result)
		}
	}, 120_000)

	it("avoids inner fallback-pass double-charging across multi-country sample addresses and Redmond #7", async () => {
		await using session = await createGeocodeSession(
			createGeocodeSessionOptions({ includeStandardized: true, countryScope: "none" })
		)

		const nonTruncatedNodeSamples = [
			"Rathausmarkt 1, Hamburg, Hamburg 20095",
			"10 Rue de la République, 75008 Paris",
			"Via Roma 12, Trastevere, 00153 Roma",
			"BLK 407 PASIR RIS DR 6 #07-115 SINGAPORE 510407",
		]

		for (const input of nonTruncatedNodeSamples) {
			const run = await session.geocode(input, {
				workBudget: WORK_BUDGET_NODE_DEFAULT,
				excludeOSMSources: true,
			})

			expect(run.budgetTruncated, `node preset truncated on: ${input}`).toBe(false)
			expect(run.workBudgetUsage.firstDeniedOperation, input).toBeNull()
			// Up to 4 deterministic fallback passes plus at most 1 default-on learned routing pass.
			expect(run.workBudgetUsage.fallbackPasses, input).toBeLessThanOrEqual(5)
		}

		// Redmond #7 misses US-WA rooftop and scans namesake localities without double-charging fallback passes.
		const redmondInput = `1 ${"MICROS"}${"FT"} WAY\nREDMOND WA`

		const redmond = await session.geocode(redmondInput, {
			workBudget: WORK_BUDGET_NODE_DEFAULT,
			excludeOSMSources: true,
		})

		expect(redmond.workBudgetUsage.fallbackPasses).toBeLessThanOrEqual(3)

		if (redmond.budgetTruncated) {
			expect(redmond.workBudgetUsage.firstDeniedOperation).toBe("query")
			expect(redmond.result.standardized?.action).not.toBe("FIX")
		}
	}, 120_000)

	it("returns zero ODbL overture or osm candidates on Huambo when excludeOSMSources is true", async () => {
		await using session = await createGeocodeSession(
			createGeocodeSessionOptions({ includeStandardized: false, countryScope: "none" })
		)

		const run = await session.geocode("Huambo", {
			excludeOSMSources: true,
			allowOSMStandardization: false,
		})

		expect(run.result.candidates.length).toBeGreaterThan(0)

		for (const cand of run.result.candidates) {
			expect(cand.placeID ?? "").not.toMatch(/^(?:overture|overture-postal|ni-osm|osm|openstreetmap):/iu)
		}
	}, 60_000)
})

function hasResolvedNodeMetadata(tree: AddressTree): boolean {
	for (const node of walkNodes(tree.roots)) {
		if (
			node.metadata?.["address_point"] != null ||
			node.metadata?.["resolver_exact_match"] != null ||
			node.metadata?.["resolver_fuzzy_match"] != null
		) {
			return true
		}
	}

	return false
}

function makeTestRankerArtifact(): LearnedCandidateRankerArtifact {
	return {
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
		featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
		model: {
			base: 0,
			lr: 1,
			trees: [{ f: 0, thr: 0.5, lo: { leaf: 0.5 }, hi: { leaf: -1 } }],
		},
		calibrator: { xs: [0, 0.5, 1], ys: [0.1, 0.5, 0.9] },
		fixThreshold: 0.95,
		confirmThreshold: 0.4,
		provenance: {
			trainedAt: "2026-12-23T00:00:00.000Z",
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			trainQueryCount: 10,
			trainRowCount: 20,
			calibrationQueryCount: 10,
			retrieverVersion: "span-embed-v1",
			quantizationMode: "rbq1-8bit",
			zeroODbLAttested: true,
			excludedSources: ["openstreetmap"],
			calibrationECE: 0.01,
			calibrationBrier: 0.01,
			lockedPrecisionAtFixThreshold: 0.99,
			targetFixPrecision: 0.98,
		},
	}
}

describe.skipIf(!haveGazetteer)("GeocodeRun.resolvedTree and exact-path short-circuit agreement (#4079)", () => {
	it("carries resolved metadata distinct from parsed tree and matches finalizeLearned on exact and non-exact inputs", async () => {
		const rankerArtifact = makeTestRankerArtifact()
		const embedSpy = vi.fn(async () => new Float32Array(16))
		const blobSpy = vi.fn(async () => null)

		const retriever: LearnedSpanRetriever = {
			embedSpan: embedSpy,
			loadScopeBlob: blobSpy,
		}

		await using session = await createGeocodeSession(
			createGeocodeSessionOptions({
				includeStandardized: true,
				learnedRankerArtifact: rankerArtifact,
				spanEmbedRetriever: retriever,
				retrievalTopK: 8,
			})
		)

		const panel = [
			"18 Rue des Papillons, 98859 Koné",
			"33 Ubi Avenue 3 S(408868)",
			"1600 Pennsylvania Avenue NW, Washington, DC 20500",
			"Redmund, WA",
		]

		for (const input of panel) {
			embedSpy.mockClear()
			blobSpy.mockClear()

			const detRun = await session.geocode(input, {
				includeStandardized: true,
				excludeOSMSources: true,
				allowOSMStandardization: false,
				learnedRanker: false,
				neuralSpanRetrieval: false,
				corruptionHeadRouting: false,
			})

			expect(hasResolvedNodeMetadata(detRun.tree), `parsed tree should lack resolved metadata on ${input}`).toBe(false)

			expect(hasResolvedNodeMetadata(detRun.resolvedTree), `resolvedTree should carry metadata on ${input}`).toBe(true)
			expect("resolvedTree" in detRun.result).toBe(false)

			const isDeterministicExact = isExactDeterministicMatch(detRun.result, detRun.resolvedTree)
			const rowTelemetry = createLearnedRoutingTelemetry()

			await session.geocode(input, {
				includeStandardized: true,
				excludeOSMSources: true,
				allowOSMStandardization: false,
				learnedRanker: true,
				neuralSpanRetrieval: true,
				corruptionHeadRouting: false,
				learnedRoutingTelemetry: rowTelemetry,
			})

			expect(rowTelemetry.exactPathShortCircuited, `short-circuit parity on ${input}`).toBe(isDeterministicExact)

			if (isDeterministicExact) {
				expect(rowTelemetry.gbdtRankerCalls, `gbdt calls on ${input}`).toBe(0)
				expect(rowTelemetry.spanEmbedCalls, `embed calls on ${input}`).toBe(0)
				expect(rowTelemetry.rabitqBlobReads, `rbq1 reads on ${input}`).toBe(0)
				expect(rowTelemetry.detailDBReads, `detail reads on ${input}`).toBe(0)
				expect(rowTelemetry.constrainedDecodeCalls ?? 0, `constrained calls on ${input}`).toBe(0)
				expect(rowTelemetry.rankerVetoCalls ?? 0, `veto calls on ${input}`).toBe(0)
				expect(embedSpy).not.toHaveBeenCalled()
				expect(blobSpy).not.toHaveBeenCalled()
			} else {
				expect(rowTelemetry.spanEmbedCalls, `non-exact embed call on ${input}`).toBeGreaterThan(0)
			}

			if (input === "Redmund, WA") {
				const hasFuzzy = [...walkNodes(detRun.resolvedTree.roots)].some(
					(node) => node.metadata?.["resolver_fuzzy_match"] === true
				)

				expect(hasFuzzy).toBe(true)
				expect(isDeterministicExact).toBe(false)
			}
		}
	}, 120_000)
})
