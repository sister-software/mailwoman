// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it, vi } from "vitest"

import {
	HARD_PLACE_COUNTRY_SAFELIST,
	hardCountryFor,
	isBareLocalityTree,
	NUMBERED_MORPHOLOGY_OPTS,
	rewriteLineBreaks,
	runPipeline,
} from "#pipeline/runtime-pipeline"
import { createRequestContext } from "#pipeline/stage"
import { EMPTY_QUERY_SHAPE_VIEW, WORD_CONSISTENCY_SHIP_DEFAULT } from "#pipeline/types"
import type {
	AddressClassifier,
	LocaleHint,
	NormalizedInputLite,
	QueryKindResult,
	QueryShapeLite,
	RuntimePipelineStages,
} from "#pipeline/types"
import type { GazetteerArtifactCoverage } from "#resolver/coverage-facts"
import type { Resolver, ResolveOpts } from "#resolver/types"

function fakeTree(raw: string, roots: AddressNode[] = []): AddressTree {
	return { raw, roots }
}

function fakeClassifier(tree: AddressTree): AddressClassifier {
	return { parse: vi.fn(async (_text: string) => tree) }
}

function fakeResolver(decorator: (tree: AddressTree) => AddressTree): Resolver {
	return {
		resolveTree: vi.fn(async (tree: AddressTree) => decorator(tree)),
		artifactCoverage: null,
	}
}

describe("HardCountryFor — coverage-guarded hard country filter", () => {
	it("returns the country when confident AND safelisted (the pure-win case)", () => {
		expect(hardCountryFor({ country: "ES", confidence: 0.99 }, {}, { safelist: null })).toBe("ES")
		expect(HARD_PLACE_COUNTRY_SAFELIST.has("ES")).toBe(true)
	})

	it("stays SOFT (undefined) for a confident but NON-safelisted country — the low-coverage tail", () => {
		expect(HARD_PLACE_COUNTRY_SAFELIST.has("FI")).toBe(false)
		expect(hardCountryFor({ country: "FI", confidence: 1 }, {}, { safelist: null })).toBeNull()
	})

	it("stays SOFT below the confidence bar even when safelisted", () => {
		expect(hardCountryFor({ country: "ES", confidence: 0.5 }, {}, { safelist: null })).toBeNull()
	})

	it("never overwrites a caller's own hardCountry / defaultCountry", () => {
		expect(
			hardCountryFor(
				{ country: "ES", confidence: 0.99 },
				{ defaultCountry: { country: "US", source: "caller" } },
				{ safelist: null }
			)
		).toBeNull()

		expect(hardCountryFor({ country: "ES", confidence: 0.99 }, { hardCountry: "US" }, { safelist: null })).toBeNull()
	})

	it("honors a safelist override (how the eval measures unrestricted to grow the list)", () => {
		expect(hardCountryFor({ country: "FI", confidence: 0.99 }, {}, { safelist: new Set(["FI"]) })).toBe("FI")

		expect(hardCountryFor({ country: "ES", confidence: 0.99 }, {}, { safelist: new Set(["FI"]) })).toBeNull()
	})
})

describe("RunPipeline — artifact-manifest safelist precedence (survey candidate)", () => {
	const artifactWith = (safelist: string[]): GazetteerArtifactCoverage => ({
		countryCoverage: new Map(),
		countryBBoxes: new Map(),
		hardCountrySafelist: new Set(safelist),
	})

	const run = async (opts: {
		placed: string
		artifact?: GazetteerArtifactCoverage
		override?: ReadonlySet<string>
	}): Promise<string | null> => {
		const resolveTree = vi.fn(async (tree: AddressTree, _opts?: ResolveOpts) => tree)
		const resolver: Resolver = { resolveTree, artifactCoverage: null }

		if (opts.artifact) {
			resolver.artifactCoverage = opts.artifact
		}

		await runPipeline(
			"probe input",
			{
				classifier: fakeClassifier(fakeTree("probe input")),
				resolver,
				placeCountry: () => ({ country: opts.placed, confidence: 1 }),
			},
			opts.override ? { hardCountrySafelist: opts.override } : {}
		)

		const resolveOpts = resolveTree.mock.calls[0]?.[1] as { hardCountry?: string } | undefined

		return resolveOpts?.hardCountry ?? null
	}

	it("uses the artifact's safelist when the resolver carries one (FI hard-filters once its artifact says so)", async () => {
		await expect(run({ placed: "FI", artifact: artifactWith(["FI"]) })).resolves.toBe("FI")
	})

	it("artifact safelist REPLACES the constant — a constant member absent from the artifact stays soft", async () => {
		await expect(run({ placed: "ES", artifact: artifactWith(["FI"]) })).resolves.toBeNull()
	})

	it("No artifact → the code-constant fallback, byte-identical (ES hard, FI soft)", async () => {
		await expect(run({ placed: "ES" })).resolves.toBe("ES")
		await expect(run({ placed: "FI" })).resolves.toBeNull()
	})

	it("the per-call override (the eval instrument) outranks the artifact", async () => {
		await expect(run({ placed: "FI", artifact: artifactWith(["FI"]), override: new Set(["ES"]) })).resolves.toBeNull()
		await expect(run({ placed: "ES", artifact: artifactWith(["FI"]), override: new Set(["ES"]) })).resolves.toBe("ES")
	})
})

