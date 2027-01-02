// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Parity guards across `createRuntimePipeline`, `geocodeParseInputs`, `parseForGeocode`,
 * `geocodeAddress`, and `gauntletBatchConfig`.
 *
 * Unintended divergences stay locked together here: normalization, abbreviation expansion,
 * postal-mark handling, decode priors, and locale-inferred country-scope withholding.
 *
 * Intentional differences are verified explicitly: board per-row overlay and `countryScope: "none"`,
 * admin-only `parse --resolve`, and POI intent routing versus geocode abstention.
 */

import {
	type ClassifierOpts,
	DEFAULT_CASE_NORMALIZATION,
	type FSTMatcherLike,
	NUMBERED_MORPHOLOGY_OPTS,
	STREET_CONTEXT_POSITIVE_SCALE,
	WORD_CONSISTENCY_SHIP_DEFAULT,
} from "@mailwoman/core/pipeline"
import {
	EMPTY_PLACE_FIELDS,
	type ResolvedPlace,
	type ResolveOpts,
	type Resolver,
	type ResolverBackend,
} from "@mailwoman/core/resolver"
import { createKindClassifier } from "@mailwoman/kind-classifier"
import { ScriptRoutedClassifier, type RoutableClassifier } from "@mailwoman/neural/classifier/script-router"
import { createAnchorRegionLookup } from "@mailwoman/neural/labels/postcode/anchor/regions"
import { venueHeadLexicon } from "@mailwoman/poi-taxonomy/venue-heads"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it, vi } from "vitest"

import { createRuntimePipeline } from "#engine/runtime-pipeline"
import { type GeocodeClassifier, keepsPostalMark, normalizeGeocodeInput } from "#geocode/classifier"
import { geocodeAddress, geocodeParseInputs, parseForGeocode } from "#geocode/core"
import { createGeocodeSessionOptions } from "#geocode/options"
import { venueHeadOptsFor } from "#geocode/parse-priors"
import { scopedDefaultCountry } from "#geocode/scope/country"
import { resolveTreeWithCountryScope } from "#geocode/scope/inferred"
import { poiTaxonomyLookup } from "#poi/intent"
import { gauntletBatchConfig } from "#tools/eval-harness/gauntlet/harness"
import { OVERLAY_LOCALE_BY_COUNTRY } from "#tools/eval-harness/gauntlet/routing"

const MATCHER: FSTMatcherLike = {
	walk: () => null,
	walkFrom: () => null,
	accepting: () => [],
}

const ANCHOR_REGIONS = createAnchorRegionLookup([])

const KAMIICHI = "〒930-0393 富山県中新川郡上市町法音寺1"

const WITNESS_INPUTS = [
	"12 Bd Haussmann, 75009 Paris",
	"8 Av. Jean Médecin, 06000 Nice",
	"4 Imp. des Lilas, 31000 Toulouse",
	"Av. Insurgentes Sur 1602, Ciudad de México",
	"1600 Pennsylvania Ave NW, Washington, DC 20500",
	"Calle Mayor 5, 28013 Madrid",
	"Nanjing Road, Huangpu, Shanghai",
] as const

function node(tag: AddressNode["tag"], value: string, extra: Partial<AddressNode> = {}): AddressNode {
	return { tag, value, start: 0, end: value.length, confidence: 0.95, children: [], ...extra }
}

function place(name: string, country: string, population: number, importance: number): ResolvedPlace {
	return {
		...EMPTY_PLACE_FIELDS,
		id: `${name}-${country}`,
		name,
		placetype: "locality",
		country,
		lat: country === "CN" ? 31.24 : country === "MX" ? 19.37 : 39.44,
		lon: country === "CN" ? 121.48 : country === "MX" ? -99.15 : -78.13,
		score: Math.log10(population),
		population,
		importance,
		exactMatch: true,
	}
}

function fakeGazetteer(places: readonly ResolvedPlace[]): ResolverBackend["findPlace"] {
	return async (query) =>
		places
			.filter((candidate) => candidate.name.toLowerCase() === query.text.toLowerCase())
			.filter((candidate) => !query.country || candidate.country === query.country)
			.toSorted((a, b) => b.score - a.score)
			.slice(0, query.limit ?? places.length)
}

function recordingClassifier(encoder?: GeocodeClassifier["encoder"]) {
	const texts: string[] = []
	const opts: Array<ClassifierOpts | undefined> = []

	const classifier: GeocodeClassifier = {
		...(encoder ? { encoder } : {}),
		parse: async (text, parseOpts) => {
			texts.push(text)
			opts.push(parseOpts as ClassifierOpts | undefined)

			return { raw: text, roots: [node("street", text)] }
		},
	}

	return { classifier, texts, opts }
}

