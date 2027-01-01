// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The integrity table and slim runtime sibling artifacts `mailwoman release hf`
 *   writes into a release entry, read back by the browser runtime.
 */

import { artifactMismatch, readArtifactIntegrityTable } from "@mailwoman/browser-runtime/integrity"
import { isGazetteerLexiconBinary, parseGazetteerLexiconBinary } from "@mailwoman/neural/channels/gazetteer-inference"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalFile, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { PostcodeBinaryLookup, serializePostcodeBinary } from "@mailwoman/postcode/binary-resolver"
import { deserializeFSTWeb } from "@mailwoman/resolver-wof-sqlite/fst/deserialize-web"
import { FSTMatcher } from "@mailwoman/resolver-wof-sqlite/fst/matcher"
import { serializeFST } from "@mailwoman/resolver-wof-sqlite/fst/serialize"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, it, vi } from "vitest"

import { releaseArtifactIntegrity } from "#tools/release-tools/publish/hf"
import { stageSlimReleaseArtifacts } from "#tools/release-tools/publish/slim"

describe("releaseArtifactIntegrity", () => {
	it("records each upload's length and sha256 under its served name, in a form the runtime reads back", async () => {
		await using directory = await temporaryDirectory("mw-hf-integrity-")
		const model = directory.path("model.onnx")
		const anchors = directory.path("postcode-us.bin")

		await writeLocalTextFile("model bytes", model)
		await writeLocalTextFile("postcode", anchors)

		const table = await releaseArtifactIntegrity([
			{ remoteName: "model.onnx", localPath: model.toString() },
			{ remoteName: "postcode-us.bin", localPath: anchors.toString() },
		])

		expect(table).toEqual({
			"model.onnx": { bytes: 11, sha256: sha256Hex("model bytes") },
			"postcode-us.bin": { bytes: 8, sha256: sha256Hex("postcode") },
		})

		// The table crosses the wire as JSON, so the reader is given the parsed text the bucket serves.
		const read = readArtifactIntegrityTable(parseJSONStrict(stringifyJSON(table)), "vX")

		expect(read).toEqual(table)
		await expect(artifactMismatch(new TextEncoder().encode("model bytes"), read!["model.onnx"]!)).resolves.toBeNull()
	})

	it("accepts the same file uploaded twice and refuses two different files served under one name", async () => {
		await using directory = await temporaryDirectory("mw-hf-integrity-")
		const first = directory.path("a", "fst-en-US.bin")
		const second = directory.path("b", "fst-en-US.bin")

		await writeLocalTextFile("one", first)
		await writeLocalTextFile("two", second)

		await expect(
			releaseArtifactIntegrity([
				{ remoteName: "fst-en-US.bin", localPath: first.toString() },
				{ remoteName: "fst-en-US.bin", localPath: first.toString() },
			])
		).resolves.toHaveProperty(["fst-en-US.bin", "bytes"], 3)

		await expect(
			releaseArtifactIntegrity([
				{ remoteName: "fst-en-US.bin", localPath: first.toString() },
				{ remoteName: "fst-en-US.bin", localPath: second.toString() },
			])
		).rejects.toThrow(/different contents are served as fst-en-US\.bin/)
	})
})

