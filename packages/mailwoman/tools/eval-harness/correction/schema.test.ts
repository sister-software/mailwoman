// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	AtlasSearchableStatus,
	canonicalCorrectionAddressKey,
	canonicalEntityGroupFromCorpusID,
	classifyAddressScript,
	CorrectionCategory,
	CorrectionEvalCaseSchema,
	extractWOFEntityID,
	foldCorrectionInputText,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

describe("correction/schema", () => {
	it("classifies writing scripts across multilingual address inputs", () => {
		expect(classifyAddressScript("1600 Pennsylvania Ave NW, Washington, DC")).toBe("Latin")
		expect(classifyAddressScript("Москва, Тверская улица, 12")).toBe("Cyrillic")
		expect(classifyAddressScript("600, النعيمية")).toBe("Arabic")
		expect(classifyAddressScript("北京市朝阳区建国门外大街1号")).toBe("Han")
		expect(classifyAddressScript("〒100-0005 東京都千代田区丸の内")).toBe("Japanese")
		expect(classifyAddressScript("トルコ アイドゥン県")).toBe("Japanese")
		expect(classifyAddressScript("뉴저지 주 앤더슨")).toBe("Hangul")
		expect(classifyAddressScript("नई दिल्ली 110001")).toBe("Devanagari")
		expect(classifyAddressScript("Αθήνα 105 57")).toBe("Greek")
		expect(classifyAddressScript("תל אביב")).toBe("Hebrew")
		expect(classifyAddressScript("กรุงเทพมหานคร 10200")).toBe("Thai")
		expect(classifyAddressScript("12345")).toBe("Numeric")
		expect(classifyAddressScript("ශාන්ත ජෝජ්")).toBe("Other")
	})

	it("folds input text across case, NFKC fullwidth forms, diacritics, and punctuation", () => {
		expect(foldCorrectionInputText("10 Rue de la République, 75008 Paris")).toBe(
			foldCorrectionInputText("10  rue   de la republique 75008 PARIS")
		)

		expect(foldCorrectionInputText("１２３　Ｍａｉｎ　Ｓｔ．")).toBe(foldCorrectionInputText("123 Main St"))
	})

	it("builds matching canonical address keys across postcode spacing variants", () => {
		const spaced = canonicalCorrectionAddressKey({
			country: "CA",
			components: {
				house_number: "225",
				street: "County 2 RD",
				locality: "CARDINAL",
				postcode: "K0E 1E0",
			},
		})

		const compact = canonicalCorrectionAddressKey({
			country: "CA",
			components: {
				house_number: "225",
				street: "County 2 Rd.",
				locality: "Cardinal",
				postcode: "K0E1E0",
			},
		})

		expect(spaced).toBe("addr:ca|k0e1e0|cardinal|county 2 rd|225|")
		expect(compact).toBe(spaced)

		expect(
			canonicalCorrectionAddressKey({
				country: "US",
				geohash10: "9x0rvvp475",
			})
		).toBe("geo:us|9x0rvvp475")

		expect(canonicalCorrectionAddressKey({ country: "US", components: null })).toBeNull()
	})

	it("extracts canonical WOF entity IDs and strips corpus augmentation suffixes", () => {
		expect(extractWOFEntityID("wof-admin-1192972287-name-srp-x-preferred-self+double-space")).toBe("wof:1192972287")
		expect(extractWOFEntityID("wof-postalcode-554890721#v2")).toBe("wof:554890721")
		expect(extractWOFEntityID("wof:85679195")).toBe("wof:85679195")
		expect(extractWOFEntityID("ban-23165_0020_00007")).toBeNull()

		expect(
			canonicalEntityGroupFromCorpusID("wof-admin", "wof-admin-1192972287-name-ara-x-preferred-with-country")
		).toBe("wof:1192972287")

		expect(canonicalEntityGroupFromCorpusID("ban", "ban-23165_0020_00007+drop-commas")).toBe("ban:ban-23165_0020_00007")

		expect(canonicalEntityGroupFromCorpusID("gnaf", "gnaf-04f99d817fd3-o0")).toBe("gnaf:gnaf-04f99d817fd3")
	})

	it("validates CorrectionEvalCaseSchema records and rejects invalid categories", () => {
		const valid = CorrectionEvalCaseSchema.parse({
			caseID: "test:1",
			source: "unit-test",
			input: "15860 NE One Microsoft Way, Redmond, WA 98052",
			country: "US",
			script: "Latin",
			category: CorrectionCategory.Clean,
			entityGroupID: "nad:123",
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: ["nad:123"],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: { house_number: "15860", street: "NE One Microsoft Way" },
			addressKey: "addr:us|98052|redmond|ne one microsoft way|15860|",
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: "addresses:us:nad:123",
			trainingExposure: TrainingExposureStatus.Unseen,
			trainingExposureEvidence: "audit:abc",
			notes: null,
		})

		expect(valid.atlas_searchable).toBe("searchable")
		expect(valid.trainingExposure).toBe("unseen")

		expect(() =>
			CorrectionEvalCaseSchema.parse({
				...valid,
				category: "invalid_category",
			})
		).toThrow(/Invalid/iu)
	})
})
