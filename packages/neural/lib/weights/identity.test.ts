// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { toBase64URL, utf8Bytes } from "@mailwoman/license/crypto/base64url"
import { md5Hex, sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, test } from "vitest"

import { readModelArtifactIdentity } from "#weights/identity"

describe("readModelArtifactIdentity", () => {
	test("computes file digests directly and reads version and current run_id from model-card.json", async () => {
		await using dir = await temporaryDirectory("mw-model-identity-")
		const modelPath = dir.path("model.onnx")
		const cardPath = dir.path("model-card.json")
		const bytes = "synthetic-onnx-payload-v12-2-0"

		await writeLocalTextFile(bytes, modelPath)

		await writeLocalJSONFile(
			{
				version: "12.2.0",
				model_lineage:
					"12.2.0: v9.3.0 (run mwrun_466cd8b5b531916388c4d76b) || 12.1.0: v9.2.0 (run mwrun_9b35c62400d805c9e7a47c9f)",
				training: {
					recipe: "v9.3.0.yaml (training record mwrun_466cd8b5b531916388c4d76b)",
				},
			},
			cardPath
		)

		const identity = await readModelArtifactIdentity(modelPath, cardPath)

		expect(identity).toEqual({
			model_version: "12.2.0",
			run_id: "mwrun_466cd8b5b531916388c4d76b",
			model_sha256: sha256Hex(bytes),
			model_md5: md5Hex(bytes),
		})
	})

	test("prefers co-located provenance manifest run_id and ignores prior lineage segments", async () => {
		await using dir = await temporaryDirectory("mw-model-identity-prov-")
		const modelPath = dir.path("model-int8.onnx")
		const provenancePath = dir.path("model-int8.provenance.json")
		const cardPath = dir.path("model-card.json")

		await writeLocalTextFile("quantized-bytes", modelPath)

		const payload = toBase64URL(
			utf8Bytes(stringifyJSON({ v: 1, training: { run_id: "mwrun_aaaaaaaaaaaaaaaaaaaaaaaa" } }))
		)

		await writeLocalJSONFile(
			{ format: "mailwoman-model-provenance/1", payload, kid: null, signature: null },
			provenancePath
		)

		await writeLocalJSONFile(
			{
				version: "12.3.0",
				model_lineage: "12.3.0: current without run id || 12.2.0: prior run mwrun_466cd8b5b531916388c4d76b",
			},
			cardPath
		)

		const identity = await readModelArtifactIdentity(modelPath, cardPath)

		expect(identity.run_id).toBe("mwrun_aaaaaaaaaaaaaaaaaaaaaaaa")
		expect(identity.model_version).toBe("12.3.0")
	})

	test("does not inherit prior release run_id after || in model_lineage when current segment has none", async () => {
		await using dir = await temporaryDirectory("mw-model-identity-lineage-")
		const modelPath = dir.path("model.onnx")
		const cardPath = dir.path("model-card.json")

		await writeLocalTextFile("onnx-bytes", modelPath)

		await writeLocalJSONFile(
			{
				version: "12.3.0",
				model_lineage: "12.3.0: unrecorded run || 12.2.0: run mwrun_466cd8b5b531916388c4d76b",
			},
			cardPath
		)

		const identity = await readModelArtifactIdentity(modelPath, cardPath)

		expect(identity.model_version).toBe("12.3.0")
		expect(identity.run_id).toBeNull()
	})
})
