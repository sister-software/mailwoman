// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Opt-in learned correction routing for `CORRUPTION`, `RBQ1` retrieval, and GBDT ranking.
 *
 * All learned components default to `false` until Checkpoint 3 passes.
 * Enforces five runtime invariants:
 * 1. Zero exact-path overhead when deterministic exact matching succeeds.
 * 2. Component invariants reject house-number, unit, and opposite-directional overrides.
 * 3. `CORRUPTION` flags select fallback retrieval without authorizing rewrites.
 * 4. `RaBitQHeaderMismatchError` degrades to deterministic service with a warning.
 * 5. Private and BYOD data never enters shared caches, logs, or training sinks.
 */

import { AbbreviationToDirectional } from "@mailwoman/codex/us"
import { walkNodes, type AddressTree } from "@mailwoman/core/decoder"
import { type GeocodeCandidate, type GeocodeResult, StandardizationAction } from "@mailwoman/core/geocode"
import {
	openRaBitQIndex,
	RaBitQFormatError,
	RaBitQHeaderMismatchError,
	type RaBitQExpectedBinding,
	type RaBitQHeaderMismatchDetail,
	type RaBitQRotation,
	type RaBitQSearchHit,
} from "@mailwoman/neural/rabitq"
import {
	LearnedRankerAction,
	rankCandidatesWithGBDT,
	type LearnedCandidateRankerArtifact,
	type LearnedRankerResult,
	type RankerCandidateInput,
	type RankerQueryContext,
} from "@mailwoman/resolver/ranking/learned-ranker"

import { attachStandardizedProjection } from "#geocode/result/standardized"

/**
 * Valid surface attributes emitted by the `CORRUPTION` head that do not indicate an error.
 *
 * Valid cross-script spellings, abbreviations, and aliases are clean inputs rather than corruptions.
 *
 * @public
 */
export const CORRUPTION_CLEAN_ATTRIBUTES = ["CLEAN", "VALID_ABBREVIATION", "VALID_CROSS_SCRIPT", "VALID_ALIAS"] as const

/**
 * Error classes emitted by the `CORRUPTION` head that may select fallback retrieval.
 *
 * These classes never authorize a field rewrite on their own.
 *
 * @public
 */
export const CORRUPTION_ERROR_CLASSES = [
	"SUSPECTED_TYPO",
	"NOISE_DROP",
	"OMITTED_SUFFIX",
	"OMITTED_DIRECTIONAL",
	"WRONG_POSTCODE",
	"PHONETIC_MISSPELLING",
	"TRANSLITERATION_NOISE",
	"COMPOUND_ERROR",
] as const

/**
 * Ordered `CORRUPTION` head class labels matching the auxiliary head logits.
 *
 * @public
 */
export const CORRUPTION_HEAD_CLASSES = [...CORRUPTION_CLEAN_ATTRIBUTES, ...CORRUPTION_ERROR_CLASSES] as const

const CORRUPTION_ERROR_SET: ReadonlySet<string> = new Set(CORRUPTION_ERROR_CLASSES)
const CORRUPTION_CLEAN_SET: ReadonlySet<string> = new Set(CORRUPTION_CLEAN_ATTRIBUTES)

/**
 * Opposite directional pairs that embedding similarity or GBDT ranker scores may never override.
 */
const OPPOSITE_DIRECTIONALS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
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
 * Result of inspecting the parser's `CORRUPTION` head logits for routing.
 *
 * `authorizesMutation` stays `false` because corruption flags never mutate fields.
 *
 * @public
 */
export interface CorruptionRoutingVerdict {
	readonly invokeFallbackRetrieval: boolean
	readonly flaggedErrorClasses: readonly string[]
	readonly validAttributes: readonly string[]
	readonly maxErrorProbability: number
	readonly authorizesMutation: false
}

/**
 * One retrieved candidate record returned by a `span-embed.mwn1` + `RBQ1` RaBitQ retriever.
 *
 * @public
 */