describe("IsBareLocalityTree — change 1 (placer abstention shape)", () => {
	const node = (tag: string, value: string, children: AddressNode[] = []): AddressNode =>
		({ tag, value, children }) as AddressNode

	const tree = (roots: AddressNode[]): AddressTree => ({ raw: "", roots })

	it("a single bare locality is bare", () => {
		expect(isBareLocalityTree(tree([node("locality", "Paris")]))).toBe(true)
	})

	it("locality + any second component is address-shaped", () => {
		expect(isBareLocalityTree(tree([node("locality", "Paris"), node("region", "TX")]))).toBe(false)
		expect(isBareLocalityTree(tree([node("street", "Rue du Chevaleret"), node("locality", "Paris")]))).toBe(false)
	})

	it("Nested children count — a locality wrapping a house number is address-shaped", () => {
		const localityWithHouseNumber = node("locality", "Paris", [node("house_number", "8")])

		expect(isBareLocalityTree(tree([localityWithHouseNumber]))).toBe(false)
	})

	it("no locality at all is not bare-locality (a bare postcode keeps its placer)", () => {
		expect(isBareLocalityTree(tree([node("postcode", "75013")]))).toBe(false)
		expect(isBareLocalityTree(tree([]))).toBe(false)
	})
})

describe("runPipeline — defaults", () => {
	it("Runs with all stages absent — empty result without throwing", async () => {
		const result = await runPipeline("hello", {})
		expect(result.input).toBe("hello")
		expect(result.normalized.normalized).toBe("hello")
		expect(result.queryShape.knownFormats).toEqual([])
		expect(result.locale.locale).toBe("und")
		expect(result.kind.kind).toBe("structured_address")
		expect(result.tree.roots).toEqual([])
		expect(result.path).toBe("full")
	})

	it("threads the caller's locale through detectLocale stub", async () => {
		const result = await runPipeline("hello", {}, { locale: "en-US" })
		expect(result.locale.locale).toBe("en-US")
		expect(result.locale.source).toBe("caller")
		expect(result.locale.confidence).toBe(1)
	})

	it("records per-stage timing", async () => {
		const result = await runPipeline("hello", {})
		expect(result.timing["normalize"]).toBeGreaterThanOrEqual(0)
		expect(result.timing["query-shape"]).toBeGreaterThanOrEqual(0)
		expect(result.timing["locale-hint"]).toBeGreaterThanOrEqual(0)
		expect(result.timing["kind-classifier"]).toBeGreaterThanOrEqual(0)
	})
})

