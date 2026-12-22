// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Worker-thread candidate-list extractor for ranker training, calibration, and dev evaluation.
 *
 * Runs one warm {@link GeocodeSession} with `excludeOSMSources: true` and an identical
 * `useNeuralSpanRetrieval` configuration across train, calibration, and dev splits.
 * Zero ODbL candidates enter the ranker training or calibration splits.
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { workerUserData } from "@mailwoman/core/scripting/workers"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { PathBuilder } from "path-ts"

import {
	runLearnedCorrectionRouting,
	type LearnedSpanRetrievalCandidate,
	type LearnedSpanRetriever,
} from "#geocode/correction/learned-routing"
import { collectCandidatePopulationsFromTree } from "#geocode/correction/learned-routing/helpers"
import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import type { HeadroomCaseTruth } from "#tools/eval-harness/correction/headroom/types"
import { type CandidateListExample, extractCandidateListExample } from "#tools/eval-harness/correction/ranker/features"
import type { CorrectionEvalCase } from "#tools/eval-harness/correction/schema"
import type { CandidateDBSchema } from "#tools/training/span-embed/pairs/extract"
import { openCountryRBQ1Directory, openSingleFileRBQ1Index } from "#tools/training/span-embed/rabitq-index"

/**
 * Static initialization parameters broadcast to each ranker extraction worker.
 */
export interface RankerExtractWorkerData {
	dataRoot: string
	useNeuralSpanRetrieval: boolean
	spanEmbedModelPath?: string | null
	rabitqDir?: string | null
	rabitqFile?: string | null
	retrievalTopK?: number
}

/**
 * One case dispatched to a ranker extraction worker.
 */
export interface RankerExtractWorkItem {
	evalCase: CorrectionEvalCase
	truth: HeadroomCaseTruth
}

const workerData = workerUserData<RankerExtractWorkerData>()
const { dataRoot, useNeuralSpanRetrieval } = workerData

const session = await createGeocodeSession(
	createGeocodeSessionOptions({
		dataRoot,
		includeStandardized: false,
		resolverCache: true,
		onProgress: () => {},
	})
)

interface WOFRecordSummary {
	readonly name: string
	readonly countryCode: string | null
	readonly placetype: string | null
	readonly population: number | null
}

let spanEmbedRetriever: LearnedSpanRetriever | null = null
const wofByRecordID = new Map<number, WOFRecordSummary>()

if (useNeuralSpanRetrieval) {
	if (!workerData.spanEmbedModelPath || (!workerData.rabitqDir && !workerData.rabitqFile)) {
		throw new Error("useNeuralSpanRetrieval requires spanEmbedModelPath and either rabitqDir or rabitqFile")
	}

	const root = PathBuilder.from(dataRoot)
	const candidateDBPath = root("db", "wof", "candidate.db")

	using db = await openBuiltClient<CandidateDBSchema>(candidateDBPath)

	const [countries, placetypes, rows] = await Promise.all([
		db.selectFrom("country_codes").select(["id", "code"]).execute(),
		db.selectFrom("placetype_codes").select(["id", "placetype"]).execute(),
		db
			.selectFrom("candidate")
			.select(["spr_id", "name", "country_id", "placetype_id", "population"])
			.where("is_primary", "=", 1)
			.where("name", "is not", null)
			.execute(),
	])

	const countryByID = new Map(countries.map((c) => [c.id, c.code.toUpperCase()]))
	const placetypeByID = new Map(placetypes.map((p) => [p.id, p.placetype]))

	for (const row of rows) {
		const name = row.name?.trim()

		if (!name || wofByRecordID.has(row.spr_id)) continue

		wofByRecordID.set(row.spr_id >>> 0, {
			name,
			countryCode: countryByID.get(row.country_id) ?? null,
			placetype: placetypeByID.get(row.placetype_id) ?? null,
			population: row.population ?? null,
		})
	}

	const mwn1Bytes = new Uint8Array(await readLocalBuffer(PathBuilder.from(workerData.spanEmbedModelPath)))

	if (workerData.rabitqDir) {
		const opened = await openCountryRBQ1Directory({
			dirPath: PathBuilder.from(workerData.rabitqDir),
			mwn1Bytes,
			resolveHit: (country, hit): LearnedSpanRetrievalCandidate | null => {
				const record = wofByRecordID.get(hit.recordID >>> 0)

				if (!record) return null

				return {
					recordID: hit.recordID,
					id: `wof:${hit.recordID}`,
					name: record.name,
					countryCode: record.countryCode ?? country,
					placetype: record.placetype,
					population: record.population,
					embedCosine: hit.score,
				}
			},
		})

		spanEmbedRetriever = opened.retriever
	} else if (workerData.rabitqFile) {
		const opened = await openSingleFileRBQ1Index({
			filePath: PathBuilder.from(workerData.rabitqFile),
			mwn1Bytes,
			resolveHit: (hit): LearnedSpanRetrievalCandidate | null => {
				const record = wofByRecordID.get(hit.recordID >>> 0)

				if (!record) return null

				return {
					recordID: hit.recordID,
					id: `wof:${hit.recordID}`,
					name: record.name,
					countryCode: record.countryCode,
					placetype: record.placetype,
					population: record.population,
					embedCosine: hit.score,
				}
			},
		})

		spanEmbedRetriever = opened.retriever
	}
}

/**
 * Extracts one zero-ODbL production candidate list for `work.evalCase`.
 */
export async function handleItem(work: RankerExtractWorkItem): Promise<CandidateListExample> {
	let cachedViterbiDecodeState: CachedViterbiDecodeState | null = null

	const run = await session.geocode(work.evalCase.input, {
		includeStandardized: false,
		excludeOSMSources: true,
		allowOSMStandardization: false,
		onViterbiDecodeState: (state) => {
			cachedViterbiDecodeState = state
		},
		...(work.truth.defaultCountry ? { defaultCountry: work.truth.defaultCountry } : {}),
	})

	let retrievedCandidates: readonly LearnedSpanRetrievalCandidate[] = []

	if (useNeuralSpanRetrieval && spanEmbedRetriever != null) {
		const routed = await runLearnedCorrectionRouting(run.result, run.tree, {
			learnedRanker: false,
			neuralSpanRetrieval: true,
			corruptionHeadRouting: false,
			spanEmbedRetriever,
			...(workerData.retrievalTopK != null ? { topK: workerData.retrievalTopK } : {}),
		})

		retrievedCandidates = routed.retrievedCandidates
	}

	const populationByPlaceID = collectCandidatePopulationsFromTree(run.tree)

	if (wofByRecordID.size) {
		for (const cand of run.result.candidates) {
			if (!cand.placeID || populationByPlaceID.has(cand.placeID)) continue

			const match = /^wof:(\d+)$/u.exec(cand.placeID)

			if (!match) continue

			const pop = wofByRecordID.get(Number(match[1]) >>> 0)?.population

			if (typeof pop === "number" && Number.isFinite(pop) && pop > 0) {
				populationByPlaceID.set(cand.placeID, pop)
			}
		}
	}

	return extractCandidateListExample(work.evalCase, run.result, work.truth, retrievedCandidates, {
		populationByPlaceID,
		cachedViterbiDecodeState,
	})
}