describe("parse/geocode normalization parity (R1)", () => {
	it.each(WITNESS_INPUTS)("sends the same normalized text on parse and geocode for %s", async (input) => {
		const parseRec = recordingClassifier("sentencepiece")
		const geocodeRec = recordingClassifier("sentencepiece")

		await using pipeline = createRuntimePipeline({
			classifier: parseRec.classifier,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			poiQueryKind: "none",
		})

		await pipeline(input, { locale: "en-US", forceFullPipeline: true })
		await parseForGeocode(input, { classifier: geocodeRec.classifier })

		expect(parseRec.texts).toEqual(geocodeRec.texts)
		expect(parseRec.texts[0]).toBe(normalizeGeocodeInput(input, { encoder: "sentencepiece" }).normalized)
	})

	it("keeps the Japanese postal mark identically for char, byte-stem, and script-routed CJK encoders", async () => {
		for (const encoder of ["sentencepiece", "char", "byte-stem"] as const) {
			const parseRec = recordingClassifier(encoder)
			const geocodeRec = recordingClassifier(encoder)

			await using pipeline = createRuntimePipeline({
				classifier: parseRec.classifier,
				groupPhrases: async () => [],
				machinePreferences: "none",
				placeCountry: "none",
				fst: "none",
				streetMorphology: "none",
				streetEvidence: "none",
				venueHead: "none",
				poiQueryKind: "none",
			})

			await pipeline(KAMIICHI, { forceFullPipeline: true })
			await parseForGeocode(KAMIICHI, { classifier: geocodeRec.classifier })

			expect(parseRec.texts[0]).toBe(geocodeRec.texts[0])
			expect(parseRec.texts[0]!.includes("〒")).toBe(keepsPostalMark({ encoder }))
		}

		// Script-routed classifier: sentencepiece primary routing CJK input to char family.
		const primary = recordingClassifier("sentencepiece")
		const cjk = recordingClassifier("char")

		const routed: GeocodeClassifier = {
			encoder: "sentencepiece",
			forInput: async (text) => (/\p{Script=Han}/u.test(text) ? cjk.classifier : primary.classifier),
			parse: async (text, opts) =>
				(/\p{Script=Han}/u.test(text) ? cjk.classifier : primary.classifier).parse(text, opts),
		}

		await using pipeline = createRuntimePipeline({
			classifier: routed,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			poiQueryKind: "none",
		})

		await pipeline(KAMIICHI, { forceFullPipeline: true })
		await parseForGeocode(KAMIICHI, { classifier: routed })

		expect(cjk.texts).toHaveLength(2)
		expect(cjk.texts[0]).toBe(cjk.texts[1])
		expect(cjk.texts[0]).toContain("〒")
	})
})