describe("stageSlimReleaseArtifacts", () => {
	it("automatically derives all four slim runtime artifacts and produces verifiable integrity entries", async () => {
		await using inputDir = await temporaryDirectory("mw-hf-slim-in-")
		await using stageDir = await temporaryDirectory("mw-hf-slim-out-")

		// 1. Input ONNX model.
		const modelPath = inputDir.path("model.onnx")
		await writeLocalFile(new Uint8Array([1, 2, 3, 4]), modelPath)

		// 2. Input full FST gazetteer.
		const matcher = new FSTMatcher([
			{ edges: new Map([["new", 1]]), places: [] },
			{ edges: new Map([["york", 2]]), places: [] },
			{
				edges: new Map(),
				places: [
					{
						wofID: 85_977_539,
						placetype: "locality",
						name: "New York",
						referential: 0.99,
						encyclopedic: 0.95,
						lat: 40.7128,
						lon: -74.006,
						parentChain: [85_688_543],
						crossCountryBranches: 1,
					},
				],
			},
		])

		const fullFST = serializeFST(matcher)
		const fstPath = inputDir.path("fst-en-US.bin")
		await writeLocalFile(fullFST, fstPath)

		// 3. Input JSON locality-surface lexicon.
		const lexiconPath = inputDir.path("locality-surface-lexicon-v7.json")

		await writeLocalJSONFile(
			{
				feature_dim: 2,
				slots: ["locality", "locality_homograph"],
				bits: { locality: 1, locality_homograph: 2 },
				max_ngram: 2,
				rules: { digit_guard: true },
				entries: { "new york": 1, paris: 3 },
				code_entries: {},
			},
			lexiconPath
		)

		// 4. Input full GB unit postcode binary.
		const gbFull = serializePostcodeBinary([
			{ postcode: "SW1A1AA", country: "GB", lat: 51.501, lon: -0.141 },
			{ postcode: "SW1A1AB", country: "GB", lat: 51.503, lon: -0.143 },
		])

		const gbPath = inputDir.path("postcode-gb.bin")
		await writeLocalFile(gbFull, gbPath)

		const fakeMWN1 = new Uint8Array([0x4d, 0x57, 0x4e, 0x31, 0, 0, 0, 1])
		const packModel = vi.fn(() => fakeMWN1)

		const slimUploads = await stageSlimReleaseArtifacts(
			{
				encoderKind: "byte-stem",
				bcp47: "en-US",
				model: modelPath.toString(),
				fstPath: fstPath.toString(),
				localitySurfaceLexicon: lexiconPath.toString(),
				postcodeBins: [gbPath.toString()],
				packModel,
			},
			stageDir.path
		)

		expect(packModel).toHaveBeenCalledTimes(1)

		expect(slimUploads.map((u) => u.remoteName)).toEqual([
			"model.mwn1",
			"fst-en-US-slim.bin",
			"locality-surface-lexicon-v7.bin",
			"postcode-gb-sectors.bin",
		])

		// Verify each derived artifact decodes through its real runtime reader.
		const byName = new Map(slimUploads.map((u) => [u.remoteName, u.localPath]))

		const mwn1Bytes = new Uint8Array(await readLocalBuffer(byName.get("model.mwn1")!))
		expect(mwn1Bytes).toEqual(fakeMWN1)

		const slimFSTBuf = await readLocalBuffer(byName.get("fst-en-US-slim.bin")!)
		expect(slimFSTBuf.byteLength).toBeLessThan(fullFST.byteLength)
		const slimMatcher = deserializeFSTWeb(new Uint8Array(slimFSTBuf))
		const nyMatch = slimMatcher.walk(["new", "york"])
		expect(nyMatch).not.toBeNull()
		expect(slimMatcher.accepting(nyMatch!.stateID)[0]?.wofID).toBe(85_977_539)
		expect(slimMatcher.accepting(nyMatch!.stateID)[0]?.placetype).toBe("locality")

		const glxBytes = new Uint8Array(await readLocalBuffer(byName.get("locality-surface-lexicon-v7.bin")!))
		expect(isGazetteerLexiconBinary(glxBytes)).toBe(true)
		const parsedLexicon = parseGazetteerLexiconBinary(glxBytes)
		expect(parsedLexicon.entries.get("paris")).toBe(3)
		expect(parsedLexicon.entries.get("new york")).toBe(1)

		const sectorBytes = new Uint8Array(await readLocalBuffer(byName.get("postcode-gb-sectors.bin")!))
		const sectorLookup = new PostcodeBinaryLookup(sectorBytes)
		expect(sectorLookup.count).toBe(1)
		expect(sectorLookup.lookup("SW1A1")[0]?.country).toBe("GB")

		// Verify releases.json integrity table records exact lengths and SHA-256 digests for all 4 slim files.
		const table = await releaseArtifactIntegrity(slimUploads)
		const read = readArtifactIntegrityTable(parseJSONStrict(stringifyJSON(table)), "v12.3.0")!

		expect(Object.keys(read).toSorted()).toEqual([
			"fst-en-US-slim.bin",
			"locality-surface-lexicon-v7.bin",
			"model.mwn1",
			"postcode-gb-sectors.bin",
		])

		await expect(artifactMismatch(mwn1Bytes, read["model.mwn1"]!)).resolves.toBeNull()
		await expect(artifactMismatch(glxBytes, read["locality-surface-lexicon-v7.bin"]!)).resolves.toBeNull()
		await expect(artifactMismatch(sectorBytes, read["postcode-gb-sectors.bin"]!)).resolves.toBeNull()
	})

	it("uses explicit override paths instead of deriving and skips model.mwn1 on non-byte-stem releases", async () => {
		await using dir = await temporaryDirectory("mw-hf-slim-override-")
		await using stageDir = await temporaryDirectory("mw-hf-slim-override-out-")

		const modelPath = dir.path("model.onnx")
		const overridePacked = dir.path("prebuilt.mwn1")
		const overrideSlimFST = dir.path("prebuilt-slim.bin")
		const overrideLexiconBin = dir.path("locality-surface-lexicon-v7.bin")
		const overrideGBSectors = dir.path("prebuilt-gb-sectors.bin")

		await writeLocalTextFile("onnx", modelPath)
		await writeLocalTextFile("MWN1-override", overridePacked)
		await writeLocalTextFile("FST-override", overrideSlimFST)
		await writeLocalTextFile("GLX1-override", overrideLexiconBin)
		await writeLocalTextFile("PCB1-override", overrideGBSectors)

		const packModel = vi.fn()

		const overridden = await stageSlimReleaseArtifacts(
			{
				encoderKind: "byte-stem",
				bcp47: "en-US",
				model: modelPath.toString(),
				packedModel: overridePacked.toString(),
				slimFST: overrideSlimFST.toString(),
				localitySurfaceLexiconBin: overrideLexiconBin.toString(),
				postcodeBins: [],
				postcodeGBSectors: overrideGBSectors.toString(),
				packModel,
			},
			stageDir.path
		)

		expect(packModel).not.toHaveBeenCalled()

		expect(overridden).toEqual([
			{ remoteName: "model.mwn1", localPath: overridePacked.toString() },
			{ remoteName: "fst-en-US-slim.bin", localPath: overrideSlimFST.toString() },
			{ remoteName: "locality-surface-lexicon-v7.bin", localPath: overrideLexiconBin.toString() },
			{ remoteName: "postcode-gb-sectors.bin", localPath: overrideGBSectors.toString() },
		])

		// Non-byte-stem release skips automatic model.mwn1 packing.
		const nonByteStem = await stageSlimReleaseArtifacts(
			{
				encoderKind: "sentencepiece",
				bcp47: "en-US",
				model: modelPath.toString(),
				postcodeBins: [],
				packModel,
			},
			stageDir.path
		)

		expect(packModel).not.toHaveBeenCalled()
		expect(nonByteStem).toEqual([])
	})
})
