// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	EMPTY_PLACE_FIELDS,
	type ResolvedPlace,
	type ResolveNodeTrace,
	type ResolverBackend,
	ScopeStrength,
} from "@mailwoman/core/resolver"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { createWOFResolver } from "#resolve"
import {
	type CandidatePhysicalProfile,
	compatibilityConformanceKey,
	type EnvironmentProfile,
	environmentProfileFromPreds,
	rerankByCompatibility,
	scoreEnvironmentCompatibility,
} from "#resolve/compatibility"

const RURAL_PROFILE: EnvironmentProfile = {
	settlementDensity: 0.1,
	builtUpRatio: 0.1,
	verticalCommercial: 0.05,
	lowRiseResidential: 0.15,
	industrialLogistics: 0.05,
	ruralAgricultural: 0.9,
	uninhabitedTerrain: 0.1,
	confidence: 0.9,
}

const DENSE_URBAN_PROFILE: EnvironmentProfile = {
	settlementDensity: 0.95,
	builtUpRatio: 0.92,
	verticalCommercial: 0.9,
	lowRiseResidential: 0.1,
	industrialLogistics: 0.05,
	ruralAgricultural: 0.02,
	uninhabitedTerrain: 0.01,
	confidence: 0.9,
}

const UNIFORM_PROFILE: EnvironmentProfile = {
	settlementDensity: 0.5,
	builtUpRatio: 0.5,
	verticalCommercial: 0.2,
	lowRiseResidential: 0.2,
	industrialLogistics: 0.2,
	ruralAgricultural: 0.2,
	uninhabitedTerrain: 0.2,
	confidence: 1,
}

function place(overrides: Partial<ResolvedPlace> & Pick<ResolvedPlace, "id" | "name">): ResolvedPlace {
	return {
		...EMPTY_PLACE_FIELDS,
		placetype: "locality",
		country: "US",
		lat: 40,
		lon: -90,
		score: 4,
		exactMatch: true,
		...overrides,
	}
}

describe("scoreEnvironmentCompatibility", () => {
	it("scores rural-on-rural and dense-urban-on-dense-urban symmetrically positive, and mismatches negative", () => {
		const ruralMatch = scoreEnvironmentCompatibility(RURAL_PROFILE, RURAL_PROFILE)
		const ruralMismatch = scoreEnvironmentCompatibility(RURAL_PROFILE, DENSE_URBAN_PROFILE)
		const urbanMatch = scoreEnvironmentCompatibility(DENSE_URBAN_PROFILE, DENSE_URBAN_PROFILE)
		const urbanMismatch = scoreEnvironmentCompatibility(DENSE_URBAN_PROFILE, RURAL_PROFILE)

		expect(ruralMatch).toBeGreaterThan(0.5)
		expect(ruralMatch).toBeLessThanOrEqual(1)
		expect(ruralMismatch).toBeLessThan(0)
		expect(ruralMismatch).toBeGreaterThanOrEqual(-1)

		expect(urbanMatch).toBeGreaterThan(0.5)
		expect(urbanMatch).toBeLessThanOrEqual(1)
		expect(urbanMismatch).toBeLessThan(0)
		expect(urbanMismatch).toBeGreaterThanOrEqual(-1)
		expect(ruralMismatch).toBeCloseTo(urbanMismatch, 5)
	})

	it("returns exact neutral 0 when either profile is absent, confidence is 0, or profile is uniform", () => {
		expect(scoreEnvironmentCompatibility(null, RURAL_PROFILE)).toBe(0)
		expect(scoreEnvironmentCompatibility(undefined, RURAL_PROFILE)).toBe(0)
		expect(scoreEnvironmentCompatibility(RURAL_PROFILE, null)).toBe(0)
		expect(scoreEnvironmentCompatibility(RURAL_PROFILE, undefined)).toBe(0)
		expect(scoreEnvironmentCompatibility(RURAL_PROFILE, {})).toBe(0)
		expect(scoreEnvironmentCompatibility({ ...RURAL_PROFILE, confidence: 0 }, RURAL_PROFILE)).toBe(0)
		expect(scoreEnvironmentCompatibility(RURAL_PROFILE, { ...RURAL_PROFILE, confidence: 0 })).toBe(0)
		expect(scoreEnvironmentCompatibility(UNIFORM_PROFILE, RURAL_PROFILE)).toBe(0)
		expect(scoreEnvironmentCompatibility(RURAL_PROFILE, UNIFORM_PROFILE)).toBe(0)
	})

	it("scores partial candidate profiles over measured axes without treating omitted axes as zero", () => {
		const ghslRural: CandidatePhysicalProfile = { settlementDensity: 0.08, source: "ghsl" }
		const ghslUrban: CandidatePhysicalProfile = { settlementDensity: 0.94, source: "ghsl" }

		expect(scoreEnvironmentCompatibility(RURAL_PROFILE, ghslRural)).toBeGreaterThan(0.5)
		expect(scoreEnvironmentCompatibility(RURAL_PROFILE, ghslUrban)).toBeLessThan(-0.5)
		expect(scoreEnvironmentCompatibility(DENSE_URBAN_PROFILE, ghslUrban)).toBeGreaterThan(0.5)
		expect(scoreEnvironmentCompatibility(DENSE_URBAN_PROFILE, ghslRural)).toBeLessThan(-0.5)
	})

	it("maps 8-channel environment_head predictions into an EnvironmentProfile and rejects malformed vectors", () => {
		expect(environmentProfileFromPreds(null)).toBeNull()
		expect(environmentProfileFromPreds([0.5, 0.5, 0.25])).toBeNull()
		expect(environmentProfileFromPreds([0.5, Number.NaN, 0.5, 0.2, 0.2, 0.1, 0.4, 0.4])).toBeNull()
		expect(environmentProfileFromPreds([0.5, 0.5, 0.5, 0.2, 0.2, 0.1, 0.4, 0.4], Number.NaN)).toBeNull()

		const urban = environmentProfileFromPreds([0.92, 0.85, 0.88, 0.1, 0.02, 0, 0.9, 0.95], 0.8)
		const rural = environmentProfileFromPreds([0.08, 0.05, 0.01, 0.04, 0.92, 0.03, 0.1, 0.15], 0.8)

		expect(urban).toEqual({
			settlementDensity: 0.92,
			builtUpRatio: 0.85,
			verticalCommercial: 0.88,
			lowRiseResidential: 0.1,
			industrialLogistics: 0,
			ruralAgricultural: 0.02,
			uninhabitedTerrain: 0,
			confidence: 0.8,
		})

		const ghslUrban: CandidatePhysicalProfile = {
			settlementDensity: 0.9,
			builtUpRatio: 0.8,
			verticalCommercial: 0.85,
			lowRiseResidential: 0.1,
			ruralAgricultural: 0.03,
			uninhabitedTerrain: 0.02,
		}

		expect(scoreEnvironmentCompatibility(urban, ghslUrban)).toBeGreaterThan(0.5)
		expect(scoreEnvironmentCompatibility(rural, ghslUrban)).toBeLessThan(-0.3)
	})
})

