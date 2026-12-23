// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Worker-thread candidate-list extractor for ranker training, calibration, and dev evaluation.
 *
 * Runs one warm {@link GeocodeSession} with `excludeOSMSources: true` and an identical
 * `useNeuralSpanRetrieval` configuration across train, calibration, and dev splits.
 * Resolves `RBQ1` hits directly through the verified dense-ordinal `RBM1` metadata sidecar
 * without scanning `candidate.db`, and uses the same tree-only population policy as serving.
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { workerUserData } from "@mailwoman/core/scripting/workers"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import { PathBuilder } from "path-ts"

import {
	runLearnedCorrectionRouting,
	type LearnedSpanRetrievalCandidate,
	type LearnedSpanRetriever,
} from "#geocode/correction/learned-routing"
import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import type { HeadroomCaseTruth } from "#tools/eval-harness/correction/headroom/types"
import type { WOFAliasVerificationIndex } from "#tools/eval-harness/correction/ranker/alias-index"
import { type CandidateListExample, extractCandidateListExample } from "#tools/eval-harness/correction/ranker/features"
import type { CorrectionEvalCase } from "#tools/eval-harness/correction/schema"
import { openCountryRBQ1Directory, openSingleFileRBQ1Index } from "#tools/training/span-embed/rabitq-index/readers"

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
	maxLoadedCountries?: number
}

/**
 * One case dispatched to a ranker extraction worker.
 */
export interface RankerExtractWorkItem {
	evalCase: CorrectionEvalCase
	truth: HeadroomCaseTruth
	aliasVerificationIndex?: WOFAliasVerificationIndex | null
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

let spanEmbedRetriever: LearnedSpanRetriever | null = null

if (useNeuralSpanRetrieval) {
	if (!workerData.spanEmbedModelPath || (!workerData.rabitqDir && !workerData.rabitqFile)) {
		throw new Error("useNeuralSpanRetrieval requires spanEmbedModelPath and either rabitqDir or rabitqFile")
	}

	const mwn1Bytes = new Uint8Array(await readLocalBuffer(PathBuilder.from(workerData.spanEmbedModelPath)))

	if (workerData.rabitqDir) {
		const opened = await openCountryRBQ1Directory({
			dirPath: PathBuilder.from(workerData.rabitqDir),
			mwn1Bytes,
			...(workerData.maxLoadedCountries != null ? { maxLoadedCountries: workerData.maxLoadedCountries } : {}),
		})

		spanEmbedRetriever = opened.retriever
	} else if (workerData.rabitqFile) {
		const opened = await openSingleFileRBQ1Index({
			filePath: PathBuilder.from(workerData.rabitqFile),
			mwn1Bytes,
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
			excludeOSMSources: true,
			spanEmbedRetriever,
			...(workerData.retrievalTopK != null ? { topK: workerData.retrievalTopK } : {}),
		})

		retrievedCandidates = routed.retrievedCandidates
	}

	// Share the exact tree-derived population, match-flag, and disputed-coordinate signals with live serving.
	return extractCandidateListExample(work.evalCase, run.result, work.truth, retrievedCandidates, {
		tree: run.tree,
		cachedViterbiDecodeState,
		aliasVerificationIndex: work.aliasVerificationIndex ?? null,
		excludeOSMSources: true,
	})
}