describe("runPipeline — stage composition", () => {
	it("Calls each stage in order: normalize → queryShape → detectLocale → classifyKind → classify → resolve", async () => {
		const order: string[] = []

		const stages: RuntimePipelineStages = {
			normalize: vi.fn((raw) => {
				order.push("normalize")

				return { raw, normalized: raw }
			}),
			computeQueryShape: vi.fn((_input) => {
				order.push("queryShape")

				return { ...EMPTY_QUERY_SHAPE_VIEW, knownFormats: [] }
			}),
			detectLocale: vi.fn(async (_in, _sh, opts) => {
				order.push("detectLocale")

				return {
					locale: opts?.hint ?? "und",
					confidence: 1,
					alternatives: [],
					source: "caller" as const,
					script: [],
					evidence: null,
				}
			}),
			classifyKind: vi.fn(async (_in, _sh, _lo) => {
				order.push("classifyKind")

				return { kind: "structured_address" as const, confidence: 0, alternatives: [], intentMarkers: null }
			}),
			classifier: {
				parse: vi.fn(async (text) => {
					order.push("classifier")

					return fakeTree(text)
				}),
			},
			resolver: {
				resolveTree: vi.fn(async (tree) => {
					order.push("resolver")

					return tree
				}),
				artifactCoverage: null,
			},
		}

		await runPipeline("hello", stages)
		expect(order).toEqual(["normalize", "queryShape", "detectLocale", "classifyKind", "classifier", "resolver"])
	})

	it("passes QueryShape into classifier.parse", async () => {
		const shape: QueryShapeLite = {
			...EMPTY_QUERY_SHAPE_VIEW,
			knownFormats: [{ format: "us_zip", span: { start: 0, end: 5 }, confidence: 0.9 }],
		}

		const classifier: AddressClassifier = { parse: vi.fn(async () => fakeTree("10118")) }

		await runPipeline("10118", {
			computeQueryShape: () => shape,
			classifier,
		})

		expect(classifier.parse).toHaveBeenCalledWith("10118", {
			queryShape: shape,
			postcodeRepair: true,
			enforceWordConsistency: WORD_CONSISTENCY_SHIP_DEFAULT,
			fst: null,
			caseNormalization: "title-case",
			placetypePair: "inherit",
			inputMode: "formatted",
		})
	})

	it("passes the street-morphology prior weights and the locale's venue-head lexicon from the stages", async () => {
		const matcher = { walk: () => null, walkFrom: () => null, accepting: () => [] }
		const lexicon = { first: () => null, last: () => null, suffix: () => null }
		const isStreetAffix = (word: string) => word === "plaza"
		const venueHead = vi.fn(() => ({ venueHead: lexicon, venueHeadOpts: { isStreetAffix } }))
		const classifier: AddressClassifier = { parse: vi.fn(async () => fakeTree("30 Rockefeller Plaza")) }

		await runPipeline(
			"30 Rockefeller Plaza",
			{ classifier, fst: matcher, streetMorphology: matcher, venueHead },
			{ locale: "en-US" }
		)

		expect(venueHead).toHaveBeenCalledWith(expect.objectContaining({ locale: "en-US" }))

		expect(classifier.parse).toHaveBeenCalledWith(
			"30 Rockefeller Plaza",
			expect.objectContaining({
				fst: matcher,
				fstStreetMorphology: matcher,
				fstStreetMorphologyOpts: NUMBERED_MORPHOLOGY_OPTS,
				venueHead: lexicon,
				venueHeadOpts: { isStreetAffix },
			})
		)
	})

	it("passes numbered street-morphology weights and no lexicon when venueHead is omitted", async () => {
		const matcher = { walk: () => null, walkFrom: () => null, accepting: () => [] }
		const classifier: AddressClassifier = { parse: vi.fn(async () => fakeTree("30 Rockefeller Plaza")) }

		await runPipeline("30 Rockefeller Plaza", { classifier, fst: matcher, streetMorphology: matcher })

		const options = (classifier.parse as ReturnType<typeof vi.fn>).mock.calls[0]![1] as Record<string, unknown>

		expect(options["fstStreetMorphologyOpts"]).toEqual(NUMBERED_MORPHOLOGY_OPTS)
		expect("venueHead" in options).toBe(false)
	})

	it("passes PipelineOpts.localeHint to classifier.parse only when the caller sets it", async () => {
		const hinted: AddressClassifier = { parse: vi.fn(async () => fakeTree("belleville")) }
		await runPipeline("belleville", { classifier: hinted }, { localeHint: "US" })
		expect(hinted.parse).toHaveBeenCalledWith("belleville", expect.objectContaining({ localeHint: "US" }))

		const unhinted: AddressClassifier = { parse: vi.fn(async () => fakeTree("belleville")) }
		await runPipeline("belleville", { classifier: unhinted }, { locale: "en-US" })
		const options = (unhinted.parse as ReturnType<typeof vi.fn>).mock.calls[0]![1] as Record<string, unknown>
		expect(options).not.toHaveProperty("localeHint")
	})

	it("parses each line break and its surrounding spaces as `, ` under lineBreaks: comma", async () => {
		const input = "206 Saint Clair Street \nFort Recovery, OH\r\n 45846"
		const rewritten = "206 Saint Clair Street, Fort Recovery, OH, 45846"
		const classifier: AddressClassifier = { parse: vi.fn(async () => fakeTree(rewritten)) }

		const result = await runPipeline(input, { classifier }, { lineBreaks: "comma" })

		expect(classifier.parse).toHaveBeenCalledWith(rewritten, expect.anything())
		expect(result.tree.raw).toBe(rewritten)

		const kept: AddressClassifier = { parse: vi.fn(async () => fakeTree(input)) }

		await runPipeline(input, { classifier: kept })

		expect(kept.parse).toHaveBeenCalledWith(input, expect.anything())
	})

	it("rewriteLineBreaks handles CRLF, LF, CR, surrounding spaces, and long whitespace runs in linear time", () => {
		const singleLine: NormalizedInputLite = { raw: "1 Main St", normalized: "1 Main St", appliedLocale: null }

		expect(rewriteLineBreaks(singleLine, "comma")).toBe(singleLine)
		expect(rewriteLineBreaks({ raw: "a\nb", normalized: "a\nb", appliedLocale: null }, "keep").normalized).toBe("a\nb")

		expect(
			rewriteLineBreaks(
				{ raw: "a \t\r\n\t b\r\nc \n \n d", normalized: "a \t\r\n\t b\r\nc \n \n d", appliedLocale: null },
				"comma"
			).normalized
		).toBe("a, b, c, , d")

		expect(
			rewriteLineBreaks({ raw: "  \n  a  \r  ", normalized: "  \n  a  \r  ", appliedLocale: null }, "comma").normalized
		).toBe(", a, ")

		// Regression test for polynomial ReDoS when a newline precedes a long run of horizontal whitespace.
		const padding = " \t".repeat(50_000)
		const adversarial = `line1\n${padding}tail`
		const started = performance.now()
		const rewritten = rewriteLineBreaks({ raw: adversarial, normalized: adversarial, appliedLocale: null }, "comma")

		expect(rewritten.normalized).toBe("line1, tail")
		expect(performance.now() - started).toBeLessThan(200)
	})

	it("threads an explicit PipelineOpts.inputMode to classifier.parse (Decision A)", async () => {
		const classifier: AddressClassifier = { parse: vi.fn(async () => fakeTree("belleville")) }
		await runPipeline("belleville", { classifier }, { inputMode: "fragmented" })
		expect(classifier.parse).toHaveBeenCalledWith("belleville", expect.objectContaining({ inputMode: "fragmented" }))
	})

	it("Threads PipelineOpts.caseNormalization to classifier.parse", async () => {
		const classifier: AddressClassifier = { parse: vi.fn(async () => fakeTree("214 JONES RD")) }
		await runPipeline("214 JONES RD", { classifier }, { caseNormalization: "preserve" })

		expect(classifier.parse).toHaveBeenCalledWith(
			"214 JONES RD",
			expect.objectContaining({ caseNormalization: "preserve" })
		)
	})

	it("skips resolver when not wired", async () => {
		const classifier = fakeClassifier(fakeTree("hello"))
		const result = await runPipeline("hello", { classifier })
		expect(result.tree.roots).toEqual([])
		expect(result.timing["resolve"]).toBeUndefined()
	})

	it("skips classifier when not wired (empty tree result)", async () => {
		const resolver = fakeResolver((t) => t)
		const result = await runPipeline("hello", { resolver })
		expect(result.tree.roots).toEqual([])
		expect(result.timing["token-classify"]).toBeUndefined()
	})
})