describe("parse/geocode classifier-option parity", () => {
	it("passes matching decode options and priors on createRuntimePipeline and geocodeParseInputs", async () => {
		const input = "12 Bd Haussmann, 75009 Paris"
		const parseRec = recordingClassifier("sentencepiece")
		const venueHead = venueHeadLexicon("US")
		const venueHeadOpts = venueHeadOptsFor(MATCHER, "US")

		await using pipeline = createRuntimePipeline({
			classifier: parseRec.classifier,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: MATCHER,
			streetMorphology: MATCHER,
			anchorRegions: ANCHOR_REGIONS,
			streetEvidence: "none",
			venueHead: () => ({ venueHead, venueHeadOpts }),
			poiQueryKind: "none",
		})

		await pipeline(input, { locale: "en-US", forceFullPipeline: true })

		const geocodeInputs = geocodeParseInputs(input, {
			classifier: parseRec.classifier,
			fst: MATCHER,
			streetMorphology: MATCHER,
			anchorRegions: ANCHOR_REGIONS,
			venueHead,
			venueHeadOpts,
		})

		const parseCall = parseRec.opts[0]!

		expect(parseRec.texts[0]).toBe(geocodeInputs.parseInput)
		expect(parseCall.postcodeRepair).toBe(geocodeInputs.opts.postcodeRepair)
		expect(parseCall.caseNormalization).toBe(DEFAULT_CASE_NORMALIZATION)
		expect(parseCall.caseNormalization).toBe(geocodeInputs.opts.caseNormalization)
		expect(parseCall.enforceWordConsistency).toEqual(WORD_CONSISTENCY_SHIP_DEFAULT)
		expect(parseCall.enforceWordConsistency).toEqual(geocodeInputs.opts.enforceWordConsistency)
		expect(parseCall.inputMode).toBe(geocodeInputs.opts.inputMode)
		expect(parseCall.queryShape).toEqual(geocodeInputs.opts.queryShape)
		expect(parseCall.fst).toBe(geocodeInputs.opts.fst)
		expect(parseCall.fstStreetMorphology).toBe(geocodeInputs.opts.fstStreetMorphology)
		expect(parseCall.fstStreetMorphologyOpts).toEqual(NUMBERED_MORPHOLOGY_OPTS)
		expect(parseCall.fstStreetMorphologyOpts).toEqual(geocodeInputs.opts.fstStreetMorphologyOpts)
		expect(parseCall.fstStreetContextPositiveScale).toBe(STREET_CONTEXT_POSITIVE_SCALE)
		expect(parseCall.fstStreetContextPositiveScale).toBe(geocodeInputs.opts.fstStreetContextPositiveScale)
		expect(parseCall.anchorRegions).toBe(geocodeInputs.opts.anchorRegions)
		expect(parseCall.venueHead).toBe(geocodeInputs.opts.venueHead)
		expect(parseCall.venueHeadOpts).toBe(geocodeInputs.opts.venueHeadOpts)
	})

	it("forwards postcodePrefixPaths from ScriptRoutedClassifier.primary", () => {
		const prefixPaths = ["/weights/postcode-prefix-us.bin"]

		const primary: RoutableClassifier = {
			encoder: "sentencepiece",
			fstPath: "/weights/fst-en-us.bin",
			streetMorphologyPath: "/weights/fst-street-morphology.bin",
			postcodePrefixPaths: prefixPaths,
			resolvedWeights: null,
			spanGrammar: null,
			parse: async (text) => ({ raw: text, roots: [] }),
			traceParse: async () => {
				throw new Error("unused")
			},
		}

		const routed = new ScriptRoutedClassifier({
			primary,
			loadFamily: async () => primary,
		})

		expect(routed.postcodePrefixPaths).toBe(prefixPaths)
	})
})

