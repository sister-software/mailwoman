// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LicenseObligation } from "@mailwoman/license/obligations"
import { describe, expect, it } from "vitest"

import { classifyHeadroomCase } from "#tools/eval-harness/correction/headroom"
import { fieldValueEquals, postcodeMatches } from "#tools/eval-harness/correction/headroom/projection"
import { summarizeHeadroomAudit, summarizeHeadroomSubset } from "#tools/eval-harness/correction/headroom/summary"
import {
	assertNotConfirmSplitPath,
	classifyScriptDirection,
	GroundTruthKind,
	type HeadroomCaseTruth,
	type HeadroomGeocodeObservation,
	HeadroomOutcome,
	ScriptDirection,
} from "#tools/eval-harness/correction/headroom/types"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	FieldChangeKind,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

function makeEvalCase(
	overrides: Partial<CorrectionEvalCase> & Pick<CorrectionEvalCase, "caseID" | "input">
): CorrectionEvalCase {
	return {
		source: "headroom-fixture",
		country: "US",
		script: "Latin",
		category: CorrectionCategory.Clean,
		entityGroupID: `ent:${overrides.caseID}`,
		linkedAliasGroupIDs: [],
		acceptableRecordIDs: [],
		expectAbstain: false,
		acceptableFieldChanges: [],
		expectedComponents: null,
		addressKey: null,
		atlas_searchable: AtlasSearchableStatus.Unverified,
		atlasEvidence: null,
		trainingExposure: TrainingExposureStatus.Unknown,
		trainingExposureEvidence: null,
		pinnedSplit: null,
		notes: null,
		...overrides,
	}
}

function makeTruth(overrides: Partial<HeadroomCaseTruth> = {}): HeadroomCaseTruth {
	return {
		wofRecord: null,
		truthLat: null,
		truthLon: null,
		truthGeohash10: null,
		coordinateToleranceM: null,
		expectTier: null,
		expectPlaceName: null,
		defaultCountry: null,
		allowedAddressLayerInstalled: false,
		nearbyAddressRecordFound: null,
		expectedScopeInCandidateDB: null,
		...overrides,
	}
}

function makeObs(overrides: Partial<HeadroomGeocodeObservation> = {}): HeadroomGeocodeObservation {
	return {
		lat: 47.674,
		lon: -122.1215,
		countryCode: "US",
		resolution_tier: "admin",
		epistemic_status: "designated",
		coordinate_source: null,
		hierarchy: [
			{
				tag: "locality",
				value: "Redmond",
				name: "Redmond",
				placeID: "wof:101730401",
				in_winner_lineage: true,
			},
		],
		candidates: [
			{
				name: "Redmond",
				tag: "locality",
				placetype: "locality",
				lat: 47.674,
				lon: -122.1215,
				countryCode: "US",
				placeID: "wof:101730401",
			},
		],
		positions: null,
		unfollowed_components: null,
		components: { locality: "Redmond", region: "WA" },
		street: null,
		house_number: null,
		postcode: null,
		locality: "Redmond",
		region: "WA",
		standardized: {
			action: "ACCEPT",
			basis: "admin",
			formatted: "REDMOND WA",
			single_line: "REDMOND WA",
			components: { locality: "REDMOND", region: "WA" },
			corrections: [],
			record_source: {
				source: "whosonfirst",
				license: "CC0-1.0",
				obligations: [],
			},
		},
		latencyMs: 5,
		...overrides,
	}
}

