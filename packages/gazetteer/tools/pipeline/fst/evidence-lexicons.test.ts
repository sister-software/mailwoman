// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The three-law selectivity's unit surface (pure functions) + a DB-conditional
 *   integration pass for the locality-surface build.
 *
 *   Each law traces to a falsified training run (v3.16→v3.18) — these tests are
 *   the regression fence around that tuition.
 */

import {
	gazetteerCharPaint,
	parseGazetteerLexicon,
	parseGazetteerLexiconBinary,
} from "@mailwoman/neural/channels/gazetteer-inference"
import { tempRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { describe, expect, it } from "vitest"

import { loadDegenerateSurfaces } from "#tools/pipeline/fst"
import {
	buildStreetTypeLexicon,
	clearsProminenceFloor,
	isSubPhraseAlias,
	loadDERegionVocabulary,
	loadDirectionalSurfaces,
	loadPersonNameSurfaces,
	loadUSRegionVocabulary,
	ONE_TOKEN_IMPORTANCE_FLOOR,
	painterFold,
	PERSON_NAME_IMPORTANCE_FLOOR,
} from "#tools/pipeline/fst/evidence-lexicons"

const personNames = await loadPersonNameSurfaces()

describe("three-law selectivity — pure units", () => {
	it("law 3: person-name surfaces exist and carry the flip-row names", () => {
		// The v3.17→v3.18 flip rows: given names that are prominent-place homographs.
		for (const name of ["joseph", "pierre", "louis", "thomas"]) {
			expect(personNames.has(name), name).toBe(true)
		}

		// Titles ride personal_titles ("Rue Baron Desgenettes").
		expect(personNames.has("baron")).toBe(true)
	})

	it("law 3: metros clear the person-name tier, given names do not", () => {
		// The name lists contain paris, lyon and nancy.
		// The tiered floor keeps them at metro prominence.
		expect(clearsProminenceFloor("paris", 0.85, personNames)).toBe(true)
		expect(clearsProminenceFloor("lyon", 0.6, personNames)).toBe(true)
		// A given-name homograph at ordinary-town prominence is refused…
		expect(clearsProminenceFloor("joseph", 0.3, personNames)).toBe(false)
		// …while the same prominence on a non-name surface passes (law 2 only applies).
		expect(clearsProminenceFloor("rennes", 0.3, personNames)).toBe(true)
	})

	it("law 2: the plain prominence floor", () => {
		expect(clearsProminenceFloor("smallville", ONE_TOKEN_IMPORTANCE_FLOOR - 0.01, personNames)).toBe(false)
		expect(clearsProminenceFloor("smallville", ONE_TOKEN_IMPORTANCE_FLOOR, personNames)).toBe(true)
	})

	it("law-3 guard: parent prominence never launders a person-name surface", () => {
		// A neighborhood whose name is "Joseph" inside a metropolis (parent 0.9) is still the
		// Rue-Joseph hazard — only own metropolis-tier importance clears a person-name surface.
		expect(clearsProminenceFloor("joseph", 0.1, personNames, 0.9)).toBe(false)
		expect(clearsProminenceFloor("joseph", PERSON_NAME_IMPORTANCE_FLOOR, personNames, 0)).toBe(true)
		// Non-name neighborhoods do inherit parent prominence (the Montmartre-class fix).
		expect(clearsProminenceFloor("belleville", 0, personNames, 0.9)).toBe(true)
		expect(clearsProminenceFloor("obscureplace", 0, personNames, 0.1)).toBe(false)
	})

	it("law 1: the degenerate set carries the shipped-index victims", async () => {
		const { surfaces, stopwordTokens } = await loadDegenerateSurfaces()

		// The case-folded alias collisions + street vocabulary the FST curation prunes.
		for (const s of ["la", "op", "boulevard", "lane", "street"]) {
			expect(surfaces.has(s), s).toBe(true)
		}

		// The compositional clause's token source ("de la" class).
		expect(stopwordTokens.has("de")).toBe(true)
		expect(stopwordTokens.has("la")).toBe(true)
	})

	it("law-1 directional closure (v5): the census flip surfaces are in the directional set", async () => {
		const directionals = await loadDirectionalSurfaces()

		// The v3.19 flip census: US neighborhoods whose names are exactly these words painted evidence
		// onto street directionals ("3rd Ave East" → street "3rd", "Fargo" → locality "North").
		for (const s of ["east", "west", "north", "south", "northeast", "northwest", "southeast", "southwest"]) {
			expect(directionals.has(s), s).toBe(true)
		}

		// The set stays out of the shipped FST policy.
		// `loadDegenerateSurfaces` by itself must not include "northeast"
		// (policy separation: degenerate-surface-exclusion v1.1 is baked into FST trailers).
		expect((await loadDegenerateSurfaces(undefined, painterFold)).surfaces.has("northeast")).toBe(false)
	})

	it("law 4 (v5): US region vocabulary carries the census flip surfaces", () => {
		const region = loadUSRegionVocabulary()

		// The evidence→region rotation rows: Washington DC, Missouri Break Ln, Frannie Wyoming, Vermont 05454.
		for (const s of ["washington", "wyoming", "vermont", "missouri", "wy", "ct", "dc", "north dakota"]) {
			expect(region.has(s), s).toBe(true)
		}

		// Not a blanket word ban — ordinary locality surfaces stay out.
		expect(region.has("fargo")).toBe(false)
		expect(region.has("springfield")).toBe(false)
	})

	it("law 4 (v7): DE region vocabulary excludes the territorial Länder but keeps the city-states", () => {
		const region = loadDERegionVocabulary()

		// The 13 territorial-state names — native, exonym and the everyday aliases —
		// are region vocabulary ("bayern" as locality evidence teaches the v3.19 rotation class).
		for (const s of [
			"bayern",
			"bavaria",
			"sachsen",
			"saxony",
			"nrw",
			"nordrhein-westfalen",
			"thüringen",
			"baden-württemberg",
		]) {
			expect(region.has(s), s).toBe(true)
		}

		// The city-states stay OUT of the exclusion: Land and Stadt are one coextensive place
		// and the locality reading dominates user text ("10115 berlin").
		for (const s of ["berlin", "hamburg", "bremen"]) {
			expect(region.has(s), s).toBe(false)
		}

		// Not a blanket word ban — ordinary DE locality surfaces stay out.
		expect(region.has("münchen")).toBe(false)
		expect(region.has("leipzig")).toBe(false)
	})

	it("alt-name sub-phrase hygiene (v5): sub-phrases rejected, real nicknames kept", () => {
		// "East" ⊂ "East Nashville", "Washington" ⊂ "Mount Washington" — the names-table leak.
		expect(isSubPhraseAlias(painterFold("East"), painterFold("East Nashville"))).toBe(true)
		expect(isSubPhraseAlias(painterFold("Washington"), painterFold("Mount Washington"))).toBe(true)
		expect(isSubPhraseAlias(painterFold("Nashville"), painterFold("East Nashville"))).toBe(true)
		// Equality isn't a sub-phrase (re-adding the primary through names is harmless)…
		expect(isSubPhraseAlias(painterFold("Frisco"), painterFold("Frisco"))).toBe(false)
		// …and real nicknames survive.
		expect(isSubPhraseAlias(painterFold("Frisco"), painterFold("San Francisco"))).toBe(false)
		// Contiguity required — a scattered subsequence isn't a sub-phrase.
		expect(isSubPhraseAlias(painterFold("East Village"), painterFold("East Nashville Village Green"))).toBe(false)
	})
})

/**
 * The street-type lexicon artifact, narrowed to the fields these tests read.
 */
interface StreetTypeLexicon {
	rules: { digit_guard: boolean }
	entries: Record<string, number>
	code_entries: Record<string, number>
}

describe("street-type lexicon build", () => {
	it("canonical lowercase words in entries, short abbreviations uppercase-conditional", async () => {
		const tmp = tempRootPath(`street-type-lexicon-test.json`)
		const built = await buildStreetTypeLexicon({ output: tmp })

		expect(built.entries).toBeGreaterThan(400)
		const j = await readLocalJSONFile<StreetTypeLexicon>(tmp)

		// "rue" must match lowercase (the FR probe class); "R" only as an uppercase code.
		expect(j.rules.digit_guard).toBe(true)
		expect(j.entries.rue).toBe(1)
		expect(j.code_entries.R).toBe(1)
		expect(j.entries.r).toBeUndefined()
		expect(j.entries.boulevard).toBe(1)
	})

	it("v2 / census family F1: US-state-homograph codes withheld, directionals kept", async () => {
		const tmp = tempRootPath(`street-type-lexicon-v2-test.json`)
		const built = await buildStreetTypeLexicon({ output: tmp })

		expect(built.skippedRegionVocabulary).toBeGreaterThanOrEqual(4)
		const j = await readLocalJSONFile<StreetTypeLexicon>(tmp)

		// "mountain WAY WY 82601" / "susie CT WY 83101".
		// The state token must provide no street evidence.
		for (const code of ["WY", "CT", "KY", "MT", "PR"]) {
			expect(j.code_entries[code], code).toBeUndefined()
		}

		// Directional codes stay (single-letter CA forms. None collide with a state).
		expect(j.code_entries.N).toBe(1)
		expect(j.code_entries.W).toBe(1)
		// The canonical words behind the dropped codes are untouched.
		expect(j.entries.way).toBe(1)
		expect(j.entries.court).toBe(1)
	})

	it("v4 (#2399): includes ES/IT/NL/PT thoroughfare words and case-folded rd without breaking state-code withholding", async () => {
		const tmp = tempRootPath("street-type-lexicon-v4-test.json")
		await buildStreetTypeLexicon({ output: tmp })
		const j = await readLocalJSONFile<StreetTypeLexicon & { version: number }>(tmp)

		expect(j.version).toBe(4)

		for (const word of [
			"calle",
			"carrer",
			"avenida",
			"paseo",
			"passeig",
			"plaça",
			"via",
			"viale",
			"piazza",
			"corso",
			"strada",
			"rua",
			"estrada",
			"praça",
			"calçada",
			"straat",
			"laan",
			"gracht",
			"plein",
			"ulica",
			"rd",
		]) {
			expect(j.entries[word], word).toBe(1)
		}

		// US state abbreviations must remain excluded from code_entries (for example AL, CT, PA, WY).
		for (const state of ["AL", "CT", "KY", "MT", "PA", "PR", "WY"]) {
			expect(j.code_entries[state], state).toBeUndefined()
		}
	})

	it("emits a sibling GLX1 .bin lexicon matching the JSON lexicon byte-for-byte in gazetteerCharPaint", async () => {
		const tmp = tempRootPath("street-type-lexicon-binary-test.json")
		const built = await buildStreetTypeLexicon({ output: tmp })

		expect(built.binaryPath).toBe(tmp.toString().replace(/\.json$/, ".bin"))

		const fromJSON = parseGazetteerLexicon(await readLocalJSONFile<Parameters<typeof parseGazetteerLexicon>[0]>(tmp))

		const fromBinary = parseGazetteerLexiconBinary(new Uint8Array(await readLocalBuffer(built.binaryPath!)))

		for (const text of [
			"12 Rue de Rivoli, Paris",
			"Main Rd, London",
			"Calle Mayor 5, Madrid",
			"Via Roma 10, Milano",
			"100 N Main AVE",
		]) {
			expect(gazetteerCharPaint(text, fromBinary)).toEqual(gazetteerCharPaint(text, fromJSON))
		}
	})
})
