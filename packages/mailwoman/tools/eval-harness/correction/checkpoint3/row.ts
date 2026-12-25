// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared single-row evaluation, deterministic aggregation, stride sampling,
 * and RBQ1 retriever initialization helpers for Checkpoint 3 runs.
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { PathBuilder } from "path-ts"

import {
	createLearnedRoutingTelemetry,
	isExactDeterministicMatch,
	type LearnedRoutingTelemetry,
	type LearnedSpanRetriever,
} from "#geocode/correction/learned-routing"
import type { ScopedRBQ1CacheDiagnostics } from "#geocode/correction/learned-routing/scoped-index"
import { regionSubdivisionOfTree } from "#geocode/layers/regions"
import type { GeocodeSession } from "#geocode/session"
import {
	classifyCheckpoint3FixKind,
	isCheckpoint3FixEligible,
	isCheckpoint3HardNegative,
	normalizeCheckpoint3Action,
	type Checkpoint3FPFixDiagnostic,
	type Checkpoint3HardNegativeQuery,
	type Checkpoint3PairedQueryResult,
} from "#tools/eval-harness/correction/checkpoint3"
import { classifyHeadroomCase } from "#tools/eval-harness/correction/headroom"
import type { AddressLayerReachabilityProber } from "#tools/eval-harness/correction/headroom/sidecars"
import {
	type HeadroomCaseTruth,
	HeadroomOutcome,
	observeGeocodeResult,
} from "#tools/eval-harness/correction/headroom/types"
import { CorrectionCategory, type CorrectionEvalCase } from "#tools/eval-harness/correction/schema"
import { openCountryRBQ1Directory, openSingleFileRBQ1Index } from "#tools/training/span-embed/rabitq-index/readers"

/**
 * Number of initial queries recorded as cold-start latency samples before steady-state warm timing.
 */
export const COLD_LATENCY_SAMPLE_COUNT = 16

/**
 * Default per-worker country cache cap for parallel `ScopedRBQ1IndexMap` instances.
 */
export const DEFAULT_CHECKPOINT3_WORKER_MAX_LOADED_COUNTRIES = 8

/**
 * Default number of rows timed on the single-process latency sample.
 */
export const DEFAULT_CHECKPOINT3_LATENCY_SLICE = 500

/**
 * One evaluation work item dispatched either sequentially or through `parallelMapWorkers`.
 */
export interface Checkpoint3WorkItem {
	readonly rowIndex: number
	readonly evalCase: CorrectionEvalCase
	readonly truth: HeadroomCaseTruth
	readonly cleanClusterID: string | null
}

/**
 * Per-run learned routing flags shared between sequential and worker-thread evaluation.
 */
export interface Checkpoint3RowEvalOptions {
	readonly neuralSpanRetrieval: boolean
	readonly retrievalTopK: number
	readonly corruptionHeadRouting: boolean
}

/**
 * Compact serializable result returned for one evaluated Checkpoint 3 row.
 */
export interface Checkpoint3RowOutput {
	readonly rowIndex: number
	readonly pairedResult: Checkpoint3PairedQueryResult
	readonly hardNegativeQuery: Checkpoint3HardNegativeQuery | null
	readonly isDeterministicExact: boolean
	readonly exactPathTelemetryDelta: LearnedRoutingTelemetry | null
	readonly invokedFallback: boolean
	readonly isLearnedFPFix: boolean
	readonly diagnostic: Checkpoint3FPFixDiagnostic | null
}

/**
 * Deterministic row-index-ordered aggregation of per-row Checkpoint 3 outputs.
 */
export interface Checkpoint3AggregatedRows {
	readonly pairedResults: readonly Checkpoint3PairedQueryResult[]
	readonly hardNegativeQueries: readonly Checkpoint3HardNegativeQuery[]
	readonly exactPathQueriesChecked: number
	readonly exactPathTelemetry: LearnedRoutingTelemetry
	readonly fallbackInvocations: number
	readonly fpFixDiagnostics: readonly Checkpoint3FPFixDiagnostic[]
	readonly allDiagnosticRows: readonly Checkpoint3FPFixDiagnostic[]
}

/**
 * Selects a deterministic stride sample of up to `sliceSize` items across `items`.
 *
 * Returns an empty array when `sliceSize <= 0` or `items` is empty.
 * Returns a shallow copy of all items when `sliceSize >= items.length`.
 */