describe("runPipeline — fast-path routing", () => {
	const postcodeOnlyKind: QueryKindResult = {
		kind: "postcode_only",
		confidence: 0.97,
		alternatives: [],
		intentMarkers: null,
	}

	const postcodeShape: QueryShapeLite = {
		...EMPTY_QUERY_SHAPE_VIEW,
		knownFormats: [{ format: "us_zip", span: { start: 0, end: 5 }, confidence: 0.95 }],
		totalLength: 5,
		characterClass: "numeric",
	}

	it("fast-paths postcode_only inputs with matching shape", async () => {
		const classifier = fakeClassifier(fakeTree("10118"))
		const resolver = fakeResolver((t) => t)

		const stages: RuntimePipelineStages = {
			computeQueryShape: () => postcodeShape,
			classifyKind: async () => postcodeOnlyKind,
			classifier,
			resolver,
		}

		const result = await runPipeline("10118", stages)
		expect(result.path).toBe("fast-path")
		expect(classifier.parse).not.toHaveBeenCalled()
		expect(resolver.resolveTree).toHaveBeenCalled()

		expect(result.tree.roots[0]?.tag).toBe("postcode")
		expect(result.tree.roots[0]?.value).toBe("10118")
	})

	it("fast-paths locality_only inputs when shape is short + alpha", async () => {
		const localityShape: QueryShapeLite = {
			...EMPTY_QUERY_SHAPE_VIEW,
			knownFormats: [],
			totalLength: 5,
			characterClass: "alpha",
		}

		const localityKind: QueryKindResult = {
			kind: "locality_only",
			confidence: 0.96,
			alternatives: [],
			intentMarkers: null,
		}

		const classifier = fakeClassifier(fakeTree("Paris"))
		const resolver = fakeResolver((t) => t)

		const result = await runPipeline("Paris", {
			computeQueryShape: () => localityShape,
			classifyKind: async () => localityKind,
			classifier,
			resolver,
		})

		expect(result.path).toBe("fast-path")
		expect(classifier.parse).not.toHaveBeenCalled()
		expect(result.tree.roots[0]?.tag).toBe("locality")
	})

	it("forceFullPipeline disables fast-path", async () => {
		const classifier = fakeClassifier(fakeTree("10118"))
		const resolver = fakeResolver((t) => t)

		const stages: RuntimePipelineStages = {
			computeQueryShape: () => postcodeShape,
			classifyKind: async () => postcodeOnlyKind,
			classifier,
			resolver,
		}

		const result = await runPipeline("10118", stages, { forceFullPipeline: true })
		expect(result.path).toBe("full")
		expect(classifier.parse).toHaveBeenCalled()
	})

	it("does not fast-path when kind confidence is below threshold", async () => {
		const classifier = fakeClassifier(fakeTree("10118"))
		const resolver = fakeResolver((t) => t)

		const stages: RuntimePipelineStages = {
			computeQueryShape: () => postcodeShape,
			classifyKind: async () => ({ ...postcodeOnlyKind, confidence: 0.5 }),
			classifier,
			resolver,
		}

		const result = await runPipeline("10118", stages)
		expect(result.path).toBe("full")
		expect(classifier.parse).toHaveBeenCalled()
	})

	it("does not fast-path when kind says postcode but shape has no postcode hit", async () => {
		const classifier = fakeClassifier(fakeTree("hello"))
		const resolver = fakeResolver((t) => t)

		const stages: RuntimePipelineStages = {
			computeQueryShape: () => ({
				...EMPTY_QUERY_SHAPE_VIEW,
				knownFormats: [],
				totalLength: 5,
				characterClass: "alpha",
			}),
			classifyKind: async () => postcodeOnlyKind,
			classifier,
			resolver,
		}

		const result = await runPipeline("hello", stages)
		expect(result.path).toBe("full")
		expect(classifier.parse).toHaveBeenCalled()
	})

	it("fast-paths even when resolver is absent (fast-path tree is built from QueryShape alone)", async () => {
		const classifier = fakeClassifier(fakeTree("10118"))

		const stages: RuntimePipelineStages = {
			computeQueryShape: () => postcodeShape,
			classifyKind: async () => postcodeOnlyKind,
			classifier,
		}

		const result = await runPipeline("10118", stages)
		expect(result.path).toBe("fast-path")
		expect(classifier.parse).not.toHaveBeenCalled()
		expect(result.tree.roots[0]?.tag).toBe("postcode")
	})
})