describe("correction/headroom", () => {
	it("refuses confirm.jsonl by default and allows dev.jsonl or explicit override", () => {
		expect(() => assertNotConfirmSplitPath("/mnt/mw/eval/correction-splits/v1/confirm.jsonl")).toThrow(
			/Refusing to read single-use confirmation split/u
		)

		expect(() => assertNotConfirmSplitPath("CONFIRM.JSONL")).toThrow(/confirm/iu)

		expect(() => assertNotConfirmSplitPath("/mnt/mw/eval/correction-splits/v1/dev.jsonl")).not.toThrow()

		expect(() =>
			assertNotConfirmSplitPath("/mnt/mw/eval/correction-splits/v1/confirm.jsonl", { allowConfirm: true })
		).not.toThrow()
	})

	it("classifies RTL and LTR script directions", () => {
		expect(classifyScriptDirection("Arabic")).toBe(ScriptDirection.RTL)
		expect(classifyScriptDirection("Hebrew")).toBe(ScriptDirection.RTL)
		expect(classifyScriptDirection("Latin")).toBe(ScriptDirection.LTR)
		expect(classifyScriptDirection("Cyrillic")).toBe(ScriptDirection.LTR)
		expect(classifyScriptDirection("Han")).toBe(ScriptDirection.LTR)
	})

	it("classifies every first-failure bucket on WOF record cases", () => {
		const baseCase = makeEvalCase({
			caseID: "wof-case",
			input: "Lagonda, Pennsylvania",
			country: "US",
			acceptableRecordIDs: ["wof:420540023"],
			atlas_searchable: AtlasSearchableStatus.Searchable,
		})

		const presentTruth = makeTruth({
			wofRecord: {
				wofID: 420_540_023,
				present: true,
				country: "US",
				placetype: "locality",
				name: "Lagonda",
				lat: 40.15,
				lon: -80.25,
			},
		})

		// 1. pass
		const passRes = classifyHeadroomCase(
			baseCase,
			makeObs({
				hierarchy: [
					{ tag: "locality", value: "Lagonda", name: "Lagonda", placeID: "wof:420540023", in_winner_lineage: true },
				],
				candidates: [
					{
						name: "Lagonda",
						tag: "locality",
						placetype: "locality",
						lat: 40.15,
						lon: -80.25,
						countryCode: "US",
						placeID: "wof:420540023",
					},
				],
			}),
			presentTruth
		)

		expect(passRes.outcome).toBe(HeadroomOutcome.Pass)
		expect(passRes.top1Hit).toBe(true)
		expect(passRes.topKHit).toBe(true)
		expect(passRes.groundTruthKind).toBe(GroundTruthKind.WOFRecord)

		// 2. missing_record (verified absent from candidate.db)
		const missingRecordRes = classifyHeadroomCase(
			baseCase,
			makeObs({ lat: null, lon: null, candidates: [], hierarchy: [] }),
			makeTruth({
				wofRecord: {
					wofID: 420_540_023,
					present: false,
					country: "US",
					placetype: "locality",
					name: null,
					lat: null,
					lon: null,
				},
			})
		)

		expect(missingRecordRes.outcome).toBe(HeadroomOutcome.MissingRecord)
		expect(missingRecordRes.top1Hit).toBe(false)
		expect(missingRecordRes.topKHit).toBe(false)

		// 3. wrong_scope (resolved CO instead of US, acceptable not surfaced in scope)
		const wrongScopeRes = classifyHeadroomCase(
			baseCase,
			makeObs({
				countryCode: "CO",
				hierarchy: [
					{
						tag: "locality",
						value: "Pensilvania",
						name: "Pensilvania",
						placeID: "wof:421179487",
						in_winner_lineage: true,
					},
				],
				candidates: [
					{
						name: "Pensilvania",
						tag: "locality",
						placetype: "locality",
						lat: 5.38,
						lon: -75.16,
						countryCode: "CO",
						placeID: "wof:421179487",
					},
				],
			}),
			presentTruth
		)

		expect(wrongScopeRes.outcome).toBe(HeadroomOutcome.WrongScope)
		expect(wrongScopeRes.top1Hit).toBe(false)
		expect(wrongScopeRes.topKHit).toBe(false)

		// 4. missing_top_k_candidate (resolved right country US, reachable record absent from top-K)
		const missingTopKRes = classifyHeadroomCase(
			baseCase,
			makeObs({
				countryCode: "US",
				hierarchy: [
					{
						tag: "region",
						value: "Pennsylvania",
						name: "Pennsylvania",
						placeID: "wof:85688481",
						in_winner_lineage: true,
					},
				],
				candidates: [
					{
						name: "Pennsylvania",
						tag: "region",
						placetype: "region",
						lat: 40.9,
						lon: -77.8,
						countryCode: "US",
						placeID: "wof:85688481",
					},
				],
			}),
			presentTruth
		)

		expect(missingTopKRes.outcome).toBe(HeadroomOutcome.MissingTopKCandidate)
		expect(missingTopKRes.top1Hit).toBe(false)
		expect(missingTopKRes.topKHit).toBe(false)

		// 5. ranking_error (acceptable record is in top-K, yet top-1 selected another)
		const rankingErrRes = classifyHeadroomCase(
			baseCase,
			makeObs({
				countryCode: "US",
				hierarchy: [
					{ tag: "locality", value: "Lagonda", name: "Lagonda OH", placeID: "wof:999999", in_winner_lineage: true },
				],
				candidates: [
					{
						name: "Lagonda OH",
						tag: "locality",
						placetype: "locality",
						lat: 39.9,
						lon: -83.8,
						countryCode: "US",
						placeID: "wof:999999",
					},
					{
						name: "Lagonda",
						tag: "locality",
						placetype: "locality",
						lat: 40.15,
						lon: -80.25,
						countryCode: "US",
						placeID: "wof:420540023",
					},
				],
			}),
			presentTruth
		)

		expect(rankingErrRes.outcome).toBe(HeadroomOutcome.RankingError)
		expect(rankingErrRes.top1Hit).toBe(false)
		expect(rankingErrRes.topKHit).toBe(true)

		// 6. abstention (acceptable record surfaced in candidates yet geocoder returned null coordinate)
		const abstentionRes = classifyHeadroomCase(
			baseCase,
			makeObs({
				lat: null,
				lon: null,
				epistemic_status: "unresolved",
				hierarchy: [],
				candidates: [
					{
						name: "Lagonda",
						tag: "locality",
						placetype: "locality",
						lat: 40.15,
						lon: -80.25,
						countryCode: "US",
						placeID: "wof:420540023",
					},
				],
			}),
			presentTruth
		)

		expect(abstentionRes.outcome).toBe(HeadroomOutcome.Abstention)
		expect(abstentionRes.top1Hit).toBe(false)
		expect(abstentionRes.topKHit).toBe(true)

		// 7. incorrect_field_projection (matched top-1 record, yet leaked OSM share-alike or corrupted clean input)
		const osmLeakRes = classifyHeadroomCase(
			baseCase,
			makeObs({
				hierarchy: [
					{ tag: "locality", value: "Lagonda", name: "Lagonda", placeID: "wof:420540023", in_winner_lineage: true },
				],
				candidates: [
					{
						name: "Lagonda",
						tag: "locality",
						placetype: "locality",
						lat: 40.15,
						lon: -80.25,
						countryCode: "US",
						placeID: "wof:420540023",
					},
				],
				standardized: {
					action: "ACCEPT",
					basis: "admin",
					formatted: "LAGONDA PA",
					single_line: "LAGONDA PA",
					components: { locality: "LAGONDA" },
					corrections: [],
					record_source: {
						source: "openstreetmap:us",
						license: "ODbL-1.0",
						obligations: [LicenseObligation.ShareAlike],
					},
				},
			}),
			presentTruth,
			{ enforceNoShareAlike: true }
		)

		expect(osmLeakRes.outcome).toBe(HeadroomOutcome.IncorrectFieldProjection)
		expect(osmLeakRes.projectionIssueCode).toBe("osm_share_alike_leak")
		expect(osmLeakRes.top1Hit).toBe(true)
		expect(osmLeakRes.topKHit).toBe(true)
	})

	it("classifies coordinate-truth cases using tolerance and nearby address-layer reachability", () => {
		const messyCase = makeEvalCase({
			caseID: "messy-streets:1",
			source: "messy-streets",
			input: "15860 NE One Microwsoft, Redmond WA",
			country: "US",
			category: CorrectionCategory.MixedError,
		})

		// Pass within 100 m
		const closeRes = classifyHeadroomCase(
			messyCase,
			makeObs({ lat: 47.6421, lon: -122.1369, resolution_tier: "address_point" }),
			makeTruth({
				truthLat: 47.642,
				truthLon: -122.1369,
				coordinateToleranceM: 100,
				allowedAddressLayerInstalled: true,
				nearbyAddressRecordFound: true,
			})
		)

		expect(closeRes.outcome).toBe(HeadroomOutcome.Pass)
		expect(closeRes.within100m).toBe(true)
		expect(closeRes.within1km).toBe(true)

		// In-scope (>100 m, <25 km) miss where a 220 m address record is present in the loaded layer.
		const reachableMiss = classifyHeadroomCase(
			messyCase,
			makeObs({ lat: 47.674, lon: -122.1215, resolution_tier: "admin" }),
			makeTruth({
				truthLat: 47.642,
				truthLon: -122.1369,
				coordinateToleranceM: 100,
				allowedAddressLayerInstalled: true,
				nearbyAddressRecordFound: true,
			})
		)

		expect(reachableMiss.outcome).toBe(HeadroomOutcome.MissingTopKCandidate)
		expect(reachableMiss.within100m).toBe(false)

		// In-scope miss where no address record exists within 220 m in the loaded layer.
		const absentMiss = classifyHeadroomCase(
			messyCase,
			makeObs({ lat: 47.674, lon: -122.1215, resolution_tier: "admin" }),
			makeTruth({
				truthLat: 47.642,
				truthLon: -122.1369,
				coordinateToleranceM: 100,
				allowedAddressLayerInstalled: true,
				nearbyAddressRecordFound: false,
			})
		)

		expect(absentMiss.outcome).toBe(HeadroomOutcome.MissingRecord)

		// Missing required repair on a conflict case -> incorrect_field_projection
		const conflictCase = makeEvalCase({
			caseID: "conflict:1",
			input: "EH1 1AA London",
			country: "GB",
			category: CorrectionCategory.MixedError,
			expectedComponents: { locality: "London", postcode: "EH1 1AA" },
			acceptableFieldChanges: [{ field: "postcode", from: null, to: null, kind: FieldChangeKind.PostcodeRepair }],
		})

		const conflictRes = classifyHeadroomCase(
			conflictCase,
			makeObs({
				countryCode: "GB",
				locality: "London",
				postcode: "EH1 1AA",
				hierarchy: [
					{ tag: "locality", value: "London", name: "London", placeID: "wof:101750367", in_winner_lineage: true },
				],
				candidates: [
					{
						name: "London",
						tag: "locality",
						placetype: "locality",
						lat: 51.5,
						lon: -0.1,
						countryCode: "GB",
						placeID: "wof:101750367",
					},
				],
			}),
			makeTruth()
		)

		expect(conflictRes.outcome).toBe(HeadroomOutcome.IncorrectFieldProjection)
		expect(conflictRes.projectionIssueCode).toBe("missing_required_postcode_repair")

		// Coordinate within tolerance but below expected address_point tier in an uncovered country.
		const gbTierMiss = classifyHeadroomCase(
			makeEvalCase({
				caseID: "gauntlet:gb-tier-miss",
				source: "gauntlet-regression",
				input: "10 Downing Street, London SW1A 2AA",
				country: "GB",
			}),
			makeObs({
				countryCode: "GB",
				lat: 51.5034,
				lon: -0.1276,
				resolution_tier: "postcode",
				candidates: [
					{
						name: "SW1A 2AA",
						tag: "postcode",
						placetype: "postalcode",
						lat: 51.5034,
						lon: -0.1276,
						countryCode: "GB",
						placeID: "codepoint:1",
					},
				],
			}),
			makeTruth({
				truthLat: 51.5034,
				truthLon: -0.1276,
				coordinateToleranceM: 2000,
				expectTier: "address_point",
				allowedAddressLayerInstalled: false,
			})
		)

		expect(gbTierMiss.outcome).toBe(HeadroomOutcome.MissingRecord)
		expect(gbTierMiss.topKHit).toBe(false)

		// Grid reference tier with empty standardized postal lines still passes
		const gridRefPass = classifyHeadroomCase(
			makeEvalCase({
				caseID: "gauntlet:grid-ref",
				source: "gauntlet-regression",
				input: "zfxy:20/-2/931389/412906",
				country: "JP",
			}),
			makeObs({
				countryCode: null,
				lat: 35.68,
				lon: 139.76,
				resolution_tier: "spatial_id",
				candidates: [],
				hierarchy: [],
				standardized: {
					action: "ABSTAIN",
					basis: "input_only",
					formatted: "",
					single_line: "",
					components: {},
					corrections: [],
					record_source: null,
				},
			}),
			makeTruth({
				truthLat: 35.68,
				truthLon: 139.76,
				coordinateToleranceM: 100,
			})
		)

		expect(gridRefPass.outcome).toBe(HeadroomOutcome.Pass)
	})

	it("computes Recall@1, Recall@K, and Recall@K - Recall@1 headroom on identical denominators", () => {
		const presentTruth = makeTruth({
			wofRecord: { wofID: 1, present: true, country: "US", placetype: "locality", name: "A", lat: 40, lon: -80 },
		})

		const absentTruth = makeTruth({
			wofRecord: { wofID: 2, present: false, country: "US", placetype: "locality", name: null, lat: null, lon: null },
		})

		const rows = [
			// 2 passes (top1=true, topK=true)
			classifyHeadroomCase(
				makeEvalCase({ caseID: "c1", input: "A", acceptableRecordIDs: ["wof:1"] }),
				makeObs({
					hierarchy: [{ tag: "locality", value: "A", name: "A", placeID: "wof:1", in_winner_lineage: true }],
					candidates: [
						{
							name: "A",
							tag: "locality",
							placetype: "locality",
							lat: 40,
							lon: -80,
							countryCode: "US",
							placeID: "wof:1",
						},
					],
				}),
				presentTruth
			),
			classifyHeadroomCase(
				makeEvalCase({ caseID: "c2", input: "A2", acceptableRecordIDs: ["wof:1"] }),
				makeObs({
					hierarchy: [{ tag: "locality", value: "A", name: "A", placeID: "wof:1", in_winner_lineage: true }],
					candidates: [
						{
							name: "A",
							tag: "locality",
							placetype: "locality",
							lat: 40,
							lon: -80,
							countryCode: "US",
							placeID: "wof:1",
						},
					],
				}),
				presentTruth
			),
			// 1 ranking_error (top1=false, topK=true)
			classifyHeadroomCase(
				makeEvalCase({
					caseID: "c3",
					input: "A3",
					category: CorrectionCategory.MixedError,
					acceptableRecordIDs: ["wof:1"],
				}),
				makeObs({
					hierarchy: [{ tag: "locality", value: "B", name: "B", placeID: "wof:9", in_winner_lineage: true }],
					candidates: [
						{
							name: "B",
							tag: "locality",
							placetype: "locality",
							lat: 41,
							lon: -81,
							countryCode: "US",
							placeID: "wof:9",
						},
						{
							name: "A",
							tag: "locality",
							placetype: "locality",
							lat: 40,
							lon: -80,
							countryCode: "US",
							placeID: "wof:1",
						},
					],
				}),
				presentTruth
			),
			// 1 missing_top_k_candidate (top1=false, topK=false)
			classifyHeadroomCase(
				makeEvalCase({
					caseID: "c4",
					input: "A4",
					script: "Arabic",
					category: CorrectionCategory.Transliterated,
					acceptableRecordIDs: ["wof:1"],
				}),
				makeObs({
					hierarchy: [{ tag: "locality", value: "B", name: "B", placeID: "wof:9", in_winner_lineage: true }],
					candidates: [
						{
							name: "B",
							tag: "locality",
							placetype: "locality",
							lat: 41,
							lon: -81,
							countryCode: "US",
							placeID: "wof:9",
						},
					],
				}),
				presentTruth
			),
			// 1 wrong_scope (excluded from routedQueries, included in eligibleQueries)
			classifyHeadroomCase(
				makeEvalCase({ caseID: "c5", input: "A5", country: "US", acceptableRecordIDs: ["wof:1"] }),
				makeObs({
					countryCode: "CA",
					hierarchy: [{ tag: "locality", value: "C", name: "C", placeID: "wof:8", in_winner_lineage: true }],
					candidates: [
						{
							name: "C",
							tag: "locality",
							placetype: "locality",
							lat: 45,
							lon: -75,
							countryCode: "CA",
							placeID: "wof:8",
						},
					],
				}),
				presentTruth
			),
			// 1 missing_record (excluded from eligibleQueries and routedQueries)
			classifyHeadroomCase(
				makeEvalCase({ caseID: "c6", input: "Missing", acceptableRecordIDs: ["wof:2"] }),
				makeObs({ lat: null, lon: null, hierarchy: [], candidates: [] }),
				absentTruth
			),
		]

		const subset = summarizeHeadroomSubset(rows)

		expect(subset.totalQueries).toBe(6)
		expect(subset.eligibleQueries).toBe(5)
		expect(subset.routedQueries).toBe(4)

		// Shared denominators for Recall@1 vs Recall@K
		expect(subset.recall.overTotal.denominator).toBe(6)
		expect(subset.recall.overTotal.top1Hits).toBe(2)
		expect(subset.recall.overTotal.topKHits).toBe(3)
		expect(subset.recall.overTotal.headroomCount).toBe(1)
		expect(subset.recall.overTotal.headroom).toBeCloseTo(1 / 6, 10)

		expect(subset.recall.overEligible.denominator).toBe(5)
		expect(subset.recall.overEligible.recallAt1).toBeCloseTo(2 / 5, 10)
		expect(subset.recall.overEligible.recallAtK).toBeCloseTo(3 / 5, 10)
		expect(subset.recall.overEligible.headroom).toBeCloseTo(1 / 5, 10)

		expect(subset.recall.overRouted.denominator).toBe(4)
		expect(subset.recall.overRouted.recallAt1).toBeCloseTo(2 / 4, 10)
		expect(subset.recall.overRouted.recallAtK).toBeCloseTo(3 / 4, 10)
		expect(subset.recall.overRouted.headroom).toBeCloseTo(1 / 4, 10)

		// Audit summary splits LTR vs RTL and clean vs messy
		const audit = summarizeHeadroomAudit(rows)

		expect(audit.byScriptDirection.RTL.totalQueries).toBe(1)
		expect(audit.byScriptDirection.LTR.totalQueries).toBe(5)
		expect(audit.cleanVsMessy.clean.totalQueries).toBe(4)
		expect(audit.cleanVsMessy.messyAndError.totalQueries).toBe(2)
		expect(audit.failureExamples.ranking_error).toHaveLength(1)
		expect(audit.failureExamples.missing_top_k_candidate).toHaveLength(1)
	})

	it("keeps pure enrichment (omitted postcode fill with zero semantic edits) distinct from clean semantic fixes", () => {
		const cleanCase = makeEvalCase({
			caseID: "clean-enrich:1",
			input: "15860 NE One Microsoft Way, Redmond, WA",
			country: "US",
			category: CorrectionCategory.Clean,
			expectedComponents: {
				house_number: "15860",
				street: "NE One Microsoft Way",
				locality: "Redmond",
				region: "WA",
			},
		})

		const res = classifyHeadroomCase(
			cleanCase,
			makeObs({
				resolution_tier: "address_point",
				street: "NE One Microsoft Way",
				house_number: "15860",
				standardized: {
					action: "FIX",
					basis: "address_point",
					formatted: "15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052",
					single_line: "15860 NE ONE MICROSOFT WAY REDMOND WA  98052",
					components: {
						house_number: "15860",
						street: "NE ONE MICROSOFT WAY",
						locality: "REDMOND",
						region: "WA",
						postcode: "98052",
					},
					corrections: [
						{
							field: "postcode",
							from: null,
							to: "98052",
							kind: "enrichment",
							reason: "register_postcode_enrichment",
							source: "usgov-nad",
							license: "CC0-1.0",
							obligations: [],
						},
					],
					record_source: {
						source: "usgov-nad",
						license: "CC0-1.0",
						obligations: [],
					},
				},
			}),
			makeTruth({ allowedAddressLayerInstalled: true })
		)

		expect(res.outcome).toBe(HeadroomOutcome.Pass)
		expect(res.cleanSemanticFix).toBe(false)
		expect(res.projectionIssueCode).toBeNull()
	})

	it("rejects bogus untargeted postcode repairs (EH1 1AA London -> 00000), disguised clean mutations, and wrong-locality address_point matches", () => {
		// 1. A postcode edit from "EH1 1AA" to "00000" on "EH1 1AA London" fails checkFieldProjection.
		const londonConflict = makeEvalCase({
			caseID: "falsehoods-postcode-city-conflicts:15",
			source: "falsehoods-postcode-city-conflicts",
			input: "EH1 1AA London",
			country: "GB",
			category: CorrectionCategory.MixedError,
			expectedComponents: { locality: "London", postcode: "EH1 1AA" },
			acceptableFieldChanges: [{ field: "postcode", from: null, to: null, kind: FieldChangeKind.PostcodeRepair }],
		})

		const bogusPostcodeRes = classifyHeadroomCase(
			londonConflict,
			makeObs({
				countryCode: "GB",
				locality: "London",
				postcode: "EH1 1AA",
				hierarchy: [
					{ tag: "locality", value: "London", name: "London", placeID: "wof:101750367", in_winner_lineage: true },
				],
				candidates: [
					{
						name: "London",
						tag: "locality",
						placetype: "locality",
						lat: 51.5074,
						lon: -0.1278,
						countryCode: "GB",
						placeID: "wof:101750367",
					},
				],
				standardized: {
					action: "FIX",
					basis: "admin",
					formatted: "LONDON 00000",
					single_line: "LONDON 00000",
					components: { locality: "LONDON", postcode: "00000" },
					corrections: [
						{
							field: "postcode",
							from: "EH1 1AA",
							to: "00000",
							kind: "semantic",
							reason: "register_postcode_correction",
							source: "whosonfirst",
							license: "CC0-1.0",
							obligations: [],
						},
					],
					record_source: { source: "whosonfirst", license: "CC0-1.0", obligations: [] },
				},
			}),
			makeTruth()
		)

		expect(bogusPostcodeRes.outcome).toBe(HeadroomOutcome.IncorrectFieldProjection)
		expect(bogusPostcodeRes.projectionIssueCode).toBe("invalid_required_postcode_repair")

		// 2. A clean bare-core street mutation labeled `kind: "enrichment"` still
		//    fails the clean semantic check.
		const cleanBareCore = makeEvalCase({
			caseID: "clean-bare-core:tx",
			input: "Dana De Winn, 700 West Reiman, Seymour, TX 76380",
			country: "US",
			category: CorrectionCategory.Clean,
			expectedComponents: {
				house_number: "700",
				street: "West Reiman",
				locality: "Seymour",
				region: "TX",
				postcode: "76380",
			},
		})

		const disguisedMutationRes = classifyHeadroomCase(
			cleanBareCore,
			makeObs({
				countryCode: "US",
				resolution_tier: "address_point",
				house_number: "700",
				street: "West Reiman",
				locality: "Seymour",
				region: "TX",
				postcode: "76380",
				hierarchy: [
					{ tag: "locality", value: "Seymour", name: "Seymour", placeID: "wof:101724315", in_winner_lineage: true },
				],
				standardized: {
					action: "FIX",
					basis: "address_point",
					formatted: "700 W REIMAN ST\nSEYMOUR TX  76380",
					single_line: "700 W REIMAN ST SEYMOUR TX  76380",
					components: {
						house_number: "700",
						street: "W REIMAN ST",
						locality: "SEYMOUR",
						region: "TX",
						postcode: "76380",
					},
					corrections: [
						{
							field: "street",
							from: "West Reiman",
							to: "W REIMAN ST",
							kind: "enrichment",
							reason: "street_bare_core",
							source: "usgov-nad",
							license: "CC0-1.0",
							obligations: [],
						},
					],
					record_source: { source: "usgov-nad", license: "CC0-1.0", obligations: [] },
				},
			}),
			makeTruth({ allowedAddressLayerInstalled: true })
		)

		expect(disguisedMutationRes.outcome).toBe(HeadroomOutcome.IncorrectFieldProjection)
		expect(disguisedMutationRes.cleanSemanticFix).toBe(true)
		expect(disguisedMutationRes.projectionIssueCode).toBe("clean_semantic_fix_street")

		// 3. Explicit permitted target mismatch fails checkFieldProjection.
		const targetedRepair = makeEvalCase({
			caseID: "targeted:1",
			input: "Redmund, WA",
			country: "US",
			category: CorrectionCategory.MixedError,
			expectedComponents: { locality: "Redmond", region: "WA" },
			acceptableFieldChanges: [
				{ field: "locality", from: "Redmund", to: "Redmond", kind: FieldChangeKind.LocalityRepair },
			],
		})

		const wrongTargetRes = classifyHeadroomCase(
			targetedRepair,
			makeObs({
				standardized: {
					action: "FIX",
					basis: "admin",
					formatted: "RENTON WA",
					single_line: "RENTON WA",
					components: { locality: "RENTON", region: "WA" },
					corrections: [
						{
							field: "locality",
							from: "Redmund",
							to: "RENTON",
							kind: "semantic",
							reason: "gazetteer_locality_correction",
							source: "whosonfirst",
							license: "CC0-1.0",
							obligations: [],
						},
					],
					record_source: { source: "whosonfirst", license: "CC0-1.0", obligations: [] },
				},
			}),
			makeTruth()
		)

		expect(wrongTargetRes.outcome).toBe(HeadroomOutcome.IncorrectFieldProjection)
		expect(wrongTargetRes.projectionIssueCode).toBe("invalid_required_locality_repair")

		// 4. A same-country address_point in the wrong locality/postcode doesn't
		//    pass classifyAddressLayerStreet.
		const streetCase = makeEvalCase({
			caseID: "street-scope:1",
			input: "15860 NE One Microsoft Way, Redmond, WA 98052",
			country: "US",
			category: CorrectionCategory.Clean,
			expectedComponents: {
				house_number: "15860",
				street: "NE One Microsoft Way",
				locality: "Redmond",
				region: "WA",
				postcode: "98052",
			},
		})

		const wrongCityAddressPoint = classifyHeadroomCase(
			streetCase,
			makeObs({
				countryCode: "US",
				resolution_tier: "address_point",
				house_number: "15860",
				street: "NE One Microsoft Way",
				locality: "Miami",
				postcode: "33101",
				hierarchy: [{ tag: "locality", value: "Miami", name: "Miami", placeID: "wof:1", in_winner_lineage: true }],
				standardized: {
					action: "ACCEPT",
					basis: "address_point",
					formatted: "15860 MAIN ST\nMIAMI FL  33101",
					single_line: "15860 MAIN ST MIAMI FL  33101",
					components: { house_number: "15860", street: "MAIN ST", locality: "MIAMI", postcode: "33101" },
					corrections: [],
					record_source: { source: "usgov-nad", license: "CC0-1.0", obligations: [] },
				},
			}),
			makeTruth({ allowedAddressLayerInstalled: true })
		)

		expect(wrongCityAddressPoint.outcome).toBe(HeadroomOutcome.WrongScope)
	})

	it("routes only WOF record IDs to GroundTruthKind.WOFRecord and falls through for address-register IDs", () => {
		const wofCase = makeEvalCase({
			caseID: "gt-wof:1",
			input: "Redmond, WA",
			country: "US",
			acceptableRecordIDs: ["wof:101730409"],
			atlas_searchable: AtlasSearchableStatus.Searchable,
		})

		const wofRes = classifyHeadroomCase(
			wofCase,
			makeObs({
				hierarchy: [
					{ tag: "locality", value: "Redmond", name: "Redmond", placeID: "wof:101730409", in_winner_lineage: true },
				],
				candidates: [
					{
						name: "Redmond",
						tag: "locality",
						placetype: "locality",
						lat: 47.674,
						lon: -122.1215,
						countryCode: "US",
						placeID: "wof:101730409",
					},
				],
			}),
			makeTruth({
				wofRecord: {
					wofID: 101_730_409,
					present: true,
					country: "US",
					placetype: "locality",
					name: "Redmond",
					lat: 47.674,
					lon: -122.1215,
				},
			})
		)

		expect(wofRes.groundTruthKind).toBe(GroundTruthKind.WOFRecord)
		expect(wofRes.outcome).toBe(HeadroomOutcome.Pass)

		const registerCases = [
			{
				caseID: "gt-ban:1",
				country: "FR",
				input: "10 Rue de Rivoli, 75001 Paris",
				acceptableRecordIDs: ["ban:fr:75101_8238_00010"],
				expectedComponents: { house_number: "10", street: "Rue de Rivoli", locality: "Paris", postcode: "75001" },
				obs: makeObs({
					countryCode: "FR",
					resolution_tier: "address_point",
					house_number: "10",
					street: "Rue de Rivoli",
					locality: "Paris",
					postcode: "75001",
					hierarchy: [
						{ tag: "locality", value: "Paris", name: "Paris", placeID: "wof:101751119", in_winner_lineage: true },
					],
					standardized: {
						action: "ACCEPT",
						basis: "address_point",
						formatted: "10 RUE DE RIVOLI\n75001 PARIS",
						single_line: "10 RUE DE RIVOLI 75001 PARIS",
						components: { house_number: "10", street: "RUE DE RIVOLI", locality: "PARIS", postcode: "75001" },
						corrections: [],
						record_source: { source: "ban", license: "etalab-2.0", obligations: [] },
					},
				}),
			},
			{
				caseID: "gt-nad:1",
				country: "US",
				input: "123 Twin Knolls Rd, Redmond, WA 98052",
				acceptableRecordIDs: ["usgov-nad:wa:12345"],
				expectedComponents: {
					house_number: "123",
					street: "Twin Knolls Road",
					locality: "Redmond",
					postcode: "98052",
				},
				obs: makeObs({
					countryCode: "US",
					resolution_tier: "address_point",
					house_number: "123",
					street: "TWIN KNOLLS RD",
					locality: "Redmond",
					postcode: "98052",
					standardized: {
						action: "ACCEPT",
						basis: "address_point",
						formatted: "123 TWIN KNOLLS RD\nREDMOND WA  98052",
						single_line: "123 TWIN KNOLLS RD REDMOND WA  98052",
						components: { house_number: "123", street: "TWIN KNOLLS RD", locality: "REDMOND", postcode: "98052" },
						corrections: [],
						record_source: { source: "usgov-nad", license: "CC0-1.0", obligations: [] },
					},
				}),
			},
			{
				caseID: "gt-nl:1",
				country: "NL",
				input: "Damrak 1, 1012 LG Amsterdam",
				acceptableRecordIDs: ["addresses:nl:0363200000000001"],
				expectedComponents: { house_number: "1", street: "Damrak", locality: "Amsterdam", postcode: "1012 LG" },
				obs: makeObs({
					countryCode: "NL",
					resolution_tier: "address_point",
					house_number: "1",
					street: "Damrak",
					locality: "Amsterdam",
					postcode: "1012 LG",
					hierarchy: [
						{
							tag: "locality",
							value: "Amsterdam",
							name: "Amsterdam",
							placeID: "wof:101751929",
							in_winner_lineage: true,
						},
					],
					standardized: {
						action: "ACCEPT",
						basis: "address_point",
						formatted: "Damrak 1\n1012 LG AMSTERDAM",
						single_line: "Damrak 1 1012 LG AMSTERDAM",
						components: { house_number: "1", street: "Damrak", locality: "AMSTERDAM", postcode: "1012 LG" },
						corrections: [],
						record_source: { source: "bag", license: "CC0-1.0", obligations: [] },
					},
				}),
			},
		]

		for (const fixture of registerCases) {
			const res = classifyHeadroomCase(
				makeEvalCase({
					caseID: fixture.caseID,
					country: fixture.country,
					input: fixture.input,
					acceptableRecordIDs: fixture.acceptableRecordIDs,
					expectedComponents: fixture.expectedComponents,
				}),
				fixture.obs,
				makeTruth({ allowedAddressLayerInstalled: true })
			)

			expect(res.groundTruthKind).toBe(GroundTruthKind.AddressLayerStreet)
			expect(res.outcome).toBe(HeadroomOutcome.Pass)
		}

		// When no address layer is installed, an address-register ID falls through to ComponentsScope.
		const scopeFallback = classifyHeadroomCase(
			makeEvalCase({
				caseID: "gt-nl-no-layer",
				country: "NL",
				input: "Damrak 1, 1012 LG Amsterdam",
				acceptableRecordIDs: ["addresses:nl:0363200000000001"],
				expectedComponents: { house_number: "1", street: "Damrak", locality: "Amsterdam", postcode: "1012 LG" },
			}),
			makeObs({
				countryCode: "NL",
				locality: "Amsterdam",
				postcode: "1012 LG",
				hierarchy: [
					{ tag: "locality", value: "Amsterdam", name: "Amsterdam", placeID: "wof:101751929", in_winner_lineage: true },
				],
				standardized: {
					action: "ACCEPT",
					basis: "admin",
					formatted: "1012 LG AMSTERDAM",
					single_line: "1012 LG AMSTERDAM",
					components: { house_number: "1", street: "Damrak", locality: "AMSTERDAM", postcode: "1012 LG" },
					corrections: [],
					record_source: { source: "whosonfirst", license: "CC0-1.0", obligations: [] },
				},
			}),
			makeTruth({ allowedAddressLayerInstalled: false })
		)

		expect(scopeFallback.groundTruthKind).toBe(GroundTruthKind.ComponentsScope)
		expect(scopeFallback.outcome).toBe(HeadroomOutcome.Pass)
	})

	it("compares street values using canonical street equivalence while rejecting spelling, directional, numeric, and omitted-type mismatches", () => {
		// Equivalent USPS and country-locale thoroughfare abbreviations.
		expect(fieldValueEquals("US", "street", "TWIN KNOLLS RD", "Twin Knolls Road")).toBe(true)
		expect(fieldValueEquals("US", "street", "N BROAD ST", "NORTH BROAD Street")).toBe(true)
		expect(fieldValueEquals("CA", "street", "boul. Industriel", "Boulevard Industriel")).toBe(true)
		expect(fieldValueEquals("FR", "street", "BOUL. Industriel", "Boulevard Industriel")).toBe(true)
		expect(fieldValueEquals("BR", "street", "AVENIDA JOAO GUALBERTO", "AV. JOAO GUALBERTO")).toBe(true)
		expect(fieldValueEquals("US", "street", "BLENHEIM FARM LN", "Blenheim Farm Lane")).toBe(true)
		expect(fieldValueEquals("US", "street", "DARBY BROOKE CT", "Darby Brooke Court")).toBe(true)
		expect(fieldValueEquals("US", "street", "PENNSYLVANIA AVE", "Pennsylvania Avenue")).toBe(true)

		// Reject opposite directional, omitted thoroughfare class, spelling error, and number mismatch.
		expect(fieldValueEquals("US", "street", "S BROAD ST", "N BROAD ST")).toBe(false)
		expect(fieldValueEquals("US", "street", "TWIN KNOLLS", "TWIN KNOLLS RD")).toBe(false)
		expect(fieldValueEquals("US", "street", "TWINS KNOLLS RD", "TWIN KNOLLS RD")).toBe(false)
		expect(fieldValueEquals("US", "street", "N 5TH ST", "N 6TH ST")).toBe(false)
		expect(fieldValueEquals("US", "street", "BROAD ST", "N BROAD ST")).toBe(false)
	})

	it("normalizes UPU and ISO country postcode prefixes and hyphen/space separators in postcodeMatches while rejecting wrong postcodes", () => {
		expect(postcodeMatches("LU", "1882", "L-1882")).toBe(true)
		expect(postcodeMatches("FI", "65100", "FI-FI-65100")).toBe(true)
		expect(postcodeMatches("LI", "9490", "FL-9490")).toBe(true)
		expect(postcodeMatches("LV", "3007", "LV-3007")).toBe(true)
		expect(postcodeMatches("PT", "4150-599", "4150 599")).toBe(true)
		expect(postcodeMatches("US", "98052-8300", "98052")).toBe(true)

		expect(postcodeMatches("US", "05826", "05827")).toBe(false)
		expect(postcodeMatches("GB", "00000", "EH1 1AA")).toBe(false)
	})

	it("normalizes house numbers with locale key rules in fieldValueEquals so TW 6 matches 6號 while LV 9-1 stays distinct from 91", () => {
		expect(fieldValueEquals("TW", "house_number", "6", "6號")).toBe(true)
		expect(fieldValueEquals("TW", "house_number", "6", "7號")).toBe(false)
		expect(fieldValueEquals("US", "house_number", "12 A", "12A")).toBe(true)
		expect(fieldValueEquals("LV", "house_number", "9-1", "91")).toBe(false)
	})
})
