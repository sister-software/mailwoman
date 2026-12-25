// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Worker-thread evaluator for Checkpoint 3 baseline vs. learned confirmation grading.
 *
 * Each worker holds one warm {@linkcode GeocodeSession} and one address-layer reachability prober.
 * When RBQ1 retrieval is enabled, each worker also opens a country-bounded span retriever.
 */

import { workerUserData } from "@mailwoman/core/scripting/workers"
import type { LearnedCandidateRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"

import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import {
	DEFAULT_CHECKPOINT3_WORKER_MAX_LOADED_COUNTRIES,
	evaluateCheckpoint3Row,
	openCheckpoint3SpanRetriever,
	type Checkpoint3RowEvalOptions,
	type Checkpoint3RowOutput,
	type Checkpoint3WorkItem,
} from "#tools/eval-harness/correction/checkpoint3/row"
import { createAddressLayerReachabilityProber } from "#tools/eval-harness/correction/headroom/sidecars"

/**
 * Static initialization parameters broadcast to each Checkpoint 3 worker thread.
 */
export interface Checkpoint3WorkerData {
	readonly dataRoot: string
	readonly rankerArtifact: LearnedCandidateRankerArtifact
	readonly lookupDBPathBySubdivision: Record<string, string>
	readonly neuralSpanRetrieval: boolean
	readonly spanEmbedModelPath: string | null
	readonly rbq1Dir: string | null
	readonly rbq1File: string | null
	readonly retrievalTopK: number
	readonly maxLoadedCountries: number
	readonly corruptionHeadRouting: boolean
}

const config = workerUserData<Checkpoint3WorkerData>()

const openedRetriever = config.neuralSpanRetrieval
	? await openCheckpoint3SpanRetriever({
			spanEmbedModelPath: config.spanEmbedModelPath!,
			rbq1Dir: config.rbq1Dir,
			rbq1File: config.rbq1File,
			maxLoadedCountries: config.maxLoadedCountries ?? DEFAULT_CHECKPOINT3_WORKER_MAX_LOADED_COUNTRIES,
		})
	: null

const session = await createGeocodeSession(
	createGeocodeSessionOptions({
		dataRoot: config.dataRoot,
		includeStandardized: true,
		resolverCache: true,
		autoDiscoverCorrectionArtifacts: false,
		learnedRanker: false,
		neuralSpanRetrieval: false,
		corruptionHeadRouting: false,
		learnedRankerArtifact: config.rankerArtifact,
		...(openedRetriever != null
			? { spanEmbedRetriever: openedRetriever.retriever, retrievalTopK: config.retrievalTopK }
			: {}),
		onProgress: () => {},
	})
)

const reachabilityProber = createAddressLayerReachabilityProber(config.lookupDBPathBySubdivision)

const rowEvalOptions: Checkpoint3RowEvalOptions = {
	neuralSpanRetrieval: config.neuralSpanRetrieval,
	retrievalTopK: config.retrievalTopK,
	corruptionHeadRouting: config.corruptionHeadRouting,
}

let disposed = false

async function disposeWorkerResources(): Promise<void> {
	if (disposed) return

	disposed = true
	reachabilityProber[Symbol.dispose]()

	try {
		await session[Symbol.asyncDispose]()
	} finally {
		if (openedRetriever != null) {
			await openedRetriever.release()
		}
	}
}

process.once("beforeExit", () => {
	void disposeWorkerResources()
})

process.once("exit", () => {
	if (!disposed) {
		disposed = true
		reachabilityProber[Symbol.dispose]()
	}
})

/**
 * Evaluates one Checkpoint 3 row on this worker's warm session and returns serializable results.
 */
export async function handleItem(work: Checkpoint3WorkItem): Promise<Checkpoint3RowOutput> {
	return evaluateCheckpoint3Row(session, reachabilityProber, work, rowEvalOptions)
}
