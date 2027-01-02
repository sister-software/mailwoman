// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Internal retrieval, telemetry, invariant-normalization, and result-ordering helpers for learned routing.
 */

import { AbbreviationToDirectional } from "@mailwoman/codex/us"
import { walkNodes } from "@mailwoman/core/decoder"
import { type GeocodeCandidate, type GeocodeResult, StandardizationAction } from "@mailwoman/core/geocode"
import {
	CORRUPTION_CLASS_NAMES,
	isCorruptionErrorClass,
	isCorruptionValidAttributeClass,
} from "@mailwoman/neural/mwn1/corruption"
import { openRaBitQIndex, RaBitQFormatError, RaBitQHeaderMismatchError } from "@mailwoman/neural/rabitq"
import {
	LearnedRankerAction,
	type LearnedRankerResult,
	type RankerAddressScript,
} from "@mailwoman/resolver/ranking/learned-ranker"
import type {
	CorrectionFixAuthorizationReason,
	MixedScriptProfileResult,
} from "@mailwoman/resolver/ranking/learned-ranker/script"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

import type {
	CorruptionRoutingVerdict,
	LearnedCorrectionRoutingOptions,
	LearnedCorrectionRoutingOutcome,
	LearnedRoutingDiagnostic,
	LearnedRoutingTelemetry,
	LearnedSpanRetrievalCandidate,
} from "#geocode/correction/learned-routing"
import { buildQuerySpanForRetrieval, rankerCandidateID } from "#geocode/correction/learned-routing/ranker-input"

const DEFAULT_RETRIEVAL_TOP_K = 8
const DEFAULT_CORRUPTION_THRESHOLD = 0.5

/**
 * Opposite directional pairs that embedding similarity or GBDT ranker scores may never override.
 */
export const OPPOSITE_DIRECTIONALS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
	["north", new Set(["south", "southeast", "southwest"])],
	["south", new Set(["north", "northeast", "northwest"])],
	["east", new Set(["west", "northwest", "southwest"])],
	["west", new Set(["east", "northeast", "southeast"])],
	["northeast", new Set(["southwest", "south", "west"])],
	["southwest", new Set(["northeast", "north", "east"])],
	["northwest", new Set(["southeast", "south", "east"])],
	["southeast", new Set(["northwest", "north", "west"])],
])

/**
 * Normalizes a house-number string for hard-invariant comparison.
 */
export function normalizeHouseNumberToken(value: string | null | undefined): string | null {
	if (value == null) return null

	const cleaned = value.trim().toLowerCase().replaceAll(/\s+/gu, "")

	return cleaned.length ? cleaned : null
}

/**
 * Normalizes a unit designator string for hard-invariant comparison.
 */