describe("RunPipeline — graceful degradation", () => {
	it("classifier throwing returns an empty tree but pipeline continues", async () => {
		const classifier: AddressClassifier = {
			parse: vi.fn(async () => {
				throw new Error("classifier boom")
			}),
		}

		const resolver = fakeResolver((t) => ({
			...t,
			roots: [...t.roots, { tag: "country" as const, value: "US", start: 0, end: 2, confidence: 1, children: [] }],
		}))

		const result = await runPipeline("hello", { classifier, resolver })
		expect(result.tree.roots).toHaveLength(1)
		expect(result.tree.roots[0]?.tag).toBe("country")
	})

	it("resolver throwing returns the classifier tree unchanged", async () => {
		const classifier = fakeClassifier(
			fakeTree("hello", [{ tag: "country", value: "US", start: 0, end: 2, confidence: 1, children: [] }])
		)

		const resolver: Resolver = {
			resolveTree: vi.fn(async () => {
				throw new Error("resolver boom")
			}),
			artifactCoverage: null,
		}

		const result = await runPipeline("hello", { classifier, resolver })
		expect(result.tree.roots[0]?.tag).toBe("country")
	})
})

describe("runPipeline — abort signal", () => {
	it("throws AbortError when signal is already aborted before the call", async () => {
		const controller = new AbortController()
		controller.abort()
		await expect(runPipeline("hello", {}, { signal: controller.signal })).rejects.toThrow(/abort/i)
	})

	it("aborts between normalize and queryShape if signaled", async () => {
		const controller = new AbortController()
		const computeQueryShape = vi.fn(() => ({ ...EMPTY_QUERY_SHAPE_VIEW, knownFormats: [] }))

		const normalize = vi.fn((raw: string) => {
			controller.abort()

			return { raw, normalized: raw }
		})

		await expect(runPipeline("hello", { normalize, computeQueryShape }, { signal: controller.signal })).rejects.toThrow(
			/abort/i
		)

		expect(normalize).toHaveBeenCalled()
		expect(computeQueryShape).not.toHaveBeenCalled()
	})

	it("aborts between classifyKind and classifier if signaled", async () => {
		const controller = new AbortController()
		const classifier = fakeClassifier(fakeTree("hello"))
		const resolver = fakeResolver((t) => t)

		const classifyKind = vi.fn(async () => {
			controller.abort()

			return { kind: "structured_address" as const, confidence: 0, alternatives: [], intentMarkers: null }
		})

		await expect(
			runPipeline("hello", { classifyKind, classifier, resolver }, { signal: controller.signal })
		).rejects.toThrow(/abort/i)

		expect(classifier.parse).not.toHaveBeenCalled()
		expect(resolver.resolveTree).not.toHaveBeenCalled()
	})

	it("aborts between classifier and resolver if signaled", async () => {
		const controller = new AbortController()

		const classifier: AddressClassifier = {
			parse: vi.fn(async (text) => {
				controller.abort()

				return fakeTree(text)
			}),
		}

		const resolver = fakeResolver((t) => t)

		await expect(runPipeline("hello", { classifier, resolver }, { signal: controller.signal })).rejects.toThrow(
			/abort/i
		)

		expect(classifier.parse).toHaveBeenCalled()
		expect(resolver.resolveTree).not.toHaveBeenCalled()
	})

	it("uses signal.reason when present (custom abort reason)", async () => {
		const controller = new AbortController()
		const customReason = new Error("custom abort reason")
		controller.abort(customReason)

		await expect(runPipeline("hello", {}, { signal: controller.signal })).rejects.toThrow("custom abort reason")
	})

	it("runs to completion when signal is provided but not aborted", async () => {
		const controller = new AbortController()
		const result = await runPipeline("hello", {}, { signal: controller.signal })
		expect(result.tree).toBeDefined()
	})

	it("runs on a caller's context: its signal cancels the run, and its timing and faults are the result's", async () => {
		const context = createRequestContext()
		const result = await runPipeline("hello", {}, {}, context)

		expect(result.timing).toBe(context.timing)
		expect(result.faults).toBe(context.faults)
		expect(Object.keys(context.timing)).toContain("normalize")

		const controller = new AbortController()
		const reason = new Error("the caller left")

		controller.abort(reason)

		await expect(runPipeline("hello", {}, {}, createRequestContext({ signal: controller.signal }))).rejects.toBe(reason)
	})
})

