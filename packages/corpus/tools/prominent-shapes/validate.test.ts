// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import { assembleSeed, type SeedInput, type ShapeSeed, type SurfaceDraft } from "#tools/prominent-shapes/seeds"
import {
	FormDrop,
	parseShapeResponse,
	validateForm,
	validatePlaceForms,
	validateResponse,
	wholeResponseDropReason,
} from "#tools/prominent-shapes/validate"

function drafts(...texts: string[]): SurfaceDraft[] {
	return texts.map((text) => ({ text, language: null, origin: `test:${text}` }))
}

function seedOf(input: Partial<SeedInput>): ShapeSeed {
	const seed = assembleSeed({
		wof_id: 1,
		country: "US",
		band: "locality",
		rank: 1,
		capital: false,
		postal_pair: false,
		names: [],
		parents: [],
		regions: [],
		region_abbreviations: [],
		countries: [],
		...input,
	})

	if (typeof seed === "string") throw new TypeError(`no seed: ${seed}`)

	return seed
}

const albany = seedOf({
	names: drafts("Albany"),
	regions: drafts("New York"),
	region_abbreviations: drafts("NY"),
	countries: drafts("United States", "USA"),
})

const setagaya = seedOf({
	country: "JP",
	band: "sublocality",
	names: drafts("Setagaya", "世田谷区"),
	parents: drafts("Tokyo", "東京"),
	regions: drafts("Tokyo", "東京"),
	countries: drafts("Japan", "日本"),
})

const brooklyn = seedOf({
	band: "sublocality",
	postal_pair: true,
	names: drafts("Brooklyn"),
	parents: drafts("New York"),
	regions: drafts("New York"),
	region_abbreviations: drafts("NY"),
})

describe("validateForm", () => {
	test("locates each cited surface under the case fold and labels it by its slot", () => {
		expect(validateForm(albany, { raw: "albany, NEW  YORK usa", uses: ["n1", "r1", "c2"] })).toEqual({
			wof_id: 1,
			country: "US",
			band: "locality",
			shape: "region+country",
			raw: "albany, NEW  YORK usa",
			spans: [
				{ tag: "locality", value: "albany", start: 0, end: 6, surface: "Albany", origin: "test:Albany" },
				{ tag: "region", value: "NEW  YORK", start: 8, end: 17, surface: "New York", origin: "test:New York" },
				{ tag: "country", value: "usa", start: 18, end: 21, surface: "USA", origin: "test:USA" },
			],
			keys_from_letters: false,
		})
	})

	test("names the shape after the second segments, and a name alone is bare", () => {
		const shape = (raw: string, uses: string[]) => {
			const result = validateForm(albany, { raw, uses })

			return typeof result === "string" ? result : result.shape
		}

		expect(shape("Albany", ["n1"])).toBe("bare")
		expect(shape("Albany NY", ["n1", "a1"])).toBe("region_abbr")
		expect(shape("Albany, United States", ["n1", "c1"])).toBe("country")
	})

	test("drops a text holding a word the seed didn't supply", () => {
		expect(validateForm(albany, { raw: "Albany city, New York", uses: ["n1", "r1"] })).toBe(FormDrop.UnsuppliedText)
		expect(validateForm(albany, { raw: "near Albany", uses: ["n1"] })).toBe(FormDrop.UnsuppliedText)
		expect(validateForm(albany, { raw: "Albany 12207", uses: ["n1"] })).toBe(FormDrop.UnsuppliedText)
	})

	test("drops a respelled surface, whose span has no offsets", () => {
		expect(validateForm(albany, { raw: "Albanny, New York", uses: ["n1", "r1"] })).toBe(FormDrop.UnresolvableSpan)
		expect(validateForm(albany, { raw: "Albany, N.Y.", uses: ["n1", "a1"] })).toBe(FormDrop.UnresolvableSpan)
	})

	test("drops a key the seed doesn't hold and a slot combination the policy doesn't write", () => {
		expect(validateForm(albany, { raw: "Albany", uses: ["n2"] })).toBe(FormDrop.UnknownSurface)
		expect(validateForm(albany, { raw: "New York", uses: ["r1"] })).toBe(FormDrop.SlotsNotAllowed)

		expect(validateForm(albany, { raw: "Albany, New York, NY", uses: ["n1", "r1", "a1"] })).toBe(
			FormDrop.SlotsNotAllowed
		)
	})

	test("a surface embedded in a longer word isn't its span", () => {
		expect(validateForm(albany, { raw: "AlbanyNY", uses: ["n1", "a1"] })).toBe(FormDrop.UnseparatedSpans)
	})

	test("a sub-locality is a dependent locality and needs its parent", () => {
		expect(validateForm(setagaya, { raw: "Setagaya", uses: ["n1"] })).toBe(FormDrop.SlotsNotAllowed)

		const kept = validateForm(setagaya, { raw: "Setagaya, Tokyo", uses: ["n1", "p1"] })

		expect(typeof kept === "string" ? kept : kept.spans.map((span) => [span.tag, span.value])).toEqual([
			["dependent_locality", "Setagaya"],
			["locality", "Tokyo"],
		])
	})

	test("spans of a script written without spaces may touch, in whichever order they are cited", () => {
		const kept = validateForm(setagaya, { raw: "日本東京世田谷区", uses: ["n2", "p2", "c2"] })

		expect(typeof kept === "string" ? kept : kept.spans.map((span) => [span.tag, span.start, span.end])).toEqual([
			["country", 0, 2],
			["locality", 2, 4],
			["dependent_locality", 4, 8],
		])
	})

	test("drops a form that writes a Latin surface beside one of another script", () => {
		expect(validateForm(setagaya, { raw: "世田谷区, Tokyo", uses: ["n2", "p1"] })).toBe(FormDrop.MixedScript)
	})

	test("a postal pair writes the place as a locality and its parent or abbreviation as the region", () => {
		const tags = (raw: string, uses: string[]) => {
			const result = validateForm(brooklyn, { raw, uses })

			return typeof result === "string" ? result : `${result.shape}:${result.spans.map((span) => span.tag).join("|")}`
		}

		expect(tags("Brooklyn, New York", ["n1", "p1"])).toBe("parent:locality|region")
		expect(tags("brooklyn ny", ["n1", "a1"])).toBe("region_abbr:locality|region")
		expect(tags("Brooklyn", ["n1"])).toBe(FormDrop.SlotsNotAllowed)
	})

	test("a name that repeats its region is located once per span", () => {
		const seed = seedOf({ names: drafts("New York"), regions: drafts("New York") })
		const kept = validateForm(seed, { raw: "New York, New York", uses: ["n1", "r1"] })

		expect(typeof kept === "string" ? kept : kept.spans.map((span) => [span.tag, span.start, span.end])).toEqual([
			["locality", 0, 8],
			["region", 10, 18],
		])
	})

	test("a final sigma folds as a medial one, so an upper-case form keeps its span", () => {
		const seed = seedOf({ country: "CY", names: drafts("Πάφος") })
		const kept = validateForm(seed, { raw: "ΠΆΦΟΣ", uses: ["n1"] })

		expect(typeof kept === "string" ? kept : kept.spans[0]!.value).toBe("ΠΆΦΟΣ")
	})
})