export function selectCheckpoint3LatencySlice<T>(items: readonly T[], sliceSize: number): T[] {
	if (sliceSize <= 0 || !items.length) {
		return []
	}

	if (sliceSize >= items.length) {
		return [...items]
	}

	const selected: T[] = []

	for (let k = 0; k < sliceSize; k++) {
		const index = Math.floor((k * items.length) / sliceSize)

		selected.push(items[index]!)
	}

	return selected
}

/**
 * Opens a per-country or single-file RBQ1 span retriever with an optional country cache bound.
 */
export async function openCheckpoint3SpanRetriever(opts: {
	readonly spanEmbedModelPath: string
	readonly rbq1Dir: string | null
	readonly rbq1File: string | null
	readonly maxLoadedCountries?: number
}): Promise<{
	readonly retriever: LearnedSpanRetriever
	readonly release: () => Promise<void>
	readonly getDiagnostics: (() => ScopedRBQ1CacheDiagnostics) | null
}> {
	const modelPath = PathBuilder.from(opts.spanEmbedModelPath)
	const mwn1Bytes = new Uint8Array(await readLocalBuffer(modelPath))

	if (opts.rbq1Dir != null) {
		const opened = await openCountryRBQ1Directory({
			dirPath: PathBuilder.from(opts.rbq1Dir),
			mwn1Bytes,
			...(opts.maxLoadedCountries != null ? { maxLoadedCountries: opts.maxLoadedCountries } : {}),
		})

		return {
			retriever: opened.retriever,
			release: opened.release,
			getDiagnostics: () => opened.retriever.diagnostics(),
		}
	}

	if (opts.rbq1File != null) {
		const opened = await openSingleFileRBQ1Index({
			filePath: PathBuilder.from(opts.rbq1File),
			mwn1Bytes,
		})

		return {
			retriever: opened.retriever,
			release: opened.release,
			getDiagnostics: null,
		}
	}

	throw new Error("openCheckpoint3SpanRetriever requires either rbq1Dir or rbq1File")
}

/**
 * Evaluates one Checkpoint 3 row on both deterministic and learned arms using a warm session.
 */