describe("runPipeline — timing budget shape", () => {
	const postcodeShape: QueryShapeLite = {
		...EMPTY_QUERY_SHAPE_VIEW,
		knownFormats: [{ format: "us_zip", span: { start: 0, end: 5 }, confidence: 0.95 }],
		totalLength: 5,
		characterClass: "numeric",
	}

	const postcodeOnlyKind: QueryKindResult = {
		kind: "postcode_only",
		confidence: 0.97,
		alternatives: [],
		intentMarkers: null,
	}

	it("full path with all stages: normalize / query-shape / locale-hint / kind-classifier / token-classify / resolve", async () => {
		const classifier = fakeClassifier(fakeTree("hello"))
		const resolver = fakeResolver((t) => t)
		const result = await runPipeline("hello", { classifier, resolver })

		expect(Object.keys(result.timing).toSorted()).toEqual(
			["kind-classifier", "locale-hint", "normalize", "query-shape", "resolve", "token-classify"].toSorted()
		)
	})

	it("fast-path with resolver wired: omits token-classify, includes resolve", async () => {
		const classifier = fakeClassifier(fakeTree("10118"))
		const resolver = fakeResolver((t) => t)

		const result = await runPipeline("10118", {
			computeQueryShape: () => postcodeShape,
			classifyKind: async () => postcodeOnlyKind,
			classifier,
			resolver,
		})

		expect(result.path).toBe("fast-path")
		expect(result.timing["token-classify"]).toBeUndefined()
		expect(result.timing["resolve"]).toBeGreaterThanOrEqual(0)
		expect(result.timing["normalize"]).toBeGreaterThanOrEqual(0)
		expect(result.timing["kind-classifier"]).toBeGreaterThanOrEqual(0)
	})

	it("fast-path without resolver: omits both token-classify and resolve", async () => {
		const result = await runPipeline("10118", {
			computeQueryShape: () => postcodeShape,
			classifyKind: async () => postcodeOnlyKind,
		})

		expect(result.path).toBe("fast-path")
		expect(result.timing["token-classify"]).toBeUndefined()
		expect(result.timing["resolve"]).toBeUndefined()
	})

	it("full path without resolver: includes token-classify, omits resolve", async () => {
		const classifier = fakeClassifier(fakeTree("hello"))
		const result = await runPipeline("hello", { classifier })

		expect(result.path).toBe("full")
		expect(result.timing["token-classify"]).toBeGreaterThanOrEqual(0)
		expect(result.timing["resolve"]).toBeUndefined()
	})
})

describe("RunPipeline — non-graceful stage failures", () => {
	it("detectLocale throwing propagates (not swallowed)", async () => {
		const detectLocale = vi.fn(async () => {
			throw new Error("locale detector exploded")
		})

		await expect(runPipeline("hello", { detectLocale })).rejects.toThrow("locale detector exploded")
	})

	it("classifyKind throwing propagates (not swallowed)", async () => {
		const classifyKind = vi.fn(async () => {
			throw new Error("kind classifier exploded")
		})

		await expect(runPipeline("hello", { classifyKind })).rejects.toThrow("kind classifier exploded")
	})

	it("normalize throwing propagates (synchronous failure)", async () => {
		const normalize = vi.fn(() => {
			throw new Error("normalize exploded")
		})

		await expect(runPipeline("hello", { normalize })).rejects.toThrow("normalize exploded")
	})

	it("computeQueryShape throwing propagates (synchronous failure)", async () => {
		const computeQueryShape = vi.fn(() => {
			throw new Error("queryShape exploded")
		})

		await expect(runPipeline("hello", { computeQueryShape })).rejects.toThrow("queryShape exploded")
	})

	it("Resolver throwing on fast-path returns the fast-path tree unchanged (graceful)", async () => {
		const postcodeShape: QueryShapeLite = {
			...EMPTY_QUERY_SHAPE_VIEW,
			knownFormats: [{ format: "us_zip", span: { start: 0, end: 5 }, confidence: 0.95 }],
			totalLength: 5,
			characterClass: "numeric",
		}

		const resolver: Resolver = {
			resolveTree: vi.fn(async () => {
				throw new Error("resolver exploded")
			}),
			artifactCoverage: null,
		}

		const result = await runPipeline("10118", {
			computeQueryShape: () => postcodeShape,
			classifyKind: async () => ({
				kind: "postcode_only" as const,
				confidence: 0.97,
				alternatives: [],
				intentMarkers: null,
			}),
			resolver,
		})

		expect(result.path).toBe("fast-path")
		expect(result.tree.roots[0]?.tag).toBe("postcode")
		expect(result.tree.roots[0]?.value).toBe("10118")
	})
})