describe("validateForm with a bare slot letter", () => {
	const surfaces = (raw: string, uses: string[], seed: ShapeSeed = albany) => {
		const result = validateForm(seed, { raw, uses })

		return typeof result === "string" ? result : result.spans.map((span) => span.surface)
	}

	test("a letter resolves to the one key of its slot the text passes with, and the candidate records it", () => {
		const kept = validateForm(albany, { raw: "albany usa", uses: ["n", "c"] })

		expect(kept).toEqual({
			...(validateForm(albany, { raw: "albany usa", uses: ["n1", "c2"] }) as object),
			keys_from_letters: true,
		})

		expect(surfaces("Albany, United States", ["n", "c"])).toEqual(["Albany", "United States"])
	})

	test("a form citing numbered keys records that no letter was resolved", () => {
		const kept = validateForm(albany, { raw: "albany usa", uses: ["n1", "c2"] })

		expect(typeof kept === "string" ? kept : kept.keys_from_letters).toBe(false)
	})

	test("a letter beside a numbered key resolves only the letter", () => {
		expect(surfaces("Albany, USA", ["n1", "c"])).toEqual(["Albany", "USA"])
		expect(surfaces("Albany, USA", ["n", "c1"])).toBe(FormDrop.LetterUnresolved)
	})

	test("drops a letter no key of its slot passes with, under its own reason", () => {
		expect(surfaces("Albany, America", ["n", "c"])).toBe(FormDrop.LetterUnresolved)
		expect(surfaces("Albany city", ["n"])).toBe(FormDrop.LetterUnresolved)
		// The seed holds no parent surface, so the letter has no key to stand for.
		expect(surfaces("Albany, Albany County", ["n", "p"])).toBe(FormDrop.LetterUnresolved)
	})

	test("drops a letter that two keys of its slot both pass with", () => {
		// The two names differ only by a final sigma, and the span fold reads both sigmas as one letter.
		const seed = seedOf({ country: "CY", names: drafts("Πάφος", "Πάφοσ") })

		expect(seed.surfaces.map((surface) => surface.key)).toEqual(["n1", "n2"])
		expect(surfaces("ΠΆΦΟΣ", ["n"], seed)).toBe(FormDrop.LetterAmbiguous)
		expect(surfaces("ΠΆΦΟΣ", ["n1"], seed)).toEqual(["Πάφος"])
	})

	test("a letter keeps every other rule: a slot combination the policy doesn't write stays dropped", () => {
		expect(surfaces("New York", ["r"])).toBe(FormDrop.LetterUnresolved)
		expect(surfaces("Setagaya", ["n"], setagaya)).toBe(FormDrop.LetterUnresolved)
		expect(surfaces("世田谷区, Tokyo", ["n", "p"], setagaya)).toBe(FormDrop.LetterUnresolved)
	})

	test("a key that is neither a supplied key nor a slot letter is still an unknown key", () => {
		expect(surfaces("Albany", ["n9"])).toBe(FormDrop.UnknownSurface)
		expect(surfaces("Albany", ["x"])).toBe(FormDrop.UnknownSurface)
		expect(surfaces("Albany, USA", ["n", "c9"])).toBe(FormDrop.UnknownSurface)
		expect(surfaces("Albany", [])).toBe(FormDrop.UnknownSurface)
	})
})