export async function evaluateCheckpoint3Row(
	session: GeocodeSession,
	reachabilityProber: AddressLayerReachabilityProber,
	work: Checkpoint3WorkItem,
	opts: Checkpoint3RowEvalOptions
): Promise<Checkpoint3RowOutput> {
	const { rowIndex, evalCase: item, truth: baseTruth, cleanClusterID } = work
	const truth: HeadroomCaseTruth = { ...baseTruth }

	const tDet = performance.now()

	const detRun = await session.geocode(item.input, {
		includeStandardized: true,
		excludeOSMSources: true,
		allowOSMStandardization: false,
		learnedRanker: false,
		neuralSpanRetrieval: false,
		corruptionHeadRouting: false,
		...(truth.defaultCountry ? { defaultCountry: truth.defaultCountry } : {}),
		...(truth.locale ? { locale: truth.locale } : {}),
	})

	const detMs = performance.now() - tDet
	const detObs = observeGeocodeResult(detRun.result, detMs)

	if (truth.nearbyAddressRecordFound == null && truth.allowedAddressLayerInstalled) {
		truth.nearbyAddressRecordFound = reachabilityProber.probeCase(item, truth, {
			treeSubdivision: regionSubdivisionOfTree(detRun.tree),
			observedRegion: detObs.region,
			observedPostcode: detObs.postcode,
			observedHierarchy: detObs.hierarchy,
		})
	}

	const detClass = classifyHeadroomCase(item, detObs, truth, { enforceNoShareAlike: true })

	// Classify exact-path requests on the deterministic arm with the resolved tree.
	// This keeps metadata checks aligned with the tree `finalizeLearned` inspects.
	const isDeterministicExact = isExactDeterministicMatch(detRun.result, detRun.resolvedTree)

	const rowTelemetry: LearnedRoutingTelemetry = createLearnedRoutingTelemetry()
	const tLearned = performance.now()

	const learnedRun = await session.geocode(item.input, {
		includeStandardized: true,
		excludeOSMSources: true,
		allowOSMStandardization: false,
		learnedRanker: true,
		neuralSpanRetrieval: opts.neuralSpanRetrieval,
		corruptionHeadRouting: opts.corruptionHeadRouting,
		allowedScripts: null,
		...(opts.neuralSpanRetrieval ? { retrievalTopK: opts.retrievalTopK } : {}),
		learnedRoutingTelemetry: rowTelemetry,
		...(truth.defaultCountry ? { defaultCountry: truth.defaultCountry } : {}),
		...(truth.locale ? { locale: truth.locale } : {}),
	})

	const learnedMs = performance.now() - tLearned
	const learnedObs = observeGeocodeResult(learnedRun.result, learnedMs)
	const learnedClass = classifyHeadroomCase(item, learnedObs, truth, { enforceNoShareAlike: true })

	const detAction = normalizeCheckpoint3Action(detObs.standardized?.action)
	const learnedAction = normalizeCheckpoint3Action(learnedObs.standardized?.action)

	// Read explicit ranker-caused veto records from telemetry and result diagnostics
	// rather than inferring causation from action differences between arms.
	const explicitVetoReason =
		rowTelemetry.rankerVetoReason ??
		learnedRun.result.diagnostics?.ranker_veto?.reason ??
		(learnedRun.result.standardized?.issues.some((issue) => issue.code === "low_distinguishability_margin")
			? "low_distinguishability_margin"
			: learnedRun.result.standardized?.issues.some((issue) => issue.code === "vetoed_by_ranker")
				? "vetoed_by_ranker"
				: null)

	const rankerVetoed =
		rowTelemetry.hardInvariantBlocks > 0 ||
		rowTelemetry.rankerVetoed === true ||
		learnedRun.result.diagnostics?.ranker_veto?.vetoed === true ||
		explicitVetoReason != null

	const exactPathTelemetryDelta: LearnedRoutingTelemetry | null = isDeterministicExact
		? {
				...rowTelemetry,
				constrainedDecodeCalls: rowTelemetry.constrainedDecodeCalls ?? 0,
				rankerVetoCalls: rowTelemetry.rankerVetoCalls ?? 0,
			}
		: null

	const invokedFallback =
		rowTelemetry.gbdtRankerCalls > 0 ||
		rowTelemetry.spanEmbedCalls > 0 ||
		(rowTelemetry.constrainedDecodeCalls ?? 0) > 0

	const needsCorrection =
		item.category === CorrectionCategory.MixedError ||
		item.category === CorrectionCategory.Colloquial ||
		item.category === CorrectionCategory.Transliterated ||
		item.acceptableFieldChanges.length > 0

	const isFixEligible = isCheckpoint3FixEligible(item, truth)
	const detFixKind = classifyCheckpoint3FixKind(detAction, detObs.standardized?.corrections)
	const learnedFixKind = classifyCheckpoint3FixKind(learnedAction, learnedObs.standardized?.corrections)
	const vetoReason = rowTelemetry.hardInvariantBlocks > 0 ? "hard_invariant_block" : explicitVetoReason

	const detCorrect = detAction !== "UNGRADED" && detClass.outcome === HeadroomOutcome.Pass
	const learnedCorrect = learnedAction !== "UNGRADED" && learnedClass.outcome === HeadroomOutcome.Pass
	const isLearnedFPFix = learnedAction === "FIX" && !learnedCorrect

	const pairedResult: Checkpoint3PairedQueryResult = {
		caseID: item.caseID,
		entityGroupID: item.entityGroupID,
		...(cleanClusterID != null ? { clusterID: cleanClusterID } : {}),
		script: item.script,
		category: item.category,
		needsCorrection,
		isFixEligible,
		deterministic: {
			action: detAction,
			correct: detCorrect,
			cleanErroneousSemanticFix: detClass.cleanSemanticFix,
			fixKind: detFixKind,
			latencyMs: detMs,
			budgetTruncated: detRun.budgetTruncated,
			workBudgetUsage: detRun.workBudgetUsage,
		},
		learned: {
			action: learnedAction,
			correct: learnedCorrect,
			cleanErroneousSemanticFix: learnedClass.cleanSemanticFix,
			fixKind: learnedFixKind,
			invokedFallback,
			latencyMs: learnedMs,
			rankerVetoed,
			vetoReason,
			hardInvariantBlocks: rowTelemetry.hardInvariantBlocks,
			budgetTruncated: learnedRun.budgetTruncated,
			workBudgetUsage: learnedRun.workBudgetUsage,
		},
	}

	let hardNegativeQuery: Checkpoint3HardNegativeQuery | null = null

	if (isCheckpoint3HardNegative(item)) {
		hardNegativeQuery = {
			queryID: item.caseID,
			script: item.script,
			isHardNegative: true,
			isFixEligible: false,
			action: learnedAction,
			correct: learnedCorrect,
		}
	} else if (needsCorrection) {
		hardNegativeQuery = {
			queryID: item.caseID,
			script: item.script,
			isHardNegative: false,
			isFixEligible,
			action: learnedAction,
			correct: learnedCorrect,
		}
	}

	const diagnostic: Checkpoint3FPFixDiagnostic | null =
		isLearnedFPFix || rankerVetoed
			? {
					caseID: item.caseID,
					country: item.country,
					script: item.script,
					category: item.category,
					source: item.source,
					input: item.input,
					fixKind: learnedFixKind,
					resolutionTier: learnedObs.resolution_tier,
					detAction,
					learnedAction,
					detOutcome: detClass.outcome,
					learnedOutcome: learnedClass.outcome,
					detReason: detClass.reason,
					learnedReason: learnedClass.reason,
					corrections: (learnedObs.standardized?.corrections ?? []).map((entry) => ({
						field: entry.field,
						from: entry.from,
						to: entry.to,
						reason: entry.reason ?? null,
						kind: entry.kind ?? null,
					})),
					expectedComponents: item.expectedComponents,
					acceptableFieldChanges: item.acceptableFieldChanges,
					rankerVetoReason: vetoReason,
					cleanSemanticFix: learnedClass.cleanSemanticFix,
				}
			: null

	return {
		rowIndex,
		pairedResult,
		hardNegativeQuery,
		isDeterministicExact,
		exactPathTelemetryDelta,
		invokedFallback,
		isLearnedFPFix,
		diagnostic,
	}
}