export interface LearnedSpanRetrievalCandidate {
	readonly recordID: number
	readonly id: string
	readonly name: string
	readonly countryCode?: string | null
	readonly placetype?: string | null
	readonly lat?: number | null
	readonly lon?: number | null
	readonly postcode?: string | null
	readonly population?: number | null
	readonly houseNumber?: string | null
	readonly unit?: string | null
	readonly unitMatched?: boolean | null
	readonly directional?: string | null
	readonly embedCosine: number
	readonly isBYOD?: boolean
}

/**
 * Preloaded multi-handle `span-embed.mwn1` + `RBQ1` RaBitQ retriever interface for Node, Worker, and Earth.
 *
 * @public
 */
export interface LearnedSpanRetriever {
	/**
	 * Encodes `text` with an isolated `span-embed.mwn1` engine handle.
	 */
	embedSpan(text: string): Promise<Float32Array>
	/**
	 * Loads the scoped `RBQ1` blob and record resolver for `scopeKey`, or `null` when absent.
	 */
	loadScopeBlob(scopeKey: string): Promise<{
		readonly bytes: Uint8Array
		readonly expectedBinding: RaBitQExpectedBinding
		readonly rotation: RaBitQRotation
		readonly resolveHit: (hit: RaBitQSearchHit) => LearnedSpanRetrievalCandidate | null
	} | null>
}

/**
 * Optional shared retrieval cache (strictly bypassed for private and BYOD queries/records).
 *
 * @public
 */
export interface SharedRetrievalCache {
	get(key: string): readonly LearnedSpanRetrievalCandidate[] | undefined
	set(key: string, value: readonly LearnedSpanRetrievalCandidate[]): void
}

/**
 * Diagnostic event emitted by {@link runLearnedCorrectionRouting}.
 *
 * Never contains raw private or BYOD query text.
 *
 * @public
 */
export interface LearnedRoutingDiagnostic {
	readonly code:
		| "exact_path_skipped"
		| "rabitq_header_mismatch"
		| "rabitq_format_error"
		| "hard_component_invariant_blocked"
		| "privacy_cache_bypassed"
		| "corruption_head_routed"
		| "ranker_applied"
	readonly message: string
	readonly degradedToDeterministic?: boolean
	readonly mismatches?: readonly RaBitQHeaderMismatchDetail[]
}

/**
 * Counters recording exact calls made by learned components for zero-overhead verification.
 *
 * @public
 */
export interface LearnedRoutingTelemetry {
	exactPathShortCircuited: boolean
	gbdtRankerCalls: number
	spanEmbedCalls: number
	rabitqBlobReads: number
	detailDBReads: number
	degradedFromRaBitQError: boolean
	privacyBypassedSharedCache: boolean
	hardInvariantBlocks: number
}

/**
 * Options configuring opt-in learned correction routing on one geocode request.
 *
 * @public
 */
export interface LearnedCorrectionRoutingOptions {
	readonly learnedRanker?: boolean
	readonly neuralSpanRetrieval?: boolean
	readonly corruptionHeadRouting?: boolean
	readonly learnedRankerArtifact?: LearnedCandidateRankerArtifact | null
	readonly spanEmbedRetriever?: LearnedSpanRetriever | null
	readonly sharedRetrievalCache?: SharedRetrievalCache | null
	readonly corruptionLogits?: readonly (readonly number[])[] | null
	readonly corruptionClasses?: readonly string[]
	readonly corruptionThreshold?: number
	readonly topK?: number
	readonly isPrivateOrBYODQuery?: boolean
	readonly onDiagnostic?: (diagnostic: LearnedRoutingDiagnostic) => void
	readonly telemetry?: LearnedRoutingTelemetry
}

/**
 * Structured output of {@link runLearnedCorrectionRouting}.
 *
 * @public
 */
export interface LearnedCorrectionRoutingOutcome {
	readonly invoked: boolean
	readonly corruptionVerdict: CorruptionRoutingVerdict | null
	readonly retrievedCandidates: readonly LearnedSpanRetrievalCandidate[]
	readonly rankerResult: LearnedRankerResult | null
	readonly adoptedCandidate: RankerCandidateInput | null
	readonly diagnostics: readonly LearnedRoutingDiagnostic[]
	readonly telemetry: LearnedRoutingTelemetry
}

