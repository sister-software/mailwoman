// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reads the runtime {@link ModelArtifactIdentity} of a loaded neural model artifact.
 *
 * The SHA-256 and MD5 digests are computed directly from the loaded ONNX file bytes
 * so a replaced binary can't inherit a stale model card's identity.
 */

import type { ModelArtifactIdentity } from "@mailwoman/core/geocode/shape-exposure"
import { fromBase64URL } from "@mailwoman/license/crypto/base64url"
import { createHash } from "@mailwoman/platform-node/crypto/hash"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { openReadStream } from "@mailwoman/platform-node/fs/streams"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import { basename, dirname, type PathBuilderLike, resolvePath } from "path-ts"

const RUN_ID_PATTERN = /\bmwrun_[0-9a-f]+\b/u
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true })

async function digestModelFile(modelPath: PathBuilderLike): Promise<{ sha256: string; md5: string } | null> {
	if (!(await pathExists(modelPath))) return null

	const sha256 = createHash("sha256")
	const md5 = createHash("md5")

	for await (const chunk of openReadStream(modelPath)) {
		const buffer = chunk as Buffer

		sha256.update(buffer)
		md5.update(buffer)
	}

	return { sha256: sha256.digest("hex"), md5: md5.digest("hex") }
}

async function readRunIDFromProvenance(modelPath: PathBuilderLike): Promise<string | null> {
	const name = basename(modelPath)
	const stem = name.endsWith(".onnx") ? name.slice(0, -".onnx".length) : name
	const dir = dirname(modelPath)

	const candidates = [
		resolvePath(dir, `${stem}.provenance.json`),
		...(stem !== "model-int8" ? [resolvePath(dir, "model-int8.provenance.json")] : []),
		...(stem !== "model" ? [resolvePath(dir, "model.provenance.json")] : []),
	]

	for (const candidate of candidates) {
		if (!(await pathExists(candidate))) continue

		try {
			const manifest = tryParsingJSON(await readLocalTextFile(candidate)) as { payload?: unknown } | null

			if (typeof manifest?.payload !== "string") continue

			const decoded = UTF8_DECODER.decode(fromBase64URL(manifest.payload))
			const payload = tryParsingJSON(decoded) as { training?: { run_id?: unknown } } | null
			const runID = payload?.training?.run_id

			if (typeof runID === "string" && runID.trim()) return runID.trim()
		} catch {
			// Skip unreadable sidecars and fall back to the model card.
		}
	}

	return null
}

function extractRunIDFromCard(card: Record<string, unknown>): string | null {
	const training = card["training"]

	if (training && typeof training === "object" && !Array.isArray(training)) {
		const record = training as Record<string, unknown>

		if (typeof record["run_id"] === "string" && record["run_id"].trim()) {
			return record["run_id"].trim()
		}

		if (typeof record["recipe"] === "string") {
			const match = RUN_ID_PATTERN.exec(record["recipe"])

			if (match) return match[0]
		}
	}

	// Read only the leading segment before `||` so prior releases' run IDs are never matched.
	if (typeof card["model_lineage"] === "string") {
		const currentSegment = card["model_lineage"].split("||")[0] ?? ""
		const match = RUN_ID_PATTERN.exec(currentSegment)

		if (match) return match[0]
	}

	return null
}

/**
 * Computes the {@link ModelArtifactIdentity} for a loaded ONNX model and its optional model card.
 */
export async function readModelArtifactIdentity(
	modelPath: PathBuilderLike,
	modelCardPath?: PathBuilderLike | null
): Promise<ModelArtifactIdentity> {
	const [digests, provenanceRunID, cardText] = await Promise.all([
		digestModelFile(modelPath),
		readRunIDFromProvenance(modelPath),
		modelCardPath
			? pathExists(modelCardPath).then((exists) => (exists ? readLocalTextFile(modelCardPath).catch(() => null) : null))
			: null,
	])

	const parsedCard = cardText ? tryParsingJSON(cardText) : null

	const card =
		parsedCard && typeof parsedCard === "object" && !Array.isArray(parsedCard)
			? (parsedCard as Record<string, unknown>)
			: null

	const rawVersion = card?.["version"]
	const modelVersion = typeof rawVersion === "string" && rawVersion.trim() ? rawVersion.trim() : null
	const runID = provenanceRunID ?? (card ? extractRunIDFromCard(card) : null)

	return {
		model_version: modelVersion,
		run_id: runID,
		model_sha256: digests?.sha256 ?? null,
		model_md5: digests?.md5 ?? null,
	}
}