export function normalizeUnitToken(value: string | null | undefined): string | null {
	if (value == null) return null

	const cleaned = value
		.trim()
		.toLowerCase()
		.replace(/^(?:apt|apartment|suite|ste|unit|lot|fl|floor|rm|room|bldg|building|#)\.?\s*/u, "")
		.replaceAll(/\s+/gu, "")

	return cleaned.length ? cleaned : null
}

/**
 * Extracts a canonical leading or trailing directional word from a street or directional span.
 */
export function extractCanonicalDirectional(streetOrDir: string | null | undefined): string | null {
	if (streetOrDir == null) return null

	const trimmed = streetOrDir.trim()

	if (!trimmed) return null

	const direct = AbbreviationToDirectional.get(trimmed.toUpperCase())

	if (direct) return direct.toLowerCase().replaceAll(" ", "")

	const tokens = trimmed
		.replaceAll(/[.,]/gu, " ")
		.split(/\s+/u)
		.filter((token) => token.length > 0)

	if (!tokens.length) return null

	const first = AbbreviationToDirectional.get(tokens[0]!.toUpperCase())

	if (first && tokens.length > 1) {
		return first.toLowerCase().replaceAll(" ", "")
	}

	const last = AbbreviationToDirectional.get(tokens.at(-1)!.toUpperCase())

	if (last && tokens.length > 1) {
		return last.toLowerCase().replaceAll(" ", "")
	}

	return null
}

/**
 * Computes the effective per-script allowlist from routing options and artifact metadata.
 */
export function resolveEffectiveAllowedScripts(
	optionScripts?: readonly RankerAddressScript[] | null,
	artifactScripts?: readonly RankerAddressScript[] | null
): ReadonlySet<RankerAddressScript> | null {
	if (optionScripts != null && artifactScripts != null) {
		const artifactSet = new Set<RankerAddressScript>(artifactScripts)

		return new Set<RankerAddressScript>(optionScripts.filter((script) => artifactSet.has(script)))
	}

	if (optionScripts != null) return new Set<RankerAddressScript>(optionScripts)

	if (artifactScripts != null) return new Set<RankerAddressScript>(artifactScripts)

	return null
}

/**
 * Extracts an ISO 3166-1 alpha-2 country code from `scopeKey`, or `null` when unscoped.
 */
export function extractCountryFromScopeKey(scopeKey: string): string | null {
	const trimmed = scopeKey.trim()

	const prefixed = /^country:([A-Za-z]{2})$/u.exec(trimmed)

	if (prefixed) {
		const cc = prefixed[1]!.toUpperCase()

		return cc === "ZZ" ? null : cc
	}

	const scoped = /^([A-Za-z]{2})(?::|$)/u.exec(trimmed)

	if (scoped) {
		const cc = scoped[1]!.toUpperCase()

		return cc === "ZZ" ? null : cc
	}

	return null
}

function buildScopeKey(result: GeocodeResult): string {
	const cc = (result.countryCode ?? "ZZ").trim().toUpperCase()
	const pc = result.postcode?.trim().toUpperCase().replaceAll(/\s+/gu, "")

	if (pc) return `${cc}:pc:${pc}`

	const loc = result.locality?.trim().toLowerCase()

	if (loc) return `${cc}:loc:${loc}`

	return `${cc}:global`
}

/**
 * Executes scoped `span-embed.mwn1` + `RBQ1` retrieval with privacy-cache bypass and error degradation.
 */
export async function retrieveSpanCandidates(
	result: GeocodeResult,
	options: LearnedCorrectionRoutingOptions,
	privateOrBYOD: boolean,
	telemetry: LearnedRoutingTelemetry,
	emit: (diagnostic: LearnedRoutingDiagnostic) => void,
	isPrivateContext: (
		res: GeocodeResult,
		opts: Pick<LearnedCorrectionRoutingOptions, "isPrivateOrBYODQuery">,
		cands?: readonly LearnedSpanRetrievalCandidate[]
	) => boolean
): Promise<LearnedSpanRetrievalCandidate[]> {
	const retriever = options.spanEmbedRetriever

	if (!retriever) return []

	const spanText = buildQuerySpanForRetrieval(result)
	const scopeKey = buildScopeKey(result)
	const topK = options.topK ?? DEFAULT_RETRIEVAL_TOP_K
	const indexVersion = retriever.scopeIndexVersion?.(scopeKey) ?? retriever.indexVersion ?? "unversioned"
	const cacheKey = `${indexVersion}|topK=${topK}|${scopeKey}|${spanText}`

	if (options.sharedRetrievalCache != null) {
		if (privateOrBYOD) {
			telemetry.privacyBypassedSharedCache = true

			emit({
				code: "privacy_cache_bypassed",
				message: "Bypassed shared retrieval cache for private or BYOD query context.",
			})
		} else {
			const cachedHits = options.sharedRetrievalCache.get(cacheKey)

			if (cachedHits) return [...cachedHits]
		}
	}

	const retrieved: LearnedSpanRetrievalCandidate[] = []

	try {
		telemetry.spanEmbedCalls += 1
		const queryVec = await retriever.embedSpan(spanText)

		if (retriever.searchScope) {
			telemetry.rabitqBlobReads += 1
			const remoteHits = await retriever.searchScope(scopeKey, queryVec, topK)

			for (const hit of remoteHits) {
				retrieved.push(hit)
			}
		} else {
			const scopeBlob = await retriever.loadScopeBlob(scopeKey)

			if (!scopeBlob) return []

			if (scopeBlob.fromCache !== true) {
				telemetry.rabitqBlobReads += 1
			}

			const index = openRaBitQIndex(scopeBlob.bytes, scopeBlob.expectedBinding, scopeBlob.rotation)

			for (const hit of index.search(queryVec, topK)) {
				const resolved = scopeBlob.resolveHit(hit)

				if (resolved != null) {
					retrieved.push(resolved)
				}
			}
		}
	} catch (error) {
		if (error instanceof RaBitQHeaderMismatchError) {
			telemetry.degradedFromRaBitQError = true

			emit({
				code: "rabitq_header_mismatch",
				message: error.message,
				degradedToDeterministic: true,
				mismatches: error.mismatches,
			})

			return []
		}

		if (error instanceof RaBitQFormatError) {
			telemetry.degradedFromRaBitQError = true

			emit({
				code: "rabitq_format_error",
				message: error.message,
				degradedToDeterministic: true,
			})

			return []
		}

		telemetry.degradedFromRaBitQError = true

		emit({
			code: "rabitq_format_error",
			message: error instanceof Error ? error.message : String(error),
			degradedToDeterministic: true,
		})

		return []
	}

	const hasBYODHit = isPrivateContext(result, options, retrieved)

	if (options.sharedRetrievalCache != null && !privateOrBYOD && !hasBYODHit) {
		options.sharedRetrievalCache.set(cacheKey, [...retrieved])
	} else if (options.sharedRetrievalCache != null && hasBYODHit && !privateOrBYOD) {
		telemetry.privacyBypassedSharedCache = true

		emit({
			code: "privacy_cache_bypassed",
			message: "Bypassed shared retrieval cache write because retrieved candidates contain BYOD records.",
		})
	}

	return retrieved
}

/**
 * Reports whether `telemetry` recorded any learned-routing call.
 */
export function hasLearnedRoutingCalls(telemetry: LearnedRoutingTelemetry): boolean {
	return (
		telemetry.gbdtRankerCalls > 0 ||
		telemetry.spanEmbedCalls > 0 ||
		telemetry.rabitqBlobReads > 0 ||
		telemetry.detailDBReads > 0 ||
		(telemetry.constrainedDecodeCalls ?? 0) > 0 ||
		(telemetry.rankerVetoCalls ?? 0) > 0
	)
}

/**
 * Merges one geocode pass's telemetry into the request-level accumulator.
 */
export function mergeLearnedRoutingTelemetry(
	target: LearnedRoutingTelemetry,
	pass: LearnedRoutingTelemetry,
	hasPriorPass: boolean
): void {
	target.gbdtRankerCalls += pass.gbdtRankerCalls
	target.spanEmbedCalls += pass.spanEmbedCalls
	target.rabitqBlobReads += pass.rabitqBlobReads
	target.detailDBReads += pass.detailDBReads
	target.constrainedDecodeCalls = (target.constrainedDecodeCalls ?? 0) + (pass.constrainedDecodeCalls ?? 0)
	target.rankerVetoCalls = (target.rankerVetoCalls ?? 0) + (pass.rankerVetoCalls ?? 0)
	target.hardInvariantBlocks += pass.hardInvariantBlocks
	target.degradedFromRaBitQError ||= pass.degradedFromRaBitQError
	target.privacyBypassedSharedCache ||= pass.privacyBypassedSharedCache

	const zeroCallsAcrossRequest = !hasLearnedRoutingCalls(target)

	target.exactPathShortCircuited = hasPriorPass
		? target.exactPathShortCircuited && pass.exactPathShortCircuited && zeroCallsAcrossRequest
		: pass.exactPathShortCircuited && zeroCallsAcrossRequest
}

/**
 * Reorders `result.candidates` and updates coordinates when the ranker adopts a winning candidate.
 */
export function applyLearnedCandidateOrderingToResult(
	result: GeocodeResult,
	rankerResult: LearnedRankerResult,
	admissibleRetrieved: readonly LearnedSpanRetrievalCandidate[]
): void {
	if (rankerResult.abstained || !rankerResult.winner) return

	const winnerID = rankerResult.winner.id
	const existingIdx = result.candidates.findIndex((cand) => rankerCandidateID(cand) === winnerID)

	if (existingIdx > 0) {
		const promoted = result.candidates[existingIdx]!

		const reordered: GeocodeCandidate[] = [
			promoted,
			...result.candidates.slice(0, existingIdx),
			...result.candidates.slice(existingIdx + 1),
		]

		result.candidates = reordered
		result.lat = promoted.lat
		result.lon = promoted.lon
		result.countryCode = promoted.countryCode ?? result.countryCode
	} else if (existingIdx === -1) {
		const hit = admissibleRetrieved.find((cand) => cand.id === winnerID)

		if (hit && hit.lat != null && hit.lon != null) {
			const promoted: GeocodeCandidate = {
				name: hit.name,
				tag: result.street ? "street" : "locality",
				value: buildQuerySpanForRetrieval(result),
				placetype: hit.placetype ?? (result.street ? "street" : "locality"),
				lat: hit.lat,
				lon: hit.lon,
				countryCode: hit.countryCode ?? result.countryCode,
				placeID: hit.id,
				score: rankerResult.winner.rawLogit,
			}

			result.candidates = [promoted, ...result.candidates]
			result.lat = hit.lat
			result.lon = hit.lon
			result.countryCode = hit.countryCode ?? result.countryCode
		}
	}

	if (
		result.standardized?.action === StandardizationAction.Fix &&
		rankerResult.action === LearnedRankerAction.Confirm
	) {
		result.standardized.action = StandardizationAction.Confirm
	}
}

/**
 * Builds the `sourceByID` map pairing geocode and retrieved candidate IDs with their source label.
 */
export function sourceMapForRankerCandidates(
	result: GeocodeResult,
	retrievedCandidates: readonly LearnedSpanRetrievalCandidate[]
): Map<string, string | null> {
	const sourceByID = new Map<string, string | null>()

	for (const cand of result.candidates) {
		const id = rankerCandidateID(cand)

		sourceByID.set(id, cand.placeID?.startsWith("wof:") ? "whosonfirst" : null)
	}

	for (const hit of retrievedCandidates) {
		if (hit.source != null) {
			sourceByID.set(hit.id, hit.source)
		}
	}

	return sourceByID
}

/**
 * Evaluates token-level `CORRUPTION` head logits into a {@link CorruptionRoutingVerdict}.
 */
export function scoreCorruptionRoutingLogits(
	corruptionLogits: readonly (readonly number[])[] | null | undefined,
	options: { classes?: readonly string[]; threshold?: number } = {}
): CorruptionRoutingVerdict {
	if (!corruptionLogits || !corruptionLogits.length) {
		return {
			available: false,
			invokeFallbackRetrieval: false,
			flaggedErrorClasses: [],
			validAttributes: [],
			maxErrorProbability: 0,
			authorizesMutation: false,
		}
	}

	const classes = options.classes ?? CORRUPTION_CLASS_NAMES
	const threshold = options.threshold ?? DEFAULT_CORRUPTION_THRESHOLD
	const flaggedErrors = new Set<string>()
	const validAttributes = new Set<string>()
	let maxErrorProbability = 0
	let evaluatedRows = 0

	for (const row of corruptionLogits) {
		if (!row.length) continue

		evaluatedRows += 1

		let maxLogit = Number.NEGATIVE_INFINITY

		for (const v of row) {
			if (v > maxLogit) {
				maxLogit = v
			}
		}

		let sumExp = 0
		const probs = new Float64Array(row.length)

		for (let i = 0; i < row.length; i++) {
			const e = Math.exp(Math.max(-40, Math.min(40, row[i]! - maxLogit)))

			probs[i] = e
			sumExp += e
		}

		let bestIdx = 0
		let bestProb = -1

		for (let i = 0; i < row.length; i++) {
			const p = sumExp > 0 ? probs[i]! / sumExp : 0

			if (p > bestProb) {
				bestProb = p
				bestIdx = i
			}

			const label = classes[i]

			if (label != null && isCorruptionErrorClass(label) && p > maxErrorProbability) {
				maxErrorProbability = p
			}
		}

		const predictedLabel = classes[bestIdx]

		if (predictedLabel != null) {
			if (isCorruptionErrorClass(predictedLabel) && bestProb >= threshold) {
				flaggedErrors.add(predictedLabel)
			} else if (isCorruptionValidAttributeClass(predictedLabel)) {
				validAttributes.add(predictedLabel)
			}
		}
	}

	if (evaluatedRows === 0) {
		return {
			available: false,
			invokeFallbackRetrieval: false,
			flaggedErrorClasses: [],
			validAttributes: [],
			maxErrorProbability: 0,
			authorizesMutation: false,
		}
	}

	return {
		available: true,
		invokeFallbackRetrieval: flaggedErrors.size > 0,
		flaggedErrorClasses: [...flaggedErrors].toSorted(),
		validAttributes: [...validAttributes].toSorted(),
		maxErrorProbability,
		authorizesMutation: false,
	}
}

/**
 * Checks whether `result` and `tree` succeeded on the deterministic exact path.
 */
export function checkExactDeterministicMatch(result: GeocodeResult, tree: AddressTree): boolean {
	if (result.lat == null || result.lon == null) return false

	if (result.unfollowed_components?.length) return false

	if (result.resolution_tier === "address_point") {
		if (result.disputed === true || result.rooftop?.disputed === true) return false

		const matched = result.matched_key

		if (matched?.streetMatch != null && matched.streetMatch !== "written") return false

		if (matched?.numberMatch != null && matched.numberMatch !== "written") return false

		for (const node of walkNodes(tree.roots)) {
			const apMeta = node.metadata?.["address_point"] as Record<string, unknown> | undefined

			if (!apMeta) continue

			if (apMeta["disputed"] === true) return false

			const apRecord = apMeta["record"] as Record<string, unknown> | undefined

			if (apRecord?.["disputed"] === true) return false

			if (apMeta["street_match"] != null && apMeta["street_match"] !== "written") return false

			if (apMeta["number_match"] != null && apMeta["number_match"] !== "written") return false

			if (apMeta["postcode_match"] != null && apMeta["postcode_match"] !== "exact") return false

			if (apMeta["neighbor_suburb"] === true) return false
		}

		return true
	}

	// Stated street premise that fell back to a coarse tier didn't achieve an exact premise match.
	const hasStatedStreetPremise = Boolean(
		(result.house_number || result.components.house_number) && (result.street || result.components.street)
	)

	if (hasStatedStreetPremise) return false

	if (result.candidates.length > 1) return false

	for (const node of walkNodes(tree.roots)) {
		if (node.metadata?.["resolver_fuzzy_match"] === true) return false

		if (node.metadata?.["resolver_exact_match"] === false) return false
	}

	return true
}

/**
 * Builds an uninvoked {@link LearnedCorrectionRoutingOutcome} when routing short-circuits or skips.
 */
export function createSkippedRoutingOutcome(params: {
	scriptBlocked: boolean
	fixAuthorized: boolean
	fixAuthorizationReason: CorrectionFixAuthorizationReason | null
	confirmRetrievalAllowed: boolean
	detectedScript: RankerAddressScript | null
	mixedScriptProfile: MixedScriptProfileResult | null
	corruptionVerdict: CorruptionRoutingVerdict | null
	diagnostics: readonly LearnedRoutingDiagnostic[]
	telemetry: LearnedRoutingTelemetry
}): LearnedCorrectionRoutingOutcome {
	return {
		invoked: false,
		scriptBlocked: params.scriptBlocked,
		fixAuthorized: params.fixAuthorized,
		fixAuthorizationReason: params.fixAuthorizationReason,
		confirmRetrievalAllowed: params.confirmRetrievalAllowed,
		detectedScript: params.detectedScript,
		mixedScriptProfile: params.mixedScriptProfile,
		corruptionVerdict: params.corruptionVerdict,
		retrievedCandidates: [],
		rankerCandidates: [],
		rankerResult: null,
		adoptedCandidate: null,
		diagnostics: params.diagnostics,
		telemetry: params.telemetry,
	}
}