/**
 * Component values checked by {@link violatesHardComponentInvariants}.
 *
 * @public
 */
export interface ComponentInvariantSubject {
	readonly houseNumber?: string | null
	readonly unit?: string | null
	readonly unitMatched?: boolean | null
	readonly street?: string | null
	readonly directional?: string | null
}

/**
 * Violation description returned by {@link violatesHardComponentInvariants}.
 *
 * @public
 */
export interface HardComponentViolation {
	readonly violated: boolean
	readonly reason:
		| "house_number_override"
		| "unit_override"
		| "base_hit_cannot_verify_unit"
		| "opposite_directional_override"
		| null
}

const DEFAULT_CORRUPTION_THRESHOLD = 0.5
const DEFAULT_RETRIEVAL_TOP_K = 8

function normalizeHouseNumberToken(value: string | null | undefined): string | null {
	if (value == null) return null

	const cleaned = value.trim().toLowerCase().replaceAll(/\s+/gu, "")

	return cleaned.length ? cleaned : null
}

function normalizeUnitToken(value: string | null | undefined): string | null {
	if (value == null) return null

	const cleaned = value
		.trim()
		.toLowerCase()
		.replace(/^(?:apt|apartment|suite|ste|unit|lot|fl|floor|rm|room|bldg|building|#)\.?\s*/u, "")
		.replaceAll(/\s+/gu, "")

	return cleaned.length ? cleaned : null
}

function extractCanonicalDirectional(streetOrDir: string | null | undefined): string | null {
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
 * Checks whether adopting `candidate` for `query` would violate hard address-component invariants.
 *
 * Learned scores (GBDT ranker or embedding similarity) can never override a caller-stated house number,
 * unit, or explicit opposite directional, and a base-building hit can never verify a missing unit.
 *
 * @public
 */
export function violatesHardComponentInvariants(
	query: ComponentInvariantSubject,
	candidate: ComponentInvariantSubject
): HardComponentViolation {
	const queryHN = normalizeHouseNumberToken(query.houseNumber)
	const candHN = normalizeHouseNumberToken(candidate.houseNumber)

	if (queryHN != null && candHN != null && queryHN !== candHN) {
		return { violated: true, reason: "house_number_override" }
	}

	const queryUnit = normalizeUnitToken(query.unit)
	const candUnit = normalizeUnitToken(candidate.unit)

	if (queryUnit != null) {
		if (candUnit != null && queryUnit !== candUnit) {
			return { violated: true, reason: "unit_override" }
		}

		if (candidate.unitMatched === false && candUnit == null) {
			return { violated: true, reason: "base_hit_cannot_verify_unit" }
		}
	}

	const queryDir = extractCanonicalDirectional(query.directional ?? query.street)
	const candDir = extractCanonicalDirectional(candidate.directional ?? candidate.street)

	if (queryDir != null && candDir != null && OPPOSITE_DIRECTIONALS.get(queryDir)?.has(candDir)) {
		return { violated: true, reason: "opposite_directional_override" }
	}

	return { violated: false, reason: null }
}

/**
 * Evaluates token-level `CORRUPTION` head logits to choose fallback retrieval.
 *
 * Keeps valid script, abbreviation, and alias attributes separate from error classes.
 * Sets `authorizesMutation: false` so corruption flags never mutate fields on their own.
 *
 * @public
 */
export function evaluateCorruptionRouting(
	corruptionLogits: readonly (readonly number[])[] | null | undefined,
	options: { classes?: readonly string[]; threshold?: number } = {}
): CorruptionRoutingVerdict {
	if (!corruptionLogits || !corruptionLogits.length) {
		return {
			invokeFallbackRetrieval: false,
			flaggedErrorClasses: [],
			validAttributes: [],
			maxErrorProbability: 0,
			authorizesMutation: false,
		}
	}

	const classes = options.classes ?? CORRUPTION_HEAD_CLASSES
	const threshold = options.threshold ?? DEFAULT_CORRUPTION_THRESHOLD
	const flaggedErrors = new Set<string>()
	const validAttributes = new Set<string>()
	let maxErrorProbability = 0

	for (const row of corruptionLogits) {
		if (!row.length) continue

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

			if (label != null && CORRUPTION_ERROR_SET.has(label) && p > maxErrorProbability) {
				maxErrorProbability = p
			}
		}

		const predictedLabel = classes[bestIdx]

		if (predictedLabel != null) {
			if (CORRUPTION_ERROR_SET.has(predictedLabel) && bestProb >= threshold) {
				flaggedErrors.add(predictedLabel)
			} else if (CORRUPTION_CLEAN_SET.has(predictedLabel)) {
				validAttributes.add(predictedLabel)
			}
		}
	}

	return {
		invokeFallbackRetrieval: flaggedErrors.size > 0,
		flaggedErrorClasses: [...flaggedErrors].toSorted(),
		validAttributes: [...validAttributes].toSorted(),
		maxErrorProbability,
		authorizesMutation: false,
	}
}

/**
 * Reports whether `result` and `tree` succeeded on the deterministic exact path.
 *
 * When true, learned routing executes zero GBDT, embedding, `RBQ1`, or `detail.db` calls.
 *
 * @public
 */
export function isExactDeterministicMatch(
	result: GeocodeResult,
	tree: AddressTree,
	corruptionVerdict?: CorruptionRoutingVerdict | null
): boolean {
	if (result.lat == null || result.lon == null) return false

	if (result.unfollowed_components?.length) return false

	if (corruptionVerdict?.invokeFallbackRetrieval) return false

	if (result.resolution_tier === "address_point") {
		const matched = result.matched_key

		if (matched?.streetMatch != null && matched.streetMatch !== "written") return false

		if (matched?.numberMatch != null && matched.numberMatch !== "written") return false

		for (const node of walkNodes(tree.roots)) {
			const apMeta = node.metadata?.["address_point"] as Record<string, unknown> | undefined

			if (!apMeta) continue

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
 * Reports whether a request or result involves private or BYOD data.
 *
 * Private and BYOD contexts stay isolated from shared caches, logs, and training sinks.
 *
 * @public
 */
export function isPrivateOrBYODContext(
	result: GeocodeResult,
	options: Pick<LearnedCorrectionRoutingOptions, "isPrivateOrBYODQuery"> = {},
	candidates?: readonly LearnedSpanRetrievalCandidate[]
): boolean {
	if (options.isPrivateOrBYODQuery === true) return true

	if (result.entity?.source?.startsWith("custom:")) return true

	if (result.coordinate_source?.source?.startsWith("custom:")) return true

	if (candidates?.some((cand) => cand.isBYOD === true)) return true

	return false
}

function buildRankerCandidatesFromResult(
	result: GeocodeResult,
	retrieved: readonly LearnedSpanRetrievalCandidate[]
): RankerCandidateInput[] {
	const out: RankerCandidateInput[] = []
	const byID = new Map<string, number>()

	for (const cand of result.candidates) {
		const id = cand.placeID ?? `${cand.tag}:${cand.name}:${cand.countryCode ?? ""}`

		byID.set(id, out.length)

		out.push({
			id,
			name: cand.name,
			placetype: cand.placetype,
			countryCode: cand.countryCode,
			baseScore: cand.score,
			exactMatch: cand.matchedAlias ? false : true,
			matchedAlias: cand.matchedAlias ?? false,
			outsideScope: cand.outsideScope ?? false,
		})
	}

	for (const hit of retrieved) {
		const existingIdx = byID.get(hit.id)

		if (existingIdx != null) {
			const existing = out[existingIdx]!

			out[existingIdx] = {
				...existing,
				embedCosine: hit.embedCosine,
				...(hit.postcode != null ? { postcode: hit.postcode } : {}),
				...(hit.population != null ? { population: hit.population } : {}),
			}
		} else {
			byID.set(hit.id, out.length)

			out.push({
				id: hit.id,
				name: hit.name,
				placetype: hit.placetype ?? null,
				countryCode: hit.countryCode ?? null,
				baseScore: null,
				postcode: hit.postcode ?? null,
				population: hit.population ?? null,
				embedCosine: hit.embedCosine,
				fuzzyMatch: true,
			})
		}
	}

	return out
}

function buildQuerySpanForRetrieval(result: GeocodeResult): string {
	return result.street?.trim() || result.locality?.trim() || result.input.trim()
}

function buildScopeKey(result: GeocodeResult): string {
	const cc = (result.countryCode ?? "ZZ").trim().toUpperCase()
	const pc = result.postcode?.trim().toUpperCase().replaceAll(/\s+/gu, "")

	if (pc) return `${cc}:pc:${pc}`

	const loc = result.locality?.trim().toLowerCase()

	if (loc) return `${cc}:loc:${loc}`

	return `${cc}:global`
}

async function retrieveSpanCandidates(
	result: GeocodeResult,
	options: LearnedCorrectionRoutingOptions,
	privateOrBYOD: boolean,
	telemetry: LearnedRoutingTelemetry,
	emit: (diagnostic: LearnedRoutingDiagnostic) => void
): Promise<LearnedSpanRetrievalCandidate[]> {
	const retriever = options.spanEmbedRetriever

	if (!retriever) return []

	const spanText = buildQuerySpanForRetrieval(result)
	const scopeKey = buildScopeKey(result)
	const cacheKey = `${scopeKey}|${spanText}`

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

	telemetry.spanEmbedCalls += 1
	const queryVec = await retriever.embedSpan(spanText)

	telemetry.rabitqBlobReads += 1
	const scopeBlob = await retriever.loadScopeBlob(scopeKey)

	if (!scopeBlob) return []

	const retrieved: LearnedSpanRetrievalCandidate[] = []

	try {
		const index = openRaBitQIndex(scopeBlob.bytes, scopeBlob.expectedBinding, scopeBlob.rotation)
		const topK = options.topK ?? DEFAULT_RETRIEVAL_TOP_K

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

		throw error
	}

	const hasBYODHit = isPrivateOrBYODContext(result, options, retrieved)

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

function hasLearnedRoutingCalls(telemetry: LearnedRoutingTelemetry): boolean {
	return (
		telemetry.gbdtRankerCalls > 0 ||
		telemetry.spanEmbedCalls > 0 ||
		telemetry.rabitqBlobReads > 0 ||
		telemetry.detailDBReads > 0
	)
}

/**
 * Creates a zero-initialized telemetry record for one learned-routing pass.
 */
export function createLearnedRoutingTelemetry(): LearnedRoutingTelemetry {
	return {
		exactPathShortCircuited: false,
		gbdtRankerCalls: 0,
		spanEmbedCalls: 0,
		rabitqBlobReads: 0,
		detailDBReads: 0,
		degradedFromRaBitQError: false,
		privacyBypassedSharedCache: false,
		hardInvariantBlocks: 0,
	}
}

const REQUEST_TELEMETRY_SCOPES = new WeakMap<
	LearnedRoutingTelemetry,
	{ readonly target: LearnedRoutingTelemetry; hasPriorPass: boolean }
>()

/**
 * Wraps `deps.learnedRoutingTelemetry` so every pass of one geocode request merges per-pass results.
 */
export function withScopedLearnedTelemetry<T extends LearnedDeps>(deps: T): T {
	if (!deps.learnedRoutingTelemetry) return deps

	const handle = createLearnedRoutingTelemetry()

	REQUEST_TELEMETRY_SCOPES.set(handle, { target: deps.learnedRoutingTelemetry, hasPriorPass: false })

	return { ...deps, learnedRoutingTelemetry: handle }
}

/**
 * Merges one geocode pass's telemetry into the request-level accumulator.
 *
 * `exactPathShortCircuited` stays `true` only when every pass short-circuited
 * and the accumulated request executed zero learned-routing calls.
 */
function mergeLearnedRoutingTelemetry(
	target: LearnedRoutingTelemetry,
	pass: LearnedRoutingTelemetry,
	hasPriorPass: boolean
): void {
	target.gbdtRankerCalls += pass.gbdtRankerCalls
	target.spanEmbedCalls += pass.spanEmbedCalls
	target.rabitqBlobReads += pass.rabitqBlobReads
	target.detailDBReads += pass.detailDBReads
	target.hardInvariantBlocks += pass.hardInvariantBlocks
	target.degradedFromRaBitQError ||= pass.degradedFromRaBitQError
	target.privacyBypassedSharedCache ||= pass.privacyBypassedSharedCache

	const zeroCallsAcrossRequest = !hasLearnedRoutingCalls(target)

	target.exactPathShortCircuited = hasPriorPass
		? target.exactPathShortCircuited && pass.exactPathShortCircuited && zeroCallsAcrossRequest
		: pass.exactPathShortCircuited && zeroCallsAcrossRequest
}

/**
 * Executes opt-in learned correction routing (`CORRUPTION`, `span-embed.mwn1` + `RBQ1`, GBDT).
 *
 * Returns with zero learned calls when all switches are `false` or exact matching succeeded.
 *
 * @public
 */
export async function runLearnedCorrectionRouting(
	result: GeocodeResult,
	tree: AddressTree,
	options: LearnedCorrectionRoutingOptions = {}
): Promise<LearnedCorrectionRoutingOutcome> {
	const telemetry: LearnedRoutingTelemetry = options.telemetry ?? createLearnedRoutingTelemetry()

	const diagnostics: LearnedRoutingDiagnostic[] = []

	const emit = (diagnostic: LearnedRoutingDiagnostic): void => {
		diagnostics.push(diagnostic)
		options.onDiagnostic?.(diagnostic)
	}

	const anyEnabled =
		options.learnedRanker === true || options.neuralSpanRetrieval === true || options.corruptionHeadRouting === true

	if (!anyEnabled) {
		return {
			invoked: false,
			corruptionVerdict: null,
			retrievedCandidates: [],
			rankerResult: null,
			adoptedCandidate: null,
			diagnostics,
			telemetry,
		}
	}

	const corruptionVerdict =
		options.corruptionHeadRouting === true
			? evaluateCorruptionRouting(options.corruptionLogits, {
					...(options.corruptionClasses ? { classes: options.corruptionClasses } : {}),
					...(options.corruptionThreshold != null ? { threshold: options.corruptionThreshold } : {}),
				})
			: null

	if (corruptionVerdict?.invokeFallbackRetrieval) {
		emit({
			code: "corruption_head_routed",
			message: `CORRUPTION head flagged ${corruptionVerdict.flaggedErrorClasses.join(", ")} for fallback retrieval selection.`,
		})
	}

	// Invariant 1: zero extra learned calls on deterministic exact matches.
	if (isExactDeterministicMatch(result, tree, corruptionVerdict)) {
		// Report exact-path short-circuit only when the request has made zero learned calls.
		telemetry.exactPathShortCircuited = !hasLearnedRoutingCalls(telemetry)

		emit({
			code: "exact_path_skipped",
			message: "Deterministic exact match succeeded; skipped GBDT ranker, span-embed, and RBQ1 retrieval.",
		})

		return {
			invoked: false,
			corruptionVerdict,
			retrievedCandidates: [],
			rankerResult: null,
			adoptedCandidate: null,
			diagnostics,
			telemetry,
		}
	}

	telemetry.exactPathShortCircuited = false

	const privateOrBYOD = isPrivateOrBYODContext(result, options)

	const shouldRunRetrieval =
		options.neuralSpanRetrieval === true &&
		options.spanEmbedRetriever != null &&
		(options.corruptionHeadRouting !== true ||
			corruptionVerdict == null ||
			corruptionVerdict.invokeFallbackRetrieval ||
			result.lat == null)

	const retrievedCandidates = shouldRunRetrieval
		? await retrieveSpanCandidates(result, options, privateOrBYOD, telemetry, emit)
		: []

	// Enforce Invariant 2 (hard component invariants) before ranking or adopting any retrieved candidate.
	const querySubject: ComponentInvariantSubject = {
		houseNumber: result.house_number ?? result.components.house_number ?? null,
		unit: result.unit ?? result.components.unit ?? null,
		street: result.street ?? result.components.street ?? null,
	}

	const admissibleRetrieved: LearnedSpanRetrievalCandidate[] = []

	for (const cand of retrievedCandidates) {
		const check = violatesHardComponentInvariants(querySubject, {
			houseNumber: cand.houseNumber,
			unit: cand.unit,
			unitMatched: cand.unitMatched,
			street: cand.name,
			directional: cand.directional,
		})

		if (check.violated) {
			telemetry.hardInvariantBlocks += 1

			emit({
				code: "hard_component_invariant_blocked",
				message: `Blocked learned candidate "${cand.id}" due to hard component invariant: ${check.reason}.`,
			})

			continue
		}

		admissibleRetrieved.push(cand)
	}

	let rankerResult: LearnedRankerResult | null = null
	let adoptedCandidate: RankerCandidateInput | null = null

	if (options.learnedRanker === true && options.learnedRankerArtifact != null) {
		const rankerCandidates = buildRankerCandidatesFromResult(result, admissibleRetrieved)

		if (rankerCandidates.length) {
			const queryCtx: RankerQueryContext = {
				text: buildQuerySpanForRetrieval(result),
				countryScope: result.countryCode,
				postcode: result.postcode,
				regionQualifier: result.region,
				isStreet: Boolean(result.street),
			}

			telemetry.gbdtRankerCalls += 1
			rankerResult = rankCandidatesWithGBDT(options.learnedRankerArtifact, queryCtx, rankerCandidates)

			emit({
				code: "ranker_applied",
				message: `GBDT ranker emitted ${rankerResult.action} (cal=${rankerResult.calibratedConfidence.toFixed(4)}).`,
			})

			if (!rankerResult.abstained && rankerResult.winner != null) {
				const winnerInput = rankerCandidates[rankerResult.winner.index]!
				const matchedRetrieved = admissibleRetrieved.find((cand) => cand.id === winnerInput.id)

				const winnerCheck = violatesHardComponentInvariants(querySubject, {
					houseNumber: matchedRetrieved?.houseNumber,
					unit: matchedRetrieved?.unit,
					unitMatched: matchedRetrieved?.unitMatched,
					street: winnerInput.name,
					directional: matchedRetrieved?.directional,
				})

				if (winnerCheck.violated) {
					telemetry.hardInvariantBlocks += 1

					emit({
						code: "hard_component_invariant_blocked",
						message: `Blocked GBDT winner "${winnerInput.id}" due to hard component invariant: ${winnerCheck.reason}.`,
					})
				} else {
					adoptedCandidate = winnerInput
					applyLearnedCandidateOrderingToResult(result, rankerResult, admissibleRetrieved)
				}
			}
		}
	}

	return {
		invoked: true,
		corruptionVerdict,
		retrievedCandidates: admissibleRetrieved,
		rankerResult,
		adoptedCandidate,
		diagnostics,
		telemetry,
	}
}

/**
 * Optional learned-routing handles and telemetry accepted by `GeocodeDeps`.
 */
export interface LearnedDeps {
	/**
	 * Preloaded calibrated GBDT ranker artifact used when `learnedRanker: true`.
	 */
	learnedRankerArtifact?: LearnedCandidateRankerArtifact | null
	/**
	 * Preloaded multi-handle `span-embed.mwn1` + `RBQ1` retriever used when opted in.
	 */
	spanEmbedRetriever?: LearnedSpanRetriever | null
	/**
	 * Optional shared retrieval cache (automatically bypassed for private and BYOD contexts).
	 */
	sharedRetrievalCache?: SharedRetrievalCache | null
	/**
	 * Optional per-token `CORRUPTION` head logits when `corruptionHeadRouting: true`.
	 */
	corruptionLogits?: readonly (readonly number[])[] | null
	/**
	 * Marks a query as private or BYOD so it never enters shared caches, logs, or training sinks.
	 */
	isPrivateOrBYODQuery?: boolean
	/**
	 * Optional diagnostic callback for opt-in learned routing degradation warnings and telemetry.
	 */
	onLearnedRoutingDiagnostic?: (diagnostic: LearnedRoutingDiagnostic) => void
	/**
	 * Optional counter object tracking learned routing calls for zero-overhead verification.
	 */
	learnedRoutingTelemetry?: LearnedRoutingTelemetry
}

/**
 * Runs opt-in learned correction routing for `geocodeAddressOnce` when any learned switch is enabled.
 */
export async function applyOptInLearnedCorrection(
	result: GeocodeResult,
	resolved: AddressTree,
	switches: { learnedRanker: boolean; neuralSpanRetrieval: boolean; corruptionHeadRouting: boolean },
	deps: LearnedDeps
): Promise<LearnedRankerAction | null> {
	if (!switches.learnedRanker && !switches.neuralSpanRetrieval && !switches.corruptionHeadRouting) {
		return null
	}

	const routing = await runLearnedCorrectionRouting(result, resolved, {
		learnedRanker: switches.learnedRanker,
		neuralSpanRetrieval: switches.neuralSpanRetrieval,
		corruptionHeadRouting: switches.corruptionHeadRouting,
		...(deps.learnedRankerArtifact != null ? { learnedRankerArtifact: deps.learnedRankerArtifact } : {}),
		...(deps.spanEmbedRetriever != null ? { spanEmbedRetriever: deps.spanEmbedRetriever } : {}),
		...(deps.sharedRetrievalCache != null ? { sharedRetrievalCache: deps.sharedRetrievalCache } : {}),
		...(deps.corruptionLogits != null ? { corruptionLogits: deps.corruptionLogits } : {}),
		...(deps.isPrivateOrBYODQuery === true ? { isPrivateOrBYODQuery: true } : {}),
		...(deps.onLearnedRoutingDiagnostic ? { onDiagnostic: deps.onLearnedRoutingDiagnostic } : {}),
		...(deps.learnedRoutingTelemetry ? { telemetry: deps.learnedRoutingTelemetry } : {}),
	})

	return routing.rankerResult?.action ?? null
}

/**
 * Downgrades `standardized.action` from `FIX` to `CONFIRM` after a `CONFIRM` ranker verdict.
 */
export function applyLearnedStandardizationCap(result: GeocodeResult, rankerAction: LearnedRankerAction | null): void {
	if (rankerAction === LearnedRankerAction.Confirm && result.standardized?.action === StandardizationAction.Fix) {
		result.standardized.action = StandardizationAction.Confirm
	}
}

/**
 * Runs opt-in learned correction, attaches standardized output, and caps `FIX` on `CONFIRM`.
 */
export async function finalizeLearned(
	result: GeocodeResult,
	resolved: AddressTree,
	switches: {
		readonly learnedRanker: boolean
		readonly neuralSpanRetrieval: boolean
		readonly corruptionHeadRouting: boolean
		readonly allowOSMStandardization: boolean
	},
	deps: LearnedDeps & Parameters<typeof attachStandardizedProjection>[2]
): Promise<void> {
	const scope = deps.learnedRoutingTelemetry ? REQUEST_TELEMETRY_SCOPES.get(deps.learnedRoutingTelemetry) : undefined
	const passTelemetry = scope ? createLearnedRoutingTelemetry() : undefined

	const learnedRankerAction = await applyOptInLearnedCorrection(
		result,
		resolved,
		switches,
		passTelemetry ? { ...deps, learnedRoutingTelemetry: passTelemetry } : deps
	)

	if (scope && passTelemetry) {
		mergeLearnedRoutingTelemetry(scope.target, passTelemetry, scope.hasPriorPass)
		scope.hasPriorPass = true
	}

	attachStandardizedProjection(result, resolved, { ...deps, allowOSMStandardization: switches.allowOSMStandardization })
	applyLearnedStandardizationCap(result, learnedRankerAction)
}

function applyLearnedCandidateOrderingToResult(
	result: GeocodeResult,
	rankerResult: LearnedRankerResult,
	admissibleRetrieved: readonly LearnedSpanRetrievalCandidate[]
): void {
	if (rankerResult.abstained || !rankerResult.winner) return

	const winnerID = rankerResult.winner.id

	const existingIdx = result.candidates.findIndex(
		(cand) => (cand.placeID ?? `${cand.tag}:${cand.name}:${cand.countryCode ?? ""}`) === winnerID
	)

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