/**
 * Sorts worker or sequential row outputs by `rowIndex` and aggregates every Checkpoint 3 counter.
 *
 * Row-index ordering guarantees identical output arrays, telemetry sums,
 * and diagnostic lists regardless of worker completion order.
 */
export function aggregateCheckpoint3RowOutputs(outputs: readonly Checkpoint3RowOutput[]): Checkpoint3AggregatedRows {
	const ordered = outputs.toSorted((left, right) => left.rowIndex - right.rowIndex)
	const pairedResults: Checkpoint3PairedQueryResult[] = []
	const hardNegativeQueries: Checkpoint3HardNegativeQuery[] = []
	const fpFixDiagnostics: Checkpoint3FPFixDiagnostic[] = []
	const allDiagnosticRows: Checkpoint3FPFixDiagnostic[] = []
	const exactPathTelemetry: LearnedRoutingTelemetry = createLearnedRoutingTelemetry()
	let exactPathQueriesChecked = 0
	let fallbackInvocations = 0

	for (const row of ordered) {
		pairedResults.push(row.pairedResult)

		if (row.hardNegativeQuery != null) {
			hardNegativeQueries.push(row.hardNegativeQuery)
		}

		if (row.isDeterministicExact) {
			exactPathQueriesChecked += 1

			if (row.exactPathTelemetryDelta != null) {
				exactPathTelemetry.gbdtRankerCalls += row.exactPathTelemetryDelta.gbdtRankerCalls
				exactPathTelemetry.spanEmbedCalls += row.exactPathTelemetryDelta.spanEmbedCalls
				exactPathTelemetry.rabitqBlobReads += row.exactPathTelemetryDelta.rabitqBlobReads
				exactPathTelemetry.detailDBReads += row.exactPathTelemetryDelta.detailDBReads

				exactPathTelemetry.constrainedDecodeCalls =
					(exactPathTelemetry.constrainedDecodeCalls ?? 0) + (row.exactPathTelemetryDelta.constrainedDecodeCalls ?? 0)

				exactPathTelemetry.rankerVetoCalls =
					(exactPathTelemetry.rankerVetoCalls ?? 0) + (row.exactPathTelemetryDelta.rankerVetoCalls ?? 0)
			}
		}

		if (row.invokedFallback) {
			fallbackInvocations += 1
		}

		if (row.diagnostic != null) {
			allDiagnosticRows.push(row.diagnostic)

			if (row.isLearnedFPFix) {
				fpFixDiagnostics.push(row.diagnostic)
			}
		}
	}

	return {
		pairedResults,
		hardNegativeQueries,
		exactPathQueriesChecked,
		exactPathTelemetry,
		fallbackInvocations,
		fpFixDiagnostics,
		allDiagnosticRows,
	}
}
