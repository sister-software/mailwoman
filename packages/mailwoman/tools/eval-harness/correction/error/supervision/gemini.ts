// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Optional Gemini Flash batch surface-corruption client scoped strictly to `train.jsonl`.
 */

import { APIClient } from "@mailwoman/core/api"
import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { liveEnv } from "@mailwoman/core/env"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { z } from "zod"

import { alignCorruptionTokenLabels } from "#tools/eval-harness/correction/error/supervision/align"
import {
	type CorruptionSupervisionRecord,
	type ErrorSupervisionExclusionFilter,
	isExcludedFromSupervision,
} from "#tools/eval-harness/correction/error/supervision/generators"
import { CorrectionCategory, type CorrectionEvalCase } from "#tools/eval-harness/correction/schema"

/**
 * Default Gemini Flash model used when `--gemini` batch corruption is enabled.
 */
export const DEFAULT_GEMINI_CORRUPTION_MODEL = "gemini-2.5-flash-lite"

const GeminiEnvSchema = z.object({
	GEMINI_API_KEY: z.string().min(1).optional(),
})

const $geminiEnv = liveEnv(GeminiEnvSchema)

interface GeminiGenerateContentResponse {
	candidates?: Array<{
		content?: {
			parts?: Array<{
				text?: string
			}>
		}
	}>
}

interface GeminiBatchItemResponse {
	index?: number
	corrupted?: string
}

/**
 * Minimal structural subset of {@linkcode APIClient} used by {@linkcode generateGeminiCorruptions}.
 */
export interface GeminiHTTPClient {
	fetch: <T>(options: {
		method: string
		url: string
		headers: Record<string, string>
		data: unknown
		cache: boolean
	}) => Promise<{ data: T }>
}

/**
 * Generates corrupted surface strings from `trainCases` via a Gemini Flash model.
 *
 * Labels each string with {@linkcode alignCorruptionTokenLabels} and checks `exclusionFilter`.
 */
export async function generateGeminiCorruptions(
	trainCases: readonly CorrectionEvalCase[],
	options: {
		apiKey?: string
		model?: string
		maxExamples?: number
		batchSize?: number
		exclusionFilter?: ErrorSupervisionExclusionFilter | null
		client?: GeminiHTTPClient
	} = {}
): Promise<{
	records: CorruptionSupervisionRecord[]
	droppedByExclusionCount: number
	requestsMade: number
}> {
	const apiKey = options.apiKey ?? $geminiEnv.GEMINI_API_KEY

	if (!apiKey) {
		throw new Error("GEMINI_API_KEY is required when --gemini is enabled")
	}

	const model = options.model ?? DEFAULT_GEMINI_CORRUPTION_MODEL
	const maxExamples = options.maxExamples ?? 200
	const batchSize = Math.max(1, Math.min(25, options.batchSize ?? 10))
	const filter = options.exclusionFilter ?? null

	const eligible = trainCases.filter((item) => item.category === CorrectionCategory.Clean).slice(0, maxExamples)

	if (!eligible.length) {
		return { records: [], droppedByExclusionCount: 0, requestsMade: 0 }
	}

	const ownedClient =
		options.client == null
			? new APIClient({
					displayName: "gemini-corruption-supervision",
					minRequestIntervalMs: 250,
					retry: true,
					axios: {
						baseURL: "https://generativelanguage.googleapis.com",
						timeout: 30_000,
					},
				})
			: null

	const client = options.client ?? ownedClient!
	const records: CorruptionSupervisionRecord[] = []
	let droppedByExclusionCount = 0
	let requestsMade = 0

	try {
		for (let offset = 0; offset < eligible.length; offset += batchSize) {
			const batch = eligible.slice(offset, offset + batchSize)
			const promptLines = batch.map((item, idx) => `${idx}: [${item.country}/${item.script}] ${item.input}`)

			const prompt =
				"Return ONLY a JSON array of objects with keys `index` (integer) and `corrupted` (string). " +
				"For each postal address below, produce ONE realistic human data-entry corruption " +
				"(keyboard typo, letter swap, omitted street suffix/directional, OCR postcode digit swap, " +
				"phonetic spelling, or Japanese kana/chome slip) in the SAME language and script. " +
				"Do NOT include explanations, markdown fences, or token tags.\n\n" +
				promptLines.join("\n")

			const response = await client.fetch<GeminiGenerateContentResponse>({
				method: "POST",
				url: `/v1beta/models/${encodeURIComponent(model)}:generateContent`,
				headers: {
					"x-goog-api-key": apiKey,
					"Content-Type": "application/json",
				},
				data: {
					contents: [{ role: "user", parts: [{ text: prompt }] }],
					generationConfig: {
						temperature: 0.4,
						responseMimeType: "application/json",
					},
				},
				cache: false,
			})

			requestsMade += 1

			const rawText = response.data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? ""
			const cleanedJSON = rawText.replace(/^```(?:json)?\s*/u, "").replace(/\s*```$/u, "")
			const parsed = tryParsingJSON<GeminiBatchItemResponse[]>(cleanedJSON)

			if (!Array.isArray(parsed)) continue

			for (const entry of parsed) {
				if (typeof entry?.index !== "number" || typeof entry.corrupted !== "string") continue

				const sourceCase = batch[entry.index]
				const corrupted = entry.corrupted.trim()

				if (sourceCase == null || !corrupted.length || corrupted === sourceCase.input) continue

				if (
					filter != null &&
					isExcludedFromSupervision(filter, {
						entityGroupID: sourceCase.entityGroupID,
						linkedAliasGroupIDs: sourceCase.linkedAliasGroupIDs,
						addressKey: sourceCase.addressKey,
						texts: [sourceCase.input, corrupted],
					})
				) {
					droppedByExclusionCount += 1

					continue
				}

				const aligned = alignCorruptionTokenLabels({
					cleanAddress: sourceCase.input,
					corruptedAddress: corrupted,
					country: sourceCase.country,
					script: sourceCase.script,
					expectedComponents: sourceCase.expectedComponents,
				})

				if (!aligned.hasError) continue

				const digest = sha256Hex(`gemini|${sourceCase.caseID}|${corrupted}`).slice(0, 12)

				records.push({
					recordID: `corr-sup:gemini:${digest}`,
					sourceCaseID: sourceCase.caseID,
					entityGroupID: sourceCase.entityGroupID,
					linkedAliasGroupIDs: [...sourceCase.linkedAliasGroupIDs],
					addressKey: sourceCase.addressKey,
					country: sourceCase.country,
					script: aligned.script,
					generator: "gemini",
					perturbationKind: `gemini_${model}`,
					cleanAddress: aligned.cleanAddress,
					corruptedAddress: aligned.corruptedAddress,
					tokens: aligned.tokens.map((t) => t.text),
					labels: aligned.labels,
					errorClassesPresent: aligned.errorClassesPresent,
					hasError: aligned.hasError,
				})
			}
		}
	} finally {
		if (ownedClient != null) {
			await ownedClient[Symbol.asyncDispose]()
		}
	}

	return { records, droppedByExclusionCount, requestsMade }
}
