// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Internal retrieval, telemetry, invariant-normalization, and result-ordering helpers for learned routing.
 */

import { AbbreviationToDirectional } from "@mailwoman/codex/us"
import { type GeocodeCandidate, type GeocodeResult, StandardizationAction } from "@mailwoman/core/geocode"
import { openRaBitQIndex, RaBitQFormatError, RaBitQHeaderMismatchError } from "@mailwoman/neural/rabitq"
import {
	LearnedRankerAction,
	type LearnedRankerResult,
	type RankerAddressScript,
} from "@mailwoman/resolver/ranking/learned-ranker"

import type {
	LearnedCorrectionRoutingOptions,
	LearnedRoutingDiagnostic,
	LearnedRoutingTelemetry,
	LearnedSpanRetrievalCandidate,
} from "#geocode/correction/learned-routing"
import { buildQuerySpanForRetrieval, rankerCandidateID } from "#geocode/correction/learned-routing/ranker-input"

const DEFAULT_RETRIEVAL_TOP_K = 8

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