describe("wholeResponseDropReason", () => {
	const response = (texts: Array<{ raw: string; uses: string[] }>) =>
		validateResponse(stringifyJSON({ places: [{ id: "1", forms: texts }] }), [albany])!

	test("names the reason when every form of a response dropped under it", () => {
		const dropped = response([
			{ raw: "Albany", uses: ["n9"] },
			{ raw: "Albany, USA", uses: ["n9", "c9"] },
		])

		expect(dropped.returned).toBe(2)
		expect(wholeResponseDropReason(dropped)).toBe(FormDrop.UnknownSurface)
	})

	test("is null when a form was kept, when the reasons differ, and when no form was returned", () => {
		expect(
			wholeResponseDropReason(
				response([
					{ raw: "Albany", uses: ["n1"] },
					{ raw: "Albany", uses: ["n9"] },
				])
			)
		).toBeNull()

		expect(
			wholeResponseDropReason(
				response([
					{ raw: "Albany", uses: ["n9"] },
					{ raw: "Albany town", uses: ["n1"] },
				])
			)
		).toBeNull()

		expect(wholeResponseDropReason(response([]))).toBeNull()
	})

	test("counts the forms of a place the request didn't list under their own reason", () => {
		const stray = validateResponse('{"places":[{"id":"7","forms":[{"raw":"Albany","uses":["n1"]}]}]}', [albany])!

		expect(wholeResponseDropReason(stray)).toBe("place_not_in_request")
	})
})

describe("validatePlaceForms", () => {
	test("keeps a repeated text once and counts every drop under its reason", () => {
		const result = validatePlaceForms(albany, [
			{ raw: "Albany", uses: ["n1"] },
			{ raw: "Albany", uses: ["n1"] },
			{ raw: "Albany town", uses: ["n1"] },
			{ raw: "", uses: ["n1"] },
		])

		expect(result.kept.map((form) => form.raw)).toEqual(["Albany"])

		expect(result.drops).toEqual({
			[FormDrop.Duplicate]: 1,
			[FormDrop.UnsuppliedText]: 1,
			[FormDrop.Length]: 1,
		})
	})
})

describe("assembleSeed", () => {
	test("a sub-locality without a parent, or named as its parent is, gets no seed", () => {
		const base: SeedInput = {
			wof_id: 2,
			country: "GB",
			band: "sublocality",
			rank: 1,
			capital: false,
			postal_pair: false,
			names: drafts("Leeds"),
			parents: [],
			regions: [],
			region_abbreviations: [],
			countries: [],
		}

		expect(assembleSeed(base)).toBe("sublocality_without_parent")
		expect(assembleSeed({ ...base, parents: drafts("leeds") })).toBe("sublocality_named_as_parent")
	})

	test("a place whose every name is refused gets no seed, in either band", () => {
		const base: SeedInput = {
			wof_id: 3,
			country: "CH",
			band: "locality",
			rank: 1,
			capital: false,
			postal_pair: false,
			names: drafts("Zürich (Kreis 3)", "Zurich (Kreis 3)"),
			parents: [],
			regions: drafts("Zürich"),
			region_abbreviations: [],
			countries: drafts("Switzerland"),
		}

		expect(assembleSeed(base)).toBe("no_typed_name")
		expect(assembleSeed({ ...base, band: "sublocality", parents: drafts("Zürich") })).toBe("no_typed_name")
		expect(assembleSeed({ ...base, names: [] })).toBe("no_typed_name")

		const named = assembleSeed({ ...base, names: drafts("Zürich (Kreis 3)", "Wiedikon") })

		expect(typeof named === "string" ? named : named.surfaces[0]).toMatchObject({ key: "n1", text: "Wiedikon" })
	})

	test("keeps one surface per folded text and leaves out an abbreviation the census doesn't write", () => {
		const seed = seedOf({
			names: drafts("Paris", "PARIS", "Paris (disambiguation)"),
			region_abbreviations: drafts("N.P.", "IDF"),
		})

		expect(seed.surfaces.map((surface) => [surface.key, surface.text])).toEqual([
			["n1", "Paris"],
			["a1", "IDF"],
		])
	})
})

describe("parseShapeResponse", () => {
	test("reads the places of a response", () => {
		expect(parseShapeResponse('{"places":[{"id":"1","forms":[{"raw":"Albany","uses":["n1"]}]}]}')).toEqual([
			{ id: "1", forms: [{ raw: "Albany", uses: ["n1"] }] },
		])
	})

	test("returns null for a response with a place or form of another shape", () => {
		expect(parseShapeResponse("not json")).toBeNull()
		expect(parseShapeResponse('{"places":[{"id":1,"forms":[]}]}')).toBeNull()
		expect(parseShapeResponse('{"places":[{"id":"1","forms":[{"raw":"Albany"}]}]}')).toBeNull()
	})
})