describe("runPipeline — locale + opts threading", () => {
	it("passes locale hint to detectLocale", async () => {
		const detectLocale = vi.fn(
			async (_in: NormalizedInputLite, _sh: QueryShapeLite, opts?: { hint?: string }): Promise<LocaleHint> => ({
				locale: opts?.hint ?? "und",
				confidence: 1,
				alternatives: [],
				source: "caller",
				script: [],
				evidence: null,
			})
		)

		await runPipeline("hello", { detectLocale }, { locale: "fr-FR" })
		expect(detectLocale).toHaveBeenCalledWith(expect.anything(), expect.anything(), { hint: "fr-FR" })
	})

	it("passes resolveOpts to resolver", async () => {
		const resolver: Resolver = { resolveTree: vi.fn(async (t) => t), artifactCoverage: null }
		await runPipeline("hello", { resolver }, { resolveOpts: { maxLookups: 3 } })
		expect(resolver.resolveTree).toHaveBeenCalledWith(expect.anything(), { maxLookups: 3 })
	})
})

describe("RunPipeline — coarse-placer soft prior", () => {
	function captureResolveOpts() {
		const seen: Array<unknown> = []

		const resolver: Resolver = {
			resolveTree: vi.fn(async (t, opts) => {
				seen.push(opts)

				return t
			}),
			artifactCoverage: null,
		}

		return { resolver, seen }
	}

	it("a confident in-map guess becomes an anchorPosterior fed to the resolver", async () => {
		const { resolver, seen } = captureResolveOpts()
		const placeCountry = vi.fn(() => ({ country: "FR", confidence: 0.94 }))
		await runPipeline("12 rue de la Paix, Paris", { resolver, placeCountry })
		expect(placeCountry).toHaveBeenCalledOnce()

		expect(seen[0]).toMatchObject({
			anchorPosterior: { FR: 0.94 },
			anchorWeight: 1,
		})
	})

	it("uses the placer's full posterior distribution when supplied (vs the one-hot argmax)", async () => {
		const { resolver, seen } = captureResolveOpts()

		const placeCountry = vi.fn(() => ({ country: "FR", confidence: 0.45, posterior: { FR: 0.45, GB: 0.4 } }))
		await runPipeline("Birmingham", { resolver, placeCountry })
		expect(seen[0]).toMatchObject({ anchorPosterior: { FR: 0.45, GB: 0.4 }, anchorWeight: 1 })
	})

	it("preserves the caller's resolveOpts fields while injecting the posterior", async () => {
		const { resolver, seen } = captureResolveOpts()
		const placeCountry = vi.fn(() => ({ country: "DE", confidence: 0.97 }))
		await runPipeline("Hauptstraße 5, Berlin", { resolver, placeCountry }, { resolveOpts: { maxLookups: 7 } })
		expect(seen[0]).toMatchObject({ maxLookups: 7, anchorPosterior: { DE: 0.97 } })
	})

	it("hard-filters a confident safelisted guess", async () => {
		const placeCountry = vi.fn(() => ({ country: "DE", confidence: 0.97 }))

		const byDefault = captureResolveOpts()
		await runPipeline("Hauptstraße 5, Berlin", { resolver: byDefault.resolver, placeCountry })
		expect(byDefault.seen[0]).toMatchObject({ hardCountry: "DE" })
	})

	it("abstains (country: null) ⇒ no posterior injected", async () => {
		const { resolver, seen } = captureResolveOpts()
		const placeCountry = vi.fn(() => ({ country: null, confidence: 0.3 }))
		await runPipeline("ambiguous text", { resolver, placeCountry }, { resolveOpts: { maxLookups: 2 } })
		expect(seen[0]).toEqual({ maxLookups: 2 })
	})

	it("OTHER (off-map) ⇒ no posterior injected", async () => {
		const { resolver, seen } = captureResolveOpts()
		const placeCountry = vi.fn(() => ({ country: "OTHER", confidence: 0.99 }))
		await runPipeline("улица Пушкина", { resolver, placeCountry })
		expect(seen[0]).toBeUndefined()
	})

	it("defers to a caller-supplied anchorPosterior (a stronger postcode anchor) — never overwrites", async () => {
		const { resolver, seen } = captureResolveOpts()
		const placeCountry = vi.fn(() => ({ country: "FR", confidence: 0.94 }))

		await runPipeline(
			"75002",
			{ resolver, placeCountry },
			{ resolveOpts: { anchorPosterior: { GB: 1 }, anchorWeight: 2 } }
		)

		expect(seen[0]).toEqual({ anchorPosterior: { GB: 1 }, anchorWeight: 2 })
	})

	it("respects a caller-supplied anchorWeight while injecting the placer's posterior", async () => {
		const { resolver, seen } = captureResolveOpts()
		const placeCountry = vi.fn(() => ({ country: "ES", confidence: 0.9 }))
		await runPipeline("Calle Mayor 1, Madrid", { resolver, placeCountry }, { resolveOpts: { anchorWeight: 3.5 } })
		expect(seen[0]).toMatchObject({ anchorPosterior: { ES: 0.9 }, anchorWeight: 3.5 })
	})

	it("records place-country timing only when the stage is wired", async () => {
		const placeCountry = vi.fn(() => ({ country: "US", confidence: 0.95 }))
		const withStage = await runPipeline("350 5th Ave, New York", { placeCountry })
		expect(withStage.timing["place-country"]).toBeGreaterThanOrEqual(0)
		const without = await runPipeline("350 5th Ave, New York", {})
		expect(without.timing["place-country"]).toBeUndefined()
	})

	it("flows the posterior on the fast-path too (postcode_only)", async () => {
		const { resolver, seen } = captureResolveOpts()
		const placeCountry = vi.fn(() => ({ country: "US", confidence: 0.96 }))

		const postcodeShape: QueryShapeLite = {
			...EMPTY_QUERY_SHAPE_VIEW,
			knownFormats: [{ format: "us_zip", span: { start: 0, end: 5 }, confidence: 0.95 }],
			totalLength: 5,
			characterClass: "numeric",
		}

		const result = await runPipeline("10118", {
			computeQueryShape: () => postcodeShape,
			classifyKind: async () => ({
				kind: "postcode_only" as const,
				confidence: 0.97,
				alternatives: [],
				intentMarkers: null,
			}),
			resolver,
			placeCountry,
		})

		expect(result.path).toBe("fast-path")
		expect(seen[0]).toMatchObject({ anchorPosterior: { US: 0.96 }, anchorWeight: 1 })
	})
})

