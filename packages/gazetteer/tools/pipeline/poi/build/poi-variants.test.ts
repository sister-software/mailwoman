// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { POILookup } from "@mailwoman/resolver-wof-sqlite/poi"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { applyEntityTiers } from "mailwoman/geocode/result/fork-entity"
import { describe, expect, it } from "vitest"

import { extractOverturePOIVariants } from "#tools/pipeline/poi/build/overture"
import { buildPOIDatabase } from "#tools/pipeline/poi/build/poi"

describe("Overture POI language-tagged variants in poi.db", () => {
	it("indexes language-tagged variants with kind=variant, attestation=observed and resolves 金龍酒家, 12 Gerrard Street, London WC2H 7JS", async () => {
		await using scratch = await temporaryDirectory("mailwoman-poi-variants-")
		const out = scratch.path("poi.db")

		const variants = extractOverturePOIVariants(
			"Golden Dragon",
			stringifyJSON({ en: "Golden Dragon", zh: "金龍酒家" }),
			stringifyJSON([{ variant: "alternate", language: "zh-Hant", value: "金龍酒樓" }])
		)

		await buildPOIDatabase({
			out,
			release: "2026-11-18",
			buildSHA: "testsha",
			rows: [
				{
					name: "Golden Dragon",
					category: "chinese_restaurant",
					brandWikidata: null,
					latitude: 51.51173,
					longitude: -0.13084,
					country: "GB",
					confidence: 0.96,
					gersID: "gers-golden-dragon-london",
					street: "12 Gerrard Street",
					altNames: variants,
				},
			],
		})

		using lookup = new POILookup({ databasePath: out })

		const directHits = lookup.search({ name: "金龍酒家", country: "GB", limit: 5 })
		expect(directHits).toHaveLength(1)
		expect(directHits[0]?.name).toBe("Golden Dragon")
		expect(directHits[0]?.matchedName).toBe("金龍酒家")

		expect(directHits[0]?.match).toEqual({
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Observed,
			script: "Hani",
		})

		const ruleHits = lookup.search({ name: "金龍酒樓", country: "GB", limit: 5 })

		expect(ruleHits[0]?.match).toEqual({
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Observed,
			script: "Hant",
		})

		// End-to-end venue refinement for "金龍酒家, 12 Gerrard Street, London WC2H 7JS"
		const result: Parameters<typeof applyEntityTiers>[0] = {
			lat: 51.5117,
			lon: -0.1308,
			resolution_tier: "postcode",
			countryCode: "GB",
			venue: "金龍酒家",
			street: "Gerrard Street",
			postcode: "WC2H 7JS",
			locality: "London",
			entity: null,
			admin_coherence: null,
		}

		applyEntityTiers(result, [], "金龍酒家, 12 Gerrard Street, London WC2H 7JS", [], {
			poiLookup: lookup,
			isStreetGeneric: (token) => token === "street",
		})

		expect(result.resolution_tier).toBe("venue")

		expect(result.entity).toEqual({
			name: "Golden Dragon",
			categoryID: "chinese_restaurant",
			confidence: 0.96,
			country: "GB",
			source: "overture-places",
			license: "CDLA-Permissive-2.0",
			obligations: ["attribution"],
			brand_wikidata: null,
			source_record_id: "gers-golden-dragon-london",
			match: {
				kind: NameKind.Variant,
				attestation: EpistemicStatus.Observed,
				script: "Hani",
			},
		})

		expect(result.match).toEqual({
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Observed,
			script: "Hani",
		})
	})
})