describe("parse/geocode inferred country-scope parity (R2)", () => {
	const INFERRED_US = { country: "US", source: "inferred" as const }
	const CALLER_US = { country: "US", source: "caller" as const }

	function spyResolver(options: {
		findPlace?: ResolverBackend["findPlace"]
		resolveTree?: (tree: AddressTree, opts?: ResolveOpts) => AddressTree
	}): { resolver: Resolver; calls: ResolveOpts[] } {
		const calls: ResolveOpts[] = []

		return {
			calls,
			resolver: {
				artifactCoverage: null,
				...(options.findPlace ? { findPlace: options.findPlace } : {}),
				resolveTree: async (tree, opts) => {
					calls.push({ ...opts })

					return options.resolveTree ? options.resolveTree(tree, opts) : tree
				},
			},
		}
	}

	it("withholds an inferred US scope on a contradicting locale head (Ciudad de México witness)", async () => {
		const decoded: AddressTree = {
			raw: "Avenue Insurgentes Sur 1602, Ciudad de México",
			localeCountry: { country: "MX", confidence: 0.99 },
			roots: [
				node("street", "Avenue Insurgentes Sur"),
				node("house_number", "1602"),
				node("locality", "Ciudad de México"),
			],
		}

		const parseSpy = spyResolver({
			findPlace: fakeGazetteer([place("Ciudad de México", "MX", 8_900_000, 0.9)]),
		})

		const geocodeSpy = spyResolver({
			findPlace: fakeGazetteer([place("Ciudad de México", "MX", 8_900_000, 0.9)]),
		})

		await using pipeline = createRuntimePipeline({
			classifier: { parse: async () => decoded },
			resolver: parseSpy.resolver,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			poiQueryKind: "none",
		})

		await pipeline("Av. Insurgentes Sur 1602, Ciudad de México", {
			locale: "en-US",
			resolveOpts: { defaultCountry: INFERRED_US },
		})

		await geocodeAddress("Av. Insurgentes Sur 1602, Ciudad de México", {
			classifier: { parse: async () => decoded },
			parsedTree: decoded,
			resolver: geocodeSpy.resolver,
			defaultCountry: INFERRED_US,
			placeCountry: "none",
		})

		expect(parseSpy.calls).toHaveLength(1)
		expect(parseSpy.calls[0]?.defaultCountry).toBeUndefined()
		expect(geocodeSpy.calls[0]?.defaultCountry).toBeUndefined()
	})

	it("withholds an inferred US scope when a larger namesake lives abroad (Shanghai witness)", async () => {
		const decoded: AddressTree = {
			raw: "Nanjing Road, Huangpu, Shanghai",
			roots: [node("street", "Nanjing Road"), node("dependent_locality", "Huangpu"), node("locality", "Shanghai")],
		}

		const places = [place("Shanghai", "CN", 14_600_000, 0.95), place("Shanghai", "US", 100, 0.1)]
		const parseSpy = spyResolver({ findPlace: fakeGazetteer(places) })
		const geocodeSpy = spyResolver({ findPlace: fakeGazetteer(places) })

		await using pipeline = createRuntimePipeline({
			classifier: { parse: async () => decoded },
			resolver: parseSpy.resolver,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			poiQueryKind: "none",
		})

		await pipeline("Nanjing Road, Huangpu, Shanghai", {
			locale: "en-US",
			resolveOpts: { defaultCountry: INFERRED_US },
		})

		await geocodeAddress("Nanjing Road, Huangpu, Shanghai", {
			classifier: { parse: async () => decoded },
			parsedTree: decoded,
			resolver: geocodeSpy.resolver,
			defaultCountry: INFERRED_US,
			placeCountry: "none",
		})

		expect(parseSpy.calls[0]?.defaultCountry).toBeUndefined()
		expect(geocodeSpy.calls.at(-1)?.defaultCountry).toBeUndefined()
	})

	it("withholds an inferred US scope on a foreign postcode format and passes postcodeFormatCountries", async () => {
		const decoded: AddressTree = {
			raw: "10 Downing Street, London SW1A 2AA",
			roots: [
				node("house_number", "10"),
				node("street", "Downing Street"),
				node("locality", "London"),
				node("postcode", "SW1A 2AA"),
			],
		}

		const parseSpy = spyResolver({})

		await using pipeline = createRuntimePipeline({
			classifier: { parse: async () => decoded },
			resolver: parseSpy.resolver,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			poiQueryKind: "none",
		})

		await pipeline("10 Downing Street, London SW1A 2AA", {
			locale: "en-US",
			resolveOpts: { defaultCountry: INFERRED_US },
		})

		expect(parseSpy.calls[0]?.defaultCountry).toBeUndefined()
		expect(parseSpy.calls[0]?.postcodeFormatCountries).toEqual(["GB"])
	})

	it("withholds an inferred US scope on fast-path bare locality and foreign bare postcode", async () => {
		const localitySpy = spyResolver({})
		const postcodeSpy = spyResolver({})

		await using localityPipeline = createRuntimePipeline({
			resolver: localitySpy.resolver,
			classifyKind: async () => ({
				kind: "locality_only",
				confidence: 0.99,
				alternatives: [],
				intentMarkers: null,
			}),
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			poiQueryKind: "none",
		})

		const bareLocality = await localityPipeline("Paris", {
			locale: "en-US",
			resolveOpts: { defaultCountry: INFERRED_US },
		})

		expect(bareLocality.path).toBe("fast-path")
		expect(localitySpy.calls[0]?.defaultCountry).toBeUndefined()

		await using postcodePipeline = createRuntimePipeline({
			resolver: postcodeSpy.resolver,
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			poiQueryKind: "none",
		})

		const barePostcode = await postcodePipeline("SW1A 1AA", {
			locale: "en-US",
			resolveOpts: { defaultCountry: INFERRED_US },
		})

		expect(barePostcode.path).toBe("fast-path")
		expect(postcodeSpy.calls[0]?.defaultCountry).toBeUndefined()
		expect(postcodeSpy.calls[0]?.postcodeFormatCountries).toEqual(["GB"])
	})

	it("retries unscoped when an unconfirmed inferred scope resolves zero coordinates", async () => {
		const decoded: AddressTree = {
			raw: "1 High St, Smalltown",
			roots: [node("house_number", "1"), node("street", "High St"), node("locality", "Smalltown")],
		}

		const spy = spyResolver({
			resolveTree: (tree, opts) =>
				opts?.defaultCountry
					? tree
					: { ...tree, roots: [node("locality", "Smalltown", { lat: 51.5, lon: -0.1, placeID: "wof:1" })] },
		})

		const resolved = await resolveTreeWithCountryScope(spy.resolver, decoded, { defaultCountry: INFERRED_US })

		expect(spy.calls).toHaveLength(2)
		expect(spy.calls[0]?.defaultCountry).toEqual(INFERRED_US)
		expect(spy.calls[1]?.defaultCountry).toBeUndefined()
		expect(resolved.roots[0]?.lat).toBe(51.5)
	})

	it("keeps a confirmed domestic inferred scope and never withholds a caller-stated scope", async () => {
		const domestic: AddressTree = {
			raw: "350 5th Ave, New York, NY 10118",
			localeCountry: { country: "US", confidence: 0.99 },
			roots: [node("locality", "New York"), node("region", "NY"), node("postcode", "10118")],
		}

		const foreign: AddressTree = {
			raw: "Av. Insurgentes Sur 1602, Ciudad de México",
			localeCountry: { country: "MX", confidence: 0.99 },
			roots: [node("locality", "Ciudad de México")],
		}

		const domesticSpy = spyResolver({
			resolveTree: (tree) => ({ ...tree, roots: [node("locality", "New York", { lat: 40.71, lon: -74 })] }),
		})

		const callerSpy = spyResolver({
			resolveTree: (tree) => ({ ...tree, roots: [node("locality", "México", { lat: 39.16, lon: -91.87 })] }),
		})

		await resolveTreeWithCountryScope(domesticSpy.resolver, domestic, { defaultCountry: INFERRED_US })
		await resolveTreeWithCountryScope(callerSpy.resolver, foreign, { defaultCountry: CALLER_US })

		expect(domesticSpy.calls).toHaveLength(1)
		expect(domesticSpy.calls[0]?.defaultCountry).toEqual(INFERRED_US)
		expect(callerSpy.calls).toHaveLength(1)
		expect(callerSpy.calls[0]?.defaultCountry).toEqual(CALLER_US)
	})

	it("scopedDefaultCountry withholds inferred locale scope on script reroute while keeping explicit defaultCountry", () => {
		expect(scopedDefaultCountry({ locale: "en-US", countryScope: "auto" }, false)).toEqual(INFERRED_US)
		expect(scopedDefaultCountry({ locale: "en-US", countryScope: "auto" }, true)).toBeNull()

		expect(scopedDefaultCountry({ locale: "en-US", defaultCountry: "US", countryScope: "auto" }, true)).toEqual(
			CALLER_US
		)
	})
})