describe("rerankByCompatibility", () => {
	it("prefers a rural candidate for a rural-shaped query within the same conformance class", () => {
		const urban = place({ id: 1, name: "Springfield", score: 4.1, prominence: 4.1 })
		const rural = place({ id: 2, name: "Springfield", score: 3.7, prominence: 3.7 })

		const profiles = new Map<string | number, CandidatePhysicalProfile>([
			[1, DENSE_URBAN_PROFILE],
			[2, RURAL_PROFILE],
		])

		const reranked = rerankByCompatibility([urban, rural], {
			environmentProfile: RURAL_PROFILE,
			candidateProfile: profiles,
		})

		expect(reranked.map((c) => c.id)).toEqual([2, 1])
	})

	it("prefers a dense urban candidate for a high-rise urban query within the same conformance class", () => {
		const rural = place({ id: 10, name: "Midtown", score: 4.1, prominence: 4.1 })
		const urban = place({ id: 20, name: "Midtown", score: 3.7, prominence: 3.7 })

		const profiles = new Map<string | number, CandidatePhysicalProfile>([
			[10, RURAL_PROFILE],
			[20, DENSE_URBAN_PROFILE],
		])

		const reranked = rerankByCompatibility([rural, urban], {
			environmentProfile: DENSE_URBAN_PROFILE,
			candidateProfile: profiles,
		})

		expect(reranked.map((c) => c.id)).toEqual([20, 10])
	})

	it("never violates conformance-class invariants across exactMatch, posteriorMass, contextAdmits, outcomeGroup, containedByQualifier, and !isPlacetypeFallback", () => {
		const profiles = new Map<string | number, CandidatePhysicalProfile>([
			[1, RURAL_PROFILE],
			[2, DENSE_URBAN_PROFILE],
		])

		// 1. exactMatch: true beats exactMatch: false even on a strong urban profile match.
		const exactWinner = place({ id: 1, name: "Springfield", score: 3, exactMatch: true })
		const fuzzyLoser = place({ id: 2, name: "Springfield", score: 3, exactMatch: false })

		expect(
			rerankByCompatibility([exactWinner, fuzzyLoser], {
				environmentProfile: DENSE_URBAN_PROFILE,
				candidateProfile: profiles,
				weight: 5,
			}).map((c) => c.id)
		).toEqual([1, 2])

		// 2. posteriorMass: country with positive posterior mass stays ahead of country with zero mass.
		const posteriorWinner = place({ id: 1, name: "Springfield", country: "CA", score: 3 })
		const posteriorLoser = place({ id: 2, name: "Springfield", country: "US", score: 3 })

		expect(
			rerankByCompatibility([posteriorWinner, posteriorLoser], {
				environmentProfile: DENSE_URBAN_PROFILE,
				candidateProfile: profiles,
				posterior: { CA: 0.9 },
				weight: 5,
			}).map((c) => c.id)
		).toEqual([1, 2])

		// 3. contextAdmits: admitted candidate stays ahead of non-admitted candidate.
		const admittedWinner = place({ id: 1, name: "Springfield", score: 3, contextAdmits: true })
		const unadmittedLoser = place({ id: 2, name: "Springfield", score: 3, contextAdmits: false })

		expect(
			rerankByCompatibility([admittedWinner, unadmittedLoser], {
				environmentProfile: DENSE_URBAN_PROFILE,
				candidateProfile: profiles,
				weight: 5,
			}).map((c) => c.id)
		).toEqual([1, 2])

		// 4. outcomeGroup: explicit outcomeHint and outcomeHeadOrder stay ahead of lower-ranked readings.
		const outcomeWinner = place({
			id: 1,
			name: "Mt. Tabor",
			score: 3,
			outcomes: [{ outcome: "natural.mountain", sources: ["wikidata"], contested: false }],
		})

		const outcomeLoser = place({
			id: 2,
			name: "Mt. Tabor",
			score: 3,
			outcomes: [{ outcome: "place.locality", sources: ["wof"], contested: false }],
		})

		expect(
			rerankByCompatibility([outcomeWinner, outcomeLoser], {
				environmentProfile: DENSE_URBAN_PROFILE,
				candidateProfile: profiles,
				outcomeOrder: { hint: "natural", headOrder: null },
				weight: 5,
			}).map((c) => c.id)
		).toEqual([1, 2])

		expect(
			rerankByCompatibility([outcomeWinner, outcomeLoser], {
				environmentProfile: DENSE_URBAN_PROFILE,
				candidateProfile: profiles,
				outcomeOrder: { hint: null, headOrder: ["natural", "place"] },
				weight: 5,
			}).map((c) => c.id)
		).toEqual([1, 2])

		// 5. containedByQualifier: contained candidate stays ahead of uncontained candidate.
		const containedWinner = place({ id: 1, name: "Springfield", score: 3, containedByQualifier: true })
		const uncontainedLoser = place({ id: 2, name: "Springfield", score: 3, containedByQualifier: false })

		expect(
			rerankByCompatibility([containedWinner, uncontainedLoser], {
				environmentProfile: DENSE_URBAN_PROFILE,
				candidateProfile: profiles,
				weight: 5,
			}).map((c) => c.id)
		).toEqual([1, 2])

		// 6. !isPlacetypeFallback: exact `region` stays ahead of `macroregion` fallback.
		const exactTypeWinner = place({ id: 1, name: "Lombardy", placetype: "region", score: 3 })
		const fallbackLoser = place({ id: 2, name: "Lombardy", placetype: "macroregion", score: 3 })

		expect(
			rerankByCompatibility([exactTypeWinner, fallbackLoser], {
				environmentProfile: DENSE_URBAN_PROFILE,
				candidateProfile: profiles,
				requestedPlacetype: "region",
				weight: 5,
			}).map((c) => c.id)
		).toEqual([1, 2])

		// Verify keys differ for non-fallback vs fallback.
		expect(compatibilityConformanceKey(exactTypeWinner, { requestedPlacetype: "region" })).not.toBe(
			compatibilityConformanceKey(fallbackLoser, { requestedPlacetype: "region" })
		)
	})

	it("never excludes a Svalbard museum or rural rooftop singleton even under opposite environment profile", () => {
		const svalbardMuseum = place({
			id: 999,
			name: "Svalbard Museum",
			country: "SJ",
			lat: 78.222,
			lon: 15.652,
			score: 2.1,
		})

		const profiles = new Map<string | number, CandidatePhysicalProfile>([
			[999, { ...RURAL_PROFILE, uninhabitedTerrain: 0.95, ruralAgricultural: 0.05 }],
		])

		const result = rerankByCompatibility([svalbardMuseum], {
			environmentProfile: DENSE_URBAN_PROFILE,
			candidateProfile: profiles,
			weight: 10,
		})

		expect(result).toHaveLength(1)
		expect(result[0]!.id).toBe(999)
	})

	it("is an exact no-op when environmentProfile or candidateProfile is absent or neutral", () => {
		// Deliberately put lower-scored capital-promoted leader first to verify incoming order is preserved.
		const promotedLeader = place({ id: 1, name: "Springfield", score: 3, prominence: 3 })
		const largerRunnerUp = place({ id: 2, name: "Springfield", score: 5, prominence: 5 })
		const list = [promotedLeader, largerRunnerUp]

		expect(rerankByCompatibility(list, {})).toEqual(list)
		expect(rerankByCompatibility(list, { environmentProfile: RURAL_PROFILE })).toEqual(list)

		expect(
			rerankByCompatibility(list, {
				candidateProfile: new Map([[1, RURAL_PROFILE]]),
			})
		).toEqual(list)

		expect(
			rerankByCompatibility(list, {
				environmentProfile: UNIFORM_PROFILE,
				candidateProfile: new Map([
					[1, RURAL_PROFILE],
					[2, DENSE_URBAN_PROFILE],
				]),
			})
		).toEqual(list)

		expect(
			rerankByCompatibility(list, {
				environmentProfile: RURAL_PROFILE,
				candidateProfile: new Map([
					[1, RURAL_PROFILE],
					[2, DENSE_URBAN_PROFILE],
				]),
				weight: 0,
			})
		).toEqual(list)
	})
})

