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
import { PathBuilder } from "path-ts"

import type { LearnedSpanRetriever } from "#geocode/correction/learned-routing"
import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import { extractRankerWorkItem, type RankerExtractWorkItem } from "#tools/eval-harness/correction/ranker/extract"
import type { CandidateListExample } from "#tools/eval-harness/correction/ranker/features"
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

const workerData = workerUserData<RankerExtractWorkerData>()
const { dataRoot, useNeuralSpanRetrieval } = workerData

const session = await createGeocodeSession(
	createGeocodeSessionOptions({
		dataRoot,
		includeStandardized: false,
		resolverCache: true,
		autoDiscoverCorrectionArtifacts: false,
		learnedRanker: false,
		neuralSpanRetrieval: false,
		corruptionHeadRouting: false,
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
 * Extracts one zero-ODbL production candidate list for `work.evalCase` from `run.resolvedTree`.
 */
export async function handleItem(work: RankerExtractWorkItem): Promise<CandidateListExample> {
	return extractRankerWorkItem(session, work, {
		useNeuralSpanRetrieval,
		spanEmbedRetriever,
		...(workerData.retrievalTopK != null ? { retrievalTopK: workerData.retrievalTopK } : {}),
	})
}
