// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressTree } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { describe, expect, it } from "vitest"

import type { LearnedSpanRetriever } from "#geocode/correction/learned-routing"
import { extractGeocodeResult } from "#geocode/result"
import {
	extractRankerWorkItem,
	type RankerExtractSession,
	type RankerExtractWorkItem,
} from "#tools/eval-harness/correction/ranker/extract"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

describe("correction/ranker/extract", () => {
	it("passes run.resolvedTree (not unresolved run.tree) to routing and candidate feature extraction", async () => {
		const unresolvedTree: AddressTree = {
			raw: "Redmund, WA",
			roots: [
				{
					tag: "locality",
					value: "Redmund",
					start: 0,
					end: 7,
					confidence: 0.98,
					children: [],
				},
				{
					tag: "region",
					value: "WA",
					start: 9,
					end: 11,
					confidence: 0.99,
					children: [],
				},
			],
		}

		const resolvedTree: AddressTree = {
			raw: "Redmund, WA",
			roots: [
				{
					tag: "locality",
					value: "Redmund",
					start: 0,
					end: 7,
					confidence: 0.98,
					lat: 47.674,
					lon: -122.1215,
					placeID: "wof:101729803",
					children: [],
					metadata: {
						resolver_name: "Redmond",
						resolver_country: "US",
						resolver_exact_match: false,
						resolver_fuzzy_match: true,
						resolver_population: 76_354,
					},
				},
				{
					tag: "region",
					value: "WA",
					start: 9,
					end: 11,
					confidence: 0.99,
					lat: 47.4,
					lon: -120.5,
					placeID: "wof:85688623",
					children: [],
					metadata: {
						resolver_name: "Washington",
						resolver_country: "US",
						resolver_exact_match: true,
					},
				},
			],
		}

		const baseResult = extractGeocodeResult(resolvedTree.raw, resolvedTree)

		const geocodeResult: GeocodeResult = {
			...baseResult,
			lat: 47.674,
			lon: -122.1215,
			countryCode: "US",
			resolution_tier: "admin",
			locality: "Redmund",
			region: "WA",
			postcode: null,
			street: null,
			house_number: null,
			components: { locality: "Redmund", region: "WA" },
			candidates: [
				{
					name: "Redmond",
					tag: "locality",
					value: "Redmund",
					placetype: "locality",
					lat: 47.674,
					lon: -122.1215,
					countryCode: "US",
					placeID: "wof:101729803",
					score: 4.5,
				},
			],
		}

		let embedSpanInvocations = 0

		const stubRetriever: LearnedSpanRetriever = {
			indexVersion: "test-rbq1-v1",
			async embedSpan() {
				embedSpanInvocations += 1

				return new Float32Array([1, 0, 0, 0])
			},
			async loadScopeBlob() {
				return null
			},
		}

		const mockSession: RankerExtractSession = {
			async geocode() {
				return {
					result: geocodeResult,
					tree: unresolvedTree,
					resolvedTree,
				}
			},
		}

		const work: RankerExtractWorkItem = {
			evalCase: {
				caseID: "extract:resolved-tree:1",
				source: "synthetic",
				input: "Redmund, WA",
				country: "US",
				script: "Latin",
				category: CorrectionCategory.MixedError,
				entityGroupID: "ent:extract:1",
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: ["wof:101729803"],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents: { locality: "Redmond", region: "WA" },
				addressKey: null,
				atlas_searchable: AtlasSearchableStatus.Searchable,
				atlasEvidence: null,
				trainingExposure: TrainingExposureStatus.Unseen,
				trainingExposureEvidence: null,
				pinnedSplit: null,
				notes: null,
			},
			truth: {
				wofRecord: null,
				truthLat: 47.674,
				truthLon: -122.1215,
				truthGeohash10: null,
				coordinateToleranceM: 5000,
				expectTier: null,
				expectPlaceName: "Redmond",
				defaultCountry: "US",
				allowedAddressLayerInstalled: true,
				nearbyAddressRecordFound: null,
				expectedScopeInCandidateDB: true,
			},
		}

		const example = await extractRankerWorkItem(mockSession, work, {
			useNeuralSpanRetrieval: true,
			spanEmbedRetriever: stubRetriever,
			retrievalTopK: 4,
		})

		// The routing pass read `resolver_fuzzy_match: true` from `resolvedTree`.
		expect(embedSpanInvocations).toBe(1)
		expect(example.candidates).toHaveLength(1)
		expect(example.candidates[0]?.fuzzyMatch).toBe(true)
		expect(example.candidates[0]?.exactMatch).toBe(false)
		expect(example.candidates[0]?.population).toBe(76_354)

		// Contrast: passing the unresolved tree as resolvedTree would short-circuit routing and miss resolved metadata.
		let unresolvedEmbedCalls = 0

		const unresolvedOnlyExample = await extractRankerWorkItem(
			{
				async geocode() {
					return {
						result: geocodeResult,
						tree: unresolvedTree,
						resolvedTree: unresolvedTree,
					}
				},
			},
			work,
			{
				useNeuralSpanRetrieval: true,
				spanEmbedRetriever: {
					indexVersion: "test-rbq1-v1",
					async embedSpan() {
						unresolvedEmbedCalls += 1

						return new Float32Array([1, 0, 0, 0])
					},
					async loadScopeBlob() {
						return null
					},
				},
				retrievalTopK: 4,
			}
		)

		expect(unresolvedEmbedCalls).toBe(0)
		expect(unresolvedOnlyExample.candidates[0]?.population ?? null).toBeNull()
	})

	it("propagates disputed address_point metadata from run.resolvedTree into extracted premise candidates", async () => {
		const unresolvedTree: AddressTree = {
			raw: "100 Main St, Redmond, WA 98052",
			roots: [
				{
					tag: "street",
					value: "Main St",
					start: 4,
					end: 11,
					confidence: 0.99,
					children: [],
				},
			],
		}

		const resolvedTree: AddressTree = {
			raw: "100 Main St, Redmond, WA 98052",
			roots: [
				{
					tag: "street",
					value: "Main St",
					start: 4,
					end: 11,
					confidence: 0.99,
					children: [],
					metadata: {
						resolution_tier: "address_point",
						address_point: {
							disputed: true,
							street_match: "fuzzy-edit1",
							number_match: "written",
							postcode_match: "exact",
						},
					},
				},
			],
		}

		const baseResult = extractGeocodeResult(resolvedTree.raw, resolvedTree)

		const geocodeResult: GeocodeResult = {
			...baseResult,
			lat: 47.674,
			lon: -122.1215,
			countryCode: "US",
			resolution_tier: "address_point",
			house_number: "100",
			street: "Main St",
			locality: "Redmond",
			region: "WA",
			postcode: "98052",
			components: { house_number: "100", street: "Main St", locality: "Redmond", region: "WA", postcode: "98052" },
			candidates: [
				{
					name: "Main St",
					tag: "street",
					value: "Main St",
					placetype: "address_point",
					lat: 47.674,
					lon: -122.1215,
					countryCode: "US",
					placeID: "nad:100-main",
					score: 9.1,
				},
			],
		}

		const mockSession: RankerExtractSession = {
			async geocode() {
				return {
					result: geocodeResult,
					tree: unresolvedTree,
					resolvedTree,
				}
			},
		}

		const work: RankerExtractWorkItem = {
			evalCase: {
				caseID: "extract:disputed:1",
				source: "usgov-nad",
				input: "100 Main St, Redmond, WA 98052",
				country: "US",
				script: "Latin",
				category: CorrectionCategory.MixedError,
				entityGroupID: "ent:disputed:1",
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents: { house_number: "100", street: "Main St", locality: "Redmond", postcode: "98052" },
				addressKey: null,
				atlas_searchable: AtlasSearchableStatus.Searchable,
				atlasEvidence: null,
				trainingExposure: TrainingExposureStatus.Unseen,
				trainingExposureEvidence: null,
				pinnedSplit: null,
				notes: null,
			},
			truth: {
				wofRecord: null,
				truthLat: 47.674,
				truthLon: -122.1215,
				truthGeohash10: null,
				coordinateToleranceM: 50,
				expectTier: null,
				expectPlaceName: null,
				defaultCountry: "US",
				allowedAddressLayerInstalled: true,
				nearbyAddressRecordFound: true,
				expectedScopeInCandidateDB: true,
			},
		}

		const example = await extractRankerWorkItem(mockSession, work, {
			useNeuralSpanRetrieval: false,
		})

		expect(example.candidates).toHaveLength(1)
		expect(example.candidates[0]?.isDisputedCoordinate).toBe(true)
	})
})
