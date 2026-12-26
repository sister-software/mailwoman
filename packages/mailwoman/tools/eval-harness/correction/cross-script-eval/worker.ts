// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Worker-thread paired `v6` vs. `v7` cross-script `CONFIRM` evaluator.
 *
 * Runs one warm {@link GeocodeSession} and bounded {@link ScopedRBQ1IndexMap} per worker.
 * Grades exact-path overhead and paired `v6` vs. `v7` arms with `allowConfirmSuggestions: true`.
 */

import { workerUserData } from "@mailwoman/core/scripting/workers"
import type { LearnedCandidateRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"

import {
	createLearnedRoutingTelemetry,
	DEFAULT_PROMOTED_CORRECTION_SCRIPTS,
	isExactDeterministicMatch,
} from "#geocode/correction/learned-routing"
import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import { openCheckpoint3SpanRetriever } from "#tools/eval-harness/correction/checkpoint3/row"
import {
	type CrossScriptPairedRowOutput,
	extractScenarioFromNotes,
	observeCrossScriptArmRow,
} from "#tools/eval-harness/correction/cross-script-eval"
import type { CorrectionEvalCase } from "#tools/eval-harness/correction/schema"

/**
 * Static initialization data broadcast to each paired cross-script evaluation worker.
 */
export interface CrossScriptEvalWorkerData {
	readonly dataRoot: string
	readonly rankerV6: LearnedCandidateRankerArtifact
	readonly rankerV7: LearnedCandidateRankerArtifact
	readonly spanEmbedModelPath: string
	readonly rbq1Dir: string
	readonly retrievalTopK: number
	readonly maxLoadedCountries: number
}

/**
 * One work item dispatched to a paired cross-script evaluation worker.
 */
export interface CrossScriptEvalWorkItem {
	readonly rowIndex: number
	readonly evalCase: CorrectionEvalCase
}

const workerData = workerUserData<CrossScriptEvalWorkerData>()

const openedRetriever = await openCheckpoint3SpanRetriever({
	spanEmbedModelPath: workerData.spanEmbedModelPath,
	rbq1Dir: workerData.rbq1Dir,
	rbq1File: null,
	maxLoadedCountries: workerData.maxLoadedCountries,
})

const session = await createGeocodeSession(
	createGeocodeSessionOptions({
		dataRoot: workerData.dataRoot,
		includeStandardized: true,
		resolverCache: true,
		autoDiscoverCorrectionArtifacts: false,
		learnedRanker: false,
		neuralSpanRetrieval: false,
		corruptionHeadRouting: false,
		spanEmbedRetriever: openedRetriever.retriever,
		retrievalTopK: workerData.retrievalTopK,
		onProgress: () => {},
	})
)

/**
 * Evaluates one `v4-cross-script/dev.jsonl` row under both `v6` and `v7` artifacts.
 */
export async function handleItem(work: CrossScriptEvalWorkItem): Promise<CrossScriptPairedRowOutput> {
	const item = work.evalCase
	const defaultCountry = item.country !== "ZZ" ? item.country : undefined

	const detRun = await session.geocode(item.input, {
		includeStandardized: true,
		excludeOSMSources: true,
		allowOSMStandardization: false,
		learnedRanker: false,
		neuralSpanRetrieval: false,
		corruptionHeadRouting: false,
		...(defaultCountry ? { defaultCountry } : {}),
	})

	const isDeterministicExact = isExactDeterministicMatch(detRun.result, detRun.resolvedTree)

	const runArm = async (artifact: LearnedCandidateRankerArtifact) => {
		const telemetry = createLearnedRoutingTelemetry()

		const run = await session.geocode(item.input, {
			includeStandardized: true,
			excludeOSMSources: true,
			allowOSMStandardization: false,
			learnedRanker: true,
			neuralSpanRetrieval: true,
			corruptionHeadRouting: false,
			learnedRankerArtifact: artifact,
			allowedScripts: DEFAULT_PROMOTED_CORRECTION_SCRIPTS,
			allowConfirmSuggestions: true,
			retrievalTopK: workerData.retrievalTopK,
			learnedRoutingTelemetry: telemetry,
			...(defaultCountry ? { defaultCountry } : {}),
		})

		return observeCrossScriptArmRow({
			item,
			result: run.result,
			confirmThreshold: artifact.confirmThreshold,
			isDeterministicExact,
			telemetry,
		})
	}

	const [v6, v7] = [await runArm(workerData.rankerV6), await runArm(workerData.rankerV7)]

	return {
		rowIndex: work.rowIndex,
		caseID: item.caseID,
		input: item.input,
		country: item.country,
		script: item.script,
		category: item.category,
		scenario: extractScenarioFromNotes(item.notes),
		expectAbstain: item.expectAbstain,
		isDeterministicExact,
		v6,
		v7,
	}
}
