// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Unit tests for Hugging Face Hub model-repository sync planning and bucket retention planning.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import {
	buildHFUploadArgs,
	LEGACY_BUCKET_TOP_LEVEL_ENTRIES,
	planHFBucketRetention,
	planHFModelRepoFiles,
	resolveHFModelRepoID,
} from "#tools/release-tools/publish/hub"

describe("resolveHFModelRepoID", () => {
	it("interpolates the locale into the default and custom templates", () => {
		expect(resolveHFModelRepoID("en-US")).toBe("sister-software/mailwoman-en-us")
		expect(resolveHFModelRepoID("cjk")).toBe("sister-software/mailwoman-cjk")
		expect(resolveHFModelRepoID("fr-fr", "example-org/model-${locale}")).toBe("example-org/model-fr-fr")
	})

	it("rejects an empty locale", () => {
		expect(() => resolveHFModelRepoID("   ")).toThrow(/locale is required/)
	})
})

describe("planHFModelRepoFiles", () => {
	it("plans a byte-stem release with transitions, lexicons, license, and provenance", async () => {
		await using dir = await temporaryDirectory("mw-hf-hub-plan-")
		const model = dir.path("model.onnx")
		const card = dir.path("model-card.json")
		const readme = dir.path("README.md")
		const license = dir.path("LICENSE.md")
		const provenance = dir.path("PROVENANCE.json")
		const crf = dir.path("crf-transitions.json")
		const semi = dir.path("semi-crf-transitions.json")
		const families = dir.path("grammar-families.json")
		const gaz = dir.path("anchor-lexicon-v1.json")
		const country = dir.path("country-surface-lexicon-v1.json")
		const street = dir.path("street-type-lexicon-v3.json")
		const locality = dir.path("locality-surface-lexicon-v7.json")
		const postcodeUS = dir.path("postcode-us.bin")
		const prefixUS = dir.path("postcode-prefix-us.bin")
		const pairUS = dir.path("pair-index-us.bin")

		await Promise.all([
			writeLocalTextFile("onnx-bytes", model),
			writeLocalJSONFile({ version: "12.0.0", encoder: "byte-stem" }, card),
			writeLocalTextFile("# Model Card\n", readme),
			writeLocalTextFile("AGPL-3.0-only OR LicenseRef-Commercial\n", license),
			writeLocalJSONFile({ version: "12.0.0" }, provenance),
			writeLocalJSONFile({ transitions: [] }, crf),
			writeLocalJSONFile({ transitions: [] }, semi),
			writeLocalJSONFile({ families: [] }, families),
			writeLocalJSONFile({}, gaz),
			writeLocalJSONFile({}, country),
			writeLocalJSONFile({}, street),
			writeLocalJSONFile({}, locality),
			writeLocalTextFile("pcb1", postcodeUS),
			writeLocalTextFile("pfx1", prefixUS),
			writeLocalTextFile("pix1", pairUS),
		])

		const plan = await planHFModelRepoFiles({
			version: "12.0.0",
			locale: "en-us",
			repoID: "sister-software/mailwoman-en-us",
			model: model.toString(),
			modelCard: card.toString(),
			readme: readme.toString(),
			license: license.toString(),
			provenance: provenance.toString(),
			crfTransitions: crf.toString(),
			semiCRFTransitions: semi.toString(),
			grammarFamilies: families.toString(),
			gazetteerLexicon: gaz.toString(),
			countryLexicon: country.toString(),
			streetTypeLexicon: street.toString(),
			localitySurfaceLexicon: locality.toString(),
			postcodes: postcodeUS.toString(),
			postcodePrefixes: prefixUS.toString(),
			pairIndexes: pairUS.toString(),
		})

		expect(plan.repoID).toBe("sister-software/mailwoman-en-us")
		expect(plan.version).toBe("v12.0.0")
		expect(plan.encoderKind).toBe("byte-stem")
		expect(plan.tag).toBe("v12.0.0")
		expect(plan.deletePattern).toBe("*")
		expect(plan.derivedRemoteNames).toEqual(["model.mwn1", "locality-surface-lexicon-v7.bin"])

		expect(plan.files.map((file) => file.remoteName)).toEqual([
			"model.onnx",
			"model-card.json",
			"README.md",
			"LICENSE",
			"PROVENANCE.json",
			"crf-transitions.json",
			"semi-crf-transitions.json",
			"grammar-families.json",
			"anchor-lexicon-v1.json",
			"country-surface-lexicon-v1.json",
			"street-type-lexicon-v3.json",
			"locality-surface-lexicon-v7.json",
			"postcode-us.bin",
			"postcode-prefix-us.bin",
			"pair-index-us.bin",
		])
	})

	it("includes localized sibling README.*.md files beside the primary README.md", async () => {
		await using dir = await temporaryDirectory("mw-hf-hub-i18n-")
		const model = dir.path("model.onnx")
		const card = dir.path("model-card.json")
		const readme = dir.path("README.md")
		const readmeDe = dir.path("README.de.md")
		const readmeJa = dir.path("README.ja.md")

		await Promise.all([
			writeLocalTextFile("onnx-bytes", model),
			writeLocalJSONFile({ version: "12.0.0", encoder: "byte-stem" }, card),
			writeLocalTextFile("# Model Card\n", readme),
			writeLocalTextFile("# Modellkarte\n", readmeDe),
			writeLocalTextFile("# モデルカード\n", readmeJa),
		])

		const plan = await planHFModelRepoFiles({
			version: "12.0.0",
			locale: "en-us",
			repoID: "sister-software/mailwoman-en-us",
			model: model.toString(),
			modelCard: card.toString(),
			readme: readme.toString(),
		})

		expect(plan.files.map((file) => file.remoteName)).toEqual([
			"model.onnx",
			"model-card.json",
			"README.md",
			"README.de.md",
			"README.ja.md",
		])
	})

	it("builds upload args matching the planned delete pattern", async () => {
		await using dir = await temporaryDirectory("mw-hf-hub-args-")
		const model = dir.path("model.onnx")
		const card = dir.path("model-card.json")
		const readme = dir.path("README.md")

		await Promise.all([
			writeLocalTextFile("onnx-bytes", model),
			writeLocalJSONFile({ version: "12.0.0", encoder: "byte-stem" }, card),
			writeLocalTextFile("# Model Card\n", readme),
		])

		const plan = await planHFModelRepoFiles({
			version: "12.0.0",
			locale: "en-us",
			repoID: "sister-software/mailwoman-en-us",
			model: model.toString(),
			modelCard: card.toString(),
			readme: readme.toString(),
		})

		expect(buildHFUploadArgs(plan, "/tmp/stage")).toEqual([
			"upload",
			"sister-software/mailwoman-en-us",
			"/tmp/stage",
			".",
			"--type",
			"model",
			"--commit-message",
			"Release v12.0.0 (en-us)",
			"--delete",
			"*",
		])
	})

	it("plans a character-path CJK release with char-vocab and no tag when tag is false", async () => {
		await using dir = await temporaryDirectory("mw-hf-hub-cjk-")
		const model = dir.path("model.onnx")
		const card = dir.path("model-card.json")
		const readme = dir.path("README.md")
		const vocab = dir.path("char-vocab.json")

		await Promise.all([
			writeLocalTextFile("onnx-cjk", model),
			writeLocalJSONFile({ version: "0.0.3", encoder: "char" }, card),
			writeLocalTextFile("# CJK\n", readme),
			writeLocalJSONFile({ "<pad>": 0, "<unk>": 1 }, vocab),
		])

		const plan = await planHFModelRepoFiles({
			version: "v0.0.3",
			locale: "cjk",
			repoID: "sister-software/mailwoman-cjk",
			model: model.toString(),
			modelCard: card.toString(),
			readme: readme.toString(),
			charVocab: vocab.toString(),
			tag: false,
			deleteMissing: false,
		})

		expect(plan.tag).toBeNull()
		expect(plan.encoderKind).toBe("char")
		expect(plan.derivedRemoteNames).toEqual([])
		expect(plan.deletePattern).toBeNull()

		expect(plan.files.map((file) => file.remoteName)).toEqual([
			"model.onnx",
			"model-card.json",
			"README.md",
			"char-vocab.json",
		])
	})

	it("includes explicit slim browser artifacts and avoids re-deriving them", async () => {
		await using dir = await temporaryDirectory("mw-hf-hub-slim-")
		const model = dir.path("model.onnx")
		const packed = dir.path("model.mwn1")
		const card = dir.path("model-card.json")
		const readme = dir.path("README.md")
		const localityJSON = dir.path("locality-surface-lexicon-v7.json")
		const localityBin = dir.path("locality-surface-lexicon-v7.bin")
		const slimFST = dir.path("fst-en-US-slim.bin")
		const morphFST = dir.path("fst-street-morphology.bin")
		const postcodeGB = dir.path("postcode-gb.bin")
		const postcodeGBSectors = dir.path("postcode-gb-sectors.bin")
		const manifest = dir.path("hub-releases.json")

		await Promise.all([
			writeLocalTextFile("onnx-bytes", model),
			writeLocalTextFile("mwn1-bytes", packed),
			writeLocalJSONFile({ version: "12.6.0", encoder: "byte-stem" }, card),
			writeLocalTextFile("# Model Card\n", readme),
			writeLocalJSONFile({}, localityJSON),
			writeLocalTextFile("glx1", localityBin),
			writeLocalTextFile("fst-slim", slimFST),
			writeLocalTextFile("fst-morph", morphFST),
			writeLocalTextFile("pcb1-gb", postcodeGB),
			writeLocalTextFile("pcb1-gb-sectors", postcodeGBSectors),
			writeLocalJSONFile({ locale: "en-us", defaultVersion: "v12.6.0", releases: [] }, manifest),
		])

		const plan = await planHFModelRepoFiles({
			version: "v12.6.0",
			locale: "en-us",
			repoID: "sister-software/mailwoman-en-us",
			model: model.toString(),
			packedModel: packed.toString(),
			modelCard: card.toString(),
			readme: readme.toString(),
			localitySurfaceLexicon: localityJSON.toString(),
			localitySurfaceLexiconBin: localityBin.toString(),
			slimFST: slimFST.toString(),
			streetMorphologyFST: morphFST.toString(),
			postcodes: postcodeGB.toString(),
			postcodeGBSectors: postcodeGBSectors.toString(),
			releasesManifest: manifest.toString(),
		})

		expect(plan.derivedRemoteNames).toEqual([])

		expect(plan.files.map((file) => file.remoteName)).toEqual([
			"model.onnx",
			"model-card.json",
			"README.md",
			"model.mwn1",
			"locality-surface-lexicon-v7.json",
			"locality-surface-lexicon-v7.bin",
			"fst-en-US-slim.bin",
			"fst-street-morphology.bin",
			"postcode-gb-sectors.bin",
			"releases.json",
			"postcode-gb.bin",
		])

		const derivedPlan = await planHFModelRepoFiles({
			version: "v12.6.0",
			locale: "en-us",
			repoID: "sister-software/mailwoman-en-us",
			model: model.toString(),
			modelCard: card.toString(),
			readme: readme.toString(),
			fst: slimFST.toString(),
			localitySurfaceLexicon: localityJSON.toString(),
			postcodes: postcodeGB.toString(),
		})

		expect(derivedPlan.derivedRemoteNames).toEqual([
			"model.mwn1",
			"fst-en-US-slim.bin",
			"locality-surface-lexicon-v7.bin",
			"postcode-gb-sectors.bin",
		])
	})

	it("rejects missing or empty files and conflicting basenames", async () => {
		await using dir = await temporaryDirectory("mw-hf-hub-errors-")
		const model = dir.path("model.onnx")
		const card = dir.path("model-card.json")
		const readme = dir.path("README.md")
		const empty = dir.path("empty.bin")
		const p1 = dir.path("a", "postcode-us.bin")
		const p2 = dir.path("b", "postcode-us.bin")

		await Promise.all([
			writeLocalTextFile("onnx", model),
			writeLocalJSONFile({ version: "12.0.0" }, card),
			writeLocalTextFile("# card\n", readme),
			writeLocalTextFile("", empty),
			writeLocalTextFile("one", p1),
			writeLocalTextFile("two", p2),
		])

		await expect(
			planHFModelRepoFiles({
				version: "v12.0.0",
				locale: "en-us",
				repoID: "sister-software/mailwoman-en-us",
				model: dir.path("missing.onnx").toString(),
				modelCard: card.toString(),
				readme: readme.toString(),
			})
		).rejects.toThrow(/file does not exist/)

		await expect(
			planHFModelRepoFiles({
				version: "v12.0.0",
				locale: "en-us",
				repoID: "sister-software/mailwoman-en-us",
				model: model.toString(),
				modelCard: card.toString(),
				readme: readme.toString(),
				postcodes: empty.toString(),
			})
		).rejects.toThrow(/empty/)

		await expect(
			planHFModelRepoFiles({
				version: "v12.0.0",
				locale: "en-us",
				repoID: "sister-software/mailwoman-en-us",
				model: model.toString(),
				modelCard: card.toString(),
				readme: readme.toString(),
				postcodes: `${p1.toString()},${p2.toString()}`,
			})
		).rejects.toThrow(/two distinct files map to Hub path postcode-us\.bin/)
	})
})

