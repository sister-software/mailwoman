// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The base directory is per key: a path resolved against the wrong base degrades
 *   `existsSync → undefined` and reports the artifact absent rather than wrong.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import type { PathBuilder } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { readWeightsRecipe } from "#release-kit/weights/weights-recipe"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function fixture(config: unknown): Promise<{ repoRoot: PathBuilder; dataRoot: PathBuilder }> {
	const repoRoot = fixtures.use(await temporaryDirectory("mw-recipe-repo-")).path
	const dataRoot = fixtures.use(await temporaryDirectory("mw-recipe-data-")).path

	await makeDirectories(repoRoot)
	await writeLocalJSONFile(config, repoRoot("release.config.json"))

	return { repoRoot, dataRoot }
}

const CONFIG = {
	locales: ["en-us", "en-gb"],
	weights: { model: "models/quantized/m.onnx" },
	softFeed: {
		gazetteerLexicon: "data/gazetteer/anchor-lexicon-v1.json",
		countryLexicon: "data/gazetteer/country-surface-lexicon-v1.json",
		streetTypeLexicon: "data/gazetteer/street-type-lexicon-v3.json",
		localitySurfaceLexicon: "gazetteer/locality-surface-lexicon-v7.json",
		postcodeDBByCountry: { us: "postalcode-us.db" },
		pairIndexByCountry: { us: { delta: 10, boroughDB: "x.db" }, gb: { source: "y.csv", delta: 8 } },
	},
}

describe("readWeightsRecipe — the base directory is per key", () => {
	it("resolves the model against the DATA root and omits tokenizer when unconfigured", async () => {
		const { repoRoot, dataRoot } = await fixture(CONFIG)
		const recipe = await readWeightsRecipe(repoRoot, dataRoot)

		expect(recipe.model).toBe(dataRoot("models/quantized/m.onnx").toString())
		expect(recipe.tokenizer).toBeNull()
		expect(recipe.linkableFor("en-us").some((a) => a.shippedName === "tokenizer.model")).toBe(false)
	})

	it("resolves the three COMMITTED lexicons against the REPO root", async () => {
		const { repoRoot, dataRoot } = await fixture(CONFIG)

		const by = new Map(
			(await readWeightsRecipe(repoRoot, dataRoot)).linkableFor("en-us").map((a) => [a.shippedName, a])
		)

		const repoRootString = repoRoot.toString()

		for (const name of ["anchor-lexicon-v1.json", "country-surface-lexicon-v1.json", "street-type-lexicon-v3.json"]) {
			expect(by.get(name)?.sourcePath.startsWith(repoRootString), `${name} must be repo-relative`).toBe(true)
		}
	})

	it("resolves the BUILT locality-surface lexicon against the DATA root", async () => {
		const { repoRoot, dataRoot } = await fixture(CONFIG)

		const by = new Map(
			(await readWeightsRecipe(repoRoot, dataRoot)).linkableFor("en-us").map((a) => [a.shippedName, a])
		)

		expect(by.get("locality-surface-lexicon-v7.json")?.sourcePath).toBe(
			dataRoot("gazetteer/locality-surface-lexicon-v7.json").toString()
		)
	})

	it("lets an absolute config entry pass through, matching copy-weights.ts", async () => {
		const { repoRoot, dataRoot } = await fixture({
			...CONFIG,
			softFeed: { ...CONFIG.softFeed, postcodeDBByCountry: { us: "/elsewhere/postalcode-us.db" } },
		})

		const buildable = (await readWeightsRecipe(repoRoot, dataRoot)).buildableFor("en-us")

		expect(buildable.find((a) => a.shippedName === "postcode-us.bin")?.inputPath).toBe("/elsewhere/postalcode-us.db")
	})
})

describe("readWeightsRecipe — buildable is not linkable", () => {
	it("reports the postcode BINARY as buildable from the extract, never as a linkable file", async () => {
		const { repoRoot, dataRoot } = await fixture(CONFIG)
		const recipe = await readWeightsRecipe(repoRoot, dataRoot)

		// The config names `postalcode-us.db` while the resolver looks for `postcode-us.bin`;
		// treating the entry as linkable would report the artifact absent rather than wrong.
		expect(recipe.linkableFor("en-us").some((a) => a.shippedName.startsWith("postcode-"))).toBe(false)

		const postcode = recipe.buildableFor("en-us").find((a) => a.shippedName === "postcode-us.bin")

		expect(postcode?.inputPath).toBe(dataRoot("db", "wof", "postalcode-us.db").toString())
	})

	it("reports a pair index for every country the config names, whatever the entry's shape", async () => {
		// The two entries differ in shape and neither includes a `db` key.
		const { repoRoot, dataRoot } = await fixture(CONFIG)
		const recipe = await readWeightsRecipe(repoRoot, dataRoot)

		expect(recipe.buildableFor("en-us").some((a) => a.shippedName === "pair-index-us.bin")).toBe(true)
		expect(recipe.buildableFor("en-gb").some((a) => a.shippedName === "pair-index-gb.bin")).toBe(true)
	})

	it("names no pair index for a country the config omits", async () => {
		const { repoRoot, dataRoot } = await fixture(CONFIG)

		expect((await readWeightsRecipe(repoRoot, dataRoot)).buildableFor("fr-fr")).toHaveLength(0)
	})
})

describe("readWeightsRecipe — the dev-only FSTs", () => {
	it("names both FSTs even though the release config does not", async () => {
		// They're dev-only — `copy-weights.ts` ships neither — so their absence resolves
		// the gazetteer and street-context priors off with no error.
		const { repoRoot, dataRoot } = await fixture(CONFIG)

		const names = (await readWeightsRecipe(repoRoot, dataRoot)).linkableFor("en-gb").map((a) => a.shippedName)

		expect(names).toContain("fst-en-gb.bin")
		expect(names).toContain("fst-street-morphology.bin")
	})
})

describe("readWeightsRecipe — an overlay that declares a base", () => {
	it("lists no graph or tokenizer for it, and both for a package that declares none", async () => {
		const { repoRoot, dataRoot } = await fixture(CONFIG)
		const gbPackage = repoRoot("packages", "neural-weights-en-gb")
		const usPackage = repoRoot("packages", "neural-weights-en-us")

		await makeDirectories(gbPackage, usPackage)

		await writeLocalJSONFile(
			{ name: "@mailwoman/neural-weights-en-gb", mailwoman: { baseWeights: "@mailwoman/neural-weights-en-us" } },
			gbPackage("package.json")
		)

		await writeLocalJSONFile({ name: "@mailwoman/neural-weights-en-us" }, usPackage("package.json"))

		const recipe = await readWeightsRecipe(repoRoot, dataRoot)
		const gb = recipe.linkableFor("en-gb").map((a) => a.shippedName)
		const us = recipe.linkableFor("en-us").map((a) => a.shippedName)

		expect(recipe.inheritsBase("en-gb")).toBe(true)
		expect(gb).not.toContain("model.onnx")
		expect(gb).toContain("fst-en-gb.bin")
		expect(us).toContain("model.onnx")
	})
})

describe("readWeightsRecipe — overrides", () => {
	it("takes the model override outright, so callers cannot disagree about precedence", async () => {
		const { repoRoot, dataRoot } = await fixture(CONFIG)
		const recipe = await readWeightsRecipe(repoRoot, dataRoot, { model: "/tmp/experiment.onnx" })

		expect(recipe.model).toBe("/tmp/experiment.onnx")
		expect(recipe.tokenizer).toBeNull()
	})
})