describe("WOFResolver integration with rerankByCompatibility", () => {
	function bareLocalityTree(name: string): AddressTree {
		return {
			raw: name,
			roots: [
				{
					tag: "locality",
					value: name,
					start: 0,
					end: name.length,
					confidence: 0.95,
					children: [],
				},
			],
		}
	}

	it("reranks competing candidates between hard-parent filtering and top pick when environmentProfile and candidateProfile are supplied", async () => {
		const urbanSpringfield = place({
			id: 101,
			name: "Springfield",
			country: "US",
			lat: 39.78,
			lon: -89.65,
			score: 4.2,
			prominence: 4.2,
		})

		const ruralSpringfield = place({
			id: 102,
			name: "Springfield",
			country: "US",
			lat: 43.29,
			lon: -72.48,
			score: 3.8,
			prominence: 3.8,
		})

		const backend: ResolverBackend = {
			async findPlace(query) {
				return query.placetype === "locality" ? [urbanSpringfield, ruralSpringfield] : []
			},
		}

		const profiles = new Map<string | number, CandidatePhysicalProfile>([
			[101, DENSE_URBAN_PROFILE],
			[102, RURAL_PROFILE],
		])

		const resolver = createWOFResolver(backend)

		// Without environmentProfile, standard prominence winner (101) stays top.
		const baseline = await resolver.resolveTree(bareLocalityTree("Springfield"))
		expect(baseline.roots[0]!.placeID).toBe("wof:101")

		// With rural profile and candidate profiles, candidate 102 wins and records the stage.
		const traces: ResolveNodeTrace[] = []

		const ruralResolved = await resolver.resolveTree(bareLocalityTree("Springfield"), {
			environmentProfile: RURAL_PROFILE,
			candidateProfile: profiles,
			traceSink: (record) => traces.push(record),
		})

		expect(ruralResolved.roots[0]!.placeID).toBe("wof:102")
		expect(traces[0]?.candidates[0]?.ranks["compatibility"]).toBe(1)

		// With dense urban environmentProfile, urban candidate (101) wins.
		const urbanResolved = await resolver.resolveTree(bareLocalityTree("Springfield"), {
			environmentProfile: DENSE_URBAN_PROFILE,
			candidateProfile: profiles,
		})

		expect(urbanResolved.roots[0]!.placeID).toBe("wof:101")
	})

	it("runs after hard parent filtering so excluded places cannot be resurrected, and never excludes a singleton", async () => {
		const parentRegion = place({ id: 500, name: "Vermont", placetype: "region", country: "US", score: 5 })
		const outsideUrban = place({ id: 101, name: "Springfield", country: "US", score: 4.5, prominence: 4.5 })
		const insideRural = place({ id: 102, name: "Springfield", country: "US", score: 3.5, prominence: 3.5 })

		const backend: ResolverBackend = {
			async findPlace(query) {
				return query.placetype === "locality" ? [outsideUrban, insideRural] : []
			},
			place(id) {
				return id === 500 ? parentRegion : null
			},
			ancestors(id) {
				if (id === 102) return [{ id: 500, placetype: "region", name: "Vermont" }]

				return []
			},
		}

		const profiles = new Map<string | number, CandidatePhysicalProfile>([
			[101, DENSE_URBAN_PROFILE],
			[102, RURAL_PROFILE],
		])

		const resolver = createWOFResolver(backend, { candidateProfile: profiles })

		// Even with DENSE_URBAN_PROFILE, hard parent excludes 101 and keeps singleton 102.
		const resolved = await resolver.resolveTree(bareLocalityTree("Springfield"), {
			parentPlace: { id: 500, source: "caller", strength: ScopeStrength.Hard },
			environmentProfile: DENSE_URBAN_PROFILE,
		})

		expect(resolved.roots[0]!.placeID).toBe("wof:102")
	})
})
