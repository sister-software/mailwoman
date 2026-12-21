// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Worker-thread candidate-list extractor for ranker training, calibration, and dev evaluation.
 *
 * Runs one warm {@link GeocodeSession} with `excludeOSMSources: true`.
 * Zero ODbL candidates enter the ranker training or calibration splits.
 */

import { workerUserData } from "@mailwoman/core/scripting/workers"

import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import type { HeadroomCaseTruth } from "#tools/eval-harness/correction/headroom/types"
import { type CandidateListExample, extractCandidateListExample } from "#tools/eval-harness/correction/ranker/features"
import type { CorrectionEvalCase } from "#tools/eval-harness/correction/schema"

/**
 * Static initialization parameters broadcast to each ranker extraction worker.
 */
export interface RankerExtractWorkerData {
	dataRoot: string
}

/**
 * One case dispatched to a ranker extraction worker.
 */
export interface RankerExtractWorkItem {
	evalCase: CorrectionEvalCase
	truth: HeadroomCaseTruth
}

const { dataRoot } = workerUserData<RankerExtractWorkerData>()

const session = await createGeocodeSession(
	createGeocodeSessionOptions({
		dataRoot,
		includeStandardized: false,
		resolverCache: true,
		onProgress: () => {},
	})
)

/**
 * Extracts one zero-ODbL production candidate list for `work.evalCase`.
 */
export async function handleItem(work: RankerExtractWorkItem): Promise<CandidateListExample> {
	const run = await session.geocode(work.evalCase.input, {
		includeStandardized: false,
		excludeOSMSources: true,
		allowOSMStandardization: false,
		...(work.truth.defaultCountry ? { defaultCountry: work.truth.defaultCountry } : {}),
	})

	return extractCandidateListExample(work.evalCase, run.result, work.truth)
}
