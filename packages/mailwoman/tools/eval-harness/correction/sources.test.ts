// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONLFile } from "@mailwoman/core/fs/writers"
import { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import { CorrectionCategory } from "#tools/eval-harness/correction/schema"
import { loadLocalCorrectionSources } from "#tools/eval-harness/correction/sources"
import { MESSY_STREETS_COMMIT } from "#tools/eval-harness/messy-streets/dataset"

describe("correction/sources", () => {
	it("normalizes mixed real and synthetic sources and reports absent files explicitly", async () => {
		await using temp = await temporaryDirectory("correction-sources-")
		const dataRoot = PathBuilder.from(temp.path)("data-root")
		const repoRoot = PathBuilder.from(temp.path)("repo-root")

		await writeLocalJSONLFile(
			[
				{
					resolution: 1,
					run: 1,
					observation: 1,
					id: "1001",
					input: "165 East 200 South Salt Lake City UT 84111 USA",
					target: "9",
					truthLat: 40.765,
					truthLon: -111.886,
					truthGeohash10: "9x0rvvp475",
					country: "USA",
					source: "hq_10000",
				},
				{
					resolution: 4,
					run: 2,
					observation: 1,
					id: "1001",
					input: "165 East 200 South Salt Lake City UT 84111 USA",
					target: "9x0r",
					truthLat: 40.765,
					truthLon: -111.886,
					truthGeohash10: "9x0rvvp475",
					country: "USA",
					source: "hq_10000",
				},
			],
			dataRoot("eval", "messy-streets", MESSY_STREETS_COMMIT, "gold.jsonl")
		)

		await writeLocalJSONLFile(
			[
				{
					id: "typo-0",
					klass: "typo-swap-or-key",
					input: "41 first al khail street, jmueirah lakes towers",
					expect: { house_number: ["41"], street: ["first al khail street"] },
					source: "osm-ae via typoInject",
				},
				{
					id: "wof-heldout-order-0",
					klass: "wof-heldout-order",
					input: "トルコ アイドゥン県",
					expect: { country: ["トルコ"], region: ["アイドゥン県"] },
					source: "wof-admin-85679195-name-jpn-x-preferred-with-country",
					cell: "held-out TR|country region",
				},
				{
					id: "cat-gb-01-category",
					klass: "category-venue-pair",
					input: "pharmacy near leeds",
					expect: { locality: ["leeds"] },
					source: "handwritten-2857",
					pair: "cat-gb-01",
				},
			],
			dataRoot("eval", "structure-heldout", "v2.jsonl")
		)

		await writeLocalJSONLFile(
			[
				{
					input: "80331 Berlin",
					locale: "de-DE",
					components: { locality: "Berlin", postcode: "80331" },
					falsehood: "Munich postcode on Berlin address",
					conflict: true,
				},
			],
			repoRoot("data", "eval", "falsehoods", "postcode-city-conflicts.jsonl")
		)

		const loaded = await loadLocalCorrectionSources({
			dataRoot,
			repoRoot,
			includeHeldoutCollections: false,
		})

		const byID = new Map(loaded.cases.map((item) => [item.caseID, item] as const))

		// Deduplicated messy-streets ID 1001 across two runs.
		expect(byID.get("messy-streets:1001")?.country).toBe("US")
		expect(byID.get("messy-streets:1001")?.linkedAliasGroupIDs).toEqual(["geohash10:9x0rvvp475"])
		expect(byID.get("messy-streets:1001")?.category).toBe(CorrectionCategory.MixedError)

		// Structure-heldout separates synthetic typos from real WOF transliterations and colloquial pairs.
		expect(byID.get("structure-heldout-v2:typo-0")?.category).toBe(CorrectionCategory.SyntheticStress)
		expect(byID.get("structure-heldout-v2:wof-heldout-order-0")?.entityGroupID).toBe("wof:85679195")
		expect(byID.get("structure-heldout-v2:wof-heldout-order-0")?.category).toBe(CorrectionCategory.Transliterated)
		expect(byID.get("structure-heldout-v2:cat-gb-01-category")?.category).toBe(CorrectionCategory.Colloquial)

		expect(byID.get("structure-heldout-v2:cat-gb-01-category")?.linkedAliasGroupIDs).toEqual([
			"structure-pair:cat-gb-01",
		])

		// Falsehood postcode conflict is marked mixed_error with a postcode_repair field change.
		expect(byID.get("falsehoods-postcode-city-conflicts:0")?.country).toBe("DE")
		expect(byID.get("falsehoods-postcode-city-conflicts:0")?.category).toBe(CorrectionCategory.MixedError)
		expect(byID.get("falsehoods-postcode-city-conflicts:0")?.acceptableFieldChanges).toHaveLength(1)

		// Absent sources are explicitly reported rather than silently omitted.
		const gauntletSummary = loaded.sources.find((entry) => entry.source === "gauntlet-regression")

		expect(gauntletSummary?.loaded).toBe(false)
		expect(gauntletSummary?.reason).toBe("file_absent")
	})
})