describe("intentional path differences remain explicit and locked", () => {
	it("board config (gauntletBatchConfig) shares session defaults while pinning countryScope=none and per-country overlays", () => {
		const board = gauntletBatchConfig({})
		const sessionDefaults = createGeocodeSessionOptions()

		expect(board.session?.countryScope).toBe("none")
		expect(board.localeByCountry).toEqual(OVERLAY_LOCALE_BY_COUNTRY)
		expect(sessionDefaults.countryScope).toBe("auto")
	})

	it("R4: createRuntimePipeline resolves admin gazetteer nodes without attaching rooftop or interpolation layers", async () => {
		const seen: ResolveOpts[] = []

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree, opts) => {
				seen.push({ ...opts })

				return tree
			},
		}

		await using pipeline = createRuntimePipeline({
			classifier: { parse: async (text) => ({ raw: text, roots: [node("locality", "Washington")] }) },
			resolver,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			poiQueryKind: "none",
		})

		await pipeline("1600 Pennsylvania Ave NW, Washington, DC 20500", { locale: "en-US" })

		expect(seen).toHaveLength(1)
		expect(seen[0]?.addressPoints).toBeUndefined()
		expect(seen[0]?.interpolation).toBeUndefined()
	})

	it("R5: POI queries extract intent on parse while geocode abstains with intent_markers", async () => {
		const classifier: GeocodeClassifier = {
			parse: vi.fn(async (text) => ({ raw: text, roots: [node("venue", text)] })),
		}

		const parseResolver: Resolver = {
			artifactCoverage: null,
			resolveTree: vi.fn(async (tree) => tree),
		}

		const geocodeResolver: Resolver = {
			artifactCoverage: null,
			resolveTree: vi.fn(async (tree) => tree),
		}

		const kindClassifier = createKindClassifier({ poiLexicon: poiTaxonomyLookup })

		await using pipeline = createRuntimePipeline({
			classifier,
			resolver: parseResolver,
			groupPhrases: async () => [],
			machinePreferences: "none",
			placeCountry: "none",
			fst: "none",
			streetMorphology: "none",
			streetEvidence: "none",
			venueHead: "none",
			poiQueryKind: "extract",
		})

		const parsed = await pipeline("coffee near Shoreditch", { locale: "en-GB" })

		expect(parsed.path).toBe("poi")
		expect(parsed.poiIntent).not.toBeNull()

		const geocoded = await geocodeAddress("coffee near Shoreditch", {
			classifier,
			resolver: geocodeResolver,
			classifyKind: (input, shape) => kindClassifier(input, shape),
			placeCountry: "none",
		})

		expect(geocoded.lat).toBeNull()
		expect(geocoded.intent_markers?.length).toBeGreaterThan(0)
		expect(geocodeResolver.resolveTree).not.toHaveBeenCalled()
	})
})