describe("planHFBucketRetention", () => {
	it("retains every version listed in keepByLocale and schedules unreferenced versions for deletion", () => {
		const plan = planHFBucketRetention({
			versionedDirs: [
				"en-us/v0.5.4",
				"en-us/v9.1.0",
				"en-us/v11.2.0",
				"en-us/v11.5.0",
				"en-us/v12.0.0",
				"cjk/v0.0.1",
				"cjk/v0.0.2",
				"cjk/v0.0.3",
			],
			topLevelEntries: ["en-us", "cjk", ...LEGACY_BUCKET_TOP_LEVEL_ENTRIES],
			keepByLocale: {
				"en-us": ["12.0.0", "v11.5.0", "v11.2.0"],
				cjk: ["v0.0.3"],
			},
			pruneLegacy: false,
		})

		expect(plan.keep).toEqual(["cjk/v0.0.3", "en-us/v11.2.0", "en-us/v11.5.0", "en-us/v12.0.0"])
		expect(plan.deleteDirs).toEqual(["cjk/v0.0.1", "cjk/v0.0.2", "en-us/v0.5.4", "en-us/v9.1.0"])
		expect(plan.deleteFiles).toEqual([])
	})

	it("includes legacy May 2026 top-level directories and files only when pruneLegacy is true", () => {
		const plan = planHFBucketRetention({
			versionedDirs: ["en-us/v12.0.0"],
			topLevelEntries: ["en-us", "cjk", ...LEGACY_BUCKET_TOP_LEVEL_ENTRIES, "other-untouched"],
			keepByLocale: { "en-us": ["v12.0.0"] },
			pruneLegacy: true,
		})

		expect(plan.keep).toEqual(["en-us/v12.0.0"])
		expect(plan.deleteDirs).toEqual(["fst", "tokenizer", "wof"])

		expect(plan.deleteFiles).toEqual([
			"fst-en-US.bin",
			"releases_v0.5.3_model.onnx",
			"releases_v0.5.3_tokenizer.model",
			"wof-hot.db",
		])
	})
})