describe("Stage faults — a swallowed stage crash is recorded, never silent", () => {
	const throwingClassifier = (error: unknown): AddressClassifier => ({
		parse: vi.fn(async () => {
			throw error
		}),
	})

	it("a clean run reports an EMPTY fault list (absence is stated, not implied)", async () => {
		const result = await runPipeline("350 5th Ave, New York, NY 10118", {
			classifier: fakeClassifier(fakeTree("350 5th Ave, New York, NY 10118")),
		})

		expect(result.faults).toEqual([])
	})

	it("records a classifier throw as a `classifier` fault while still returning a tree", async () => {
		const boom = new TypeError("emissions[pi] is not iterable")

		const result = await runPipeline("350 5th Ave, New York, NY 10118", { classifier: throwingClassifier(boom) })

		expect(result.path).toBe("full")
		expect(result.faults).toHaveLength(1)

		expect(result.faults[0]).toMatchObject({
			stage: "classifier",
			name: "TypeError",
			message: "emissions[pi] is not iterable",
		})

		expect(result.faults[0]!.cause).toBe(boom)
	})

	it("survives a non-Error throw (a string) without losing the fault", async () => {
		const result = await runPipeline("350 5th Ave", { classifier: throwingClassifier("kaboom") })

		expect(result.faults).toHaveLength(1)
		expect(result.faults[0]).toMatchObject({ stage: "classifier", name: "Error", message: "kaboom" })
	})

	it("records grouper and resolver throws the same way", async () => {
		const result = await runPipeline("350 5th Ave, New York, NY 10118", {
			classifier: fakeClassifier(fakeTree("350 5th Ave, New York, NY 10118")),
			groupPhrases: vi.fn(async () => {
				throw new RangeError("grouper blew up")
			}),
			resolver: {
				resolveTree: vi.fn(async () => {
					throw new Error("backend closed")
				}),
				artifactCoverage: null,
			},
		})

		expect(result.faults.map((f) => f.stage)).toEqual(["phrase-grouper", "resolver"])
		expect(result.faults[0]).toMatchObject({ name: "RangeError", message: "grouper blew up" })
		expect(result.faults[1]).toMatchObject({ name: "Error", message: "backend closed" })
	})

	it("records a resolver throw on the FAST path too", async () => {
		const postcodeShape: QueryShapeLite = {
			...EMPTY_QUERY_SHAPE_VIEW,
			knownFormats: [{ format: "us_zip", span: { start: 0, end: 5 }, confidence: 0.95 }],
			totalLength: 5,
			characterClass: "numeric",
		}

		const result = await runPipeline("10118", {
			computeQueryShape: () => postcodeShape,
			classifyKind: async () => ({
				kind: "postcode_only" as const,
				confidence: 0.97,
				alternatives: [],
				intentMarkers: null,
			}),
			resolver: {
				resolveTree: vi.fn(async () => {
					throw new Error("backend closed")
				}),
				artifactCoverage: null,
			},
		})

		expect(result.path).toBe("fast-path")

		expect(result.faults).toEqual([
			expect.objectContaining({ stage: "resolver", name: "Error", message: "backend closed" }),
		])
	})
})
