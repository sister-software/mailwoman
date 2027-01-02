// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Learned correction routing for `CORRUPTION`, `RBQ1` retrieval, and GBDT ranking.
 *
 * `learnedRanker` and `neuralSpanRetrieval` default to `true` for promoted Latin correction
 * (`DEFAULT_PROMOTED_CORRECTION_SCRIPTS`), while `corruptionHeadRouting` remains `false` (Decision 3A).
 * Enforces five runtime invariants:
 * 1. Zero exact-path overhead when deterministic exact matching succeeds.
 * 2. Component invariants reject house-number, unit, and opposite-directional overrides.
 * 3. `CORRUPTION` flags select fallback retrieval without authorizing rewrites.
 * 4. `RaBitQHeaderMismatchError` degrades to deterministic service with a warning.
 * 5. Private and BYOD data never enters shared caches, logs, or training sinks.
 */

import { type GeocodeResult, StandardizationAction } from "@mailwoman/core/geocode"
import { isODbLPlaceID, isODbLSyntheticPlaceID, type WorkBudgetTracker } from "@mailwoman/core/resolver"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import type {
	RaBitQExpectedBinding,
	RaBitQHeaderMismatchDetail,
	RaBitQRotation,
	RaBitQSearchHit,
} from "@mailwoman/neural/rabitq"
import {
	LearnedRankerAction,
	rankCandidatesWithGBDT,
	type LearnedCandidateRankerArtifact,
	type LearnedRankerResult,
	type RankerAddressScript,
	type RankerCandidateInput,
} from "@mailwoman/resolver/ranking/learned-ranker"
import {
	classifyGeographicSpanScript,
	classifyMixedScriptProfile,
	evaluateCorrectionFixAuthorization,
	type CorrectionFixAuthorizationReason,
	type MixedScriptProfileResult,
} from "@mailwoman/resolver/ranking/learned-ranker/script"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

import {
	checkExactDeterministicMatch,
	createSkippedRoutingOutcome,
	extractCanonicalDirectional,
	hasLearnedRoutingCalls,
	mergeLearnedRoutingTelemetry,
	normalizeHouseNumberToken,
	normalizeUnitToken,
	OPPOSITE_DIRECTIONALS,
	resolveEffectiveAllowedScripts,
	retrieveSpanCandidates,
	scoreCorruptionRoutingLogits,
	sourceMapForRankerCandidates,
} from "#geocode/correction/learned-routing/helpers"
import { recordExplicitRankerVeto, tryAtomicallyAdoptAdminWinner } from "#geocode/correction/learned-routing/promotion"
import {
	buildQuerySpanForRetrieval,
	buildRankerInputFromResult,
	hasPremiseRankerCandidates,
} from "#geocode/correction/learned-routing/ranker-input"
import { attachStandardizedProjection } from "#geocode/result/standardized"
import type { StandardizedRankerDecision } from "#geocode/result/standardized/suggestions"

/**
 * Result of inspecting the parser's `CORRUPTION` head logits for routing.
 *
 * `available` is `false` when logits were omitted or empty so missing logits
 * never suppress fallback retrieval.
 * `authorizesMutation` stays `false` because corruption flags never mutate fields.
 *
 * @public
 */
export interface CorruptionRoutingVerdict {
	readonly available: boolean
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
	readonly parentID?: string | null
	readonly placetype?: string | null
	readonly lat?: number | null
	readonly lon?: number | null
	readonly h3Cell?: string | null
	readonly spatialContext?: Readonly<Record<string, number>>
	readonly postcode?: string | null
	readonly population?: number | null
	readonly houseNumber?: string | null
	readonly unit?: string | null
	readonly unitMatched?: boolean | null
	readonly directional?: string | null
	readonly source?: string | null
	readonly isDisputedCoordinate?: boolean | null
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
	 * Optional static index version/hash identifier bound into shared retrieval cache keys.
	 */
	readonly indexVersion?: string
	/**
	 * Optional per-scope index version/hash identifier bound into shared retrieval cache keys.
	 */
	scopeIndexVersion?(scopeKey: string): string | null
	/**
	 * Encodes `text` with an isolated `span-embed.mwn1` engine handle.
	 */
	embedSpan(text: string): Promise<Float32Array>
	/**
	 * Optional remote or pre-indexed search entrypoint, such as `GAZETTEER.searchSpanIndex`
	 * over Worker service-binding RPC.
	 *
	 * When present, retrieval queries `searchScope` directly instead of loading
	 * raw `RBQ1` bytes into the caller isolate.
	 */
	searchScope?(
		scopeKey: string,
		queryVector: Float32Array,
		topK: number
	): Promise<readonly LearnedSpanRetrievalCandidate[]>
	/**
	 * Loads the scoped `RBQ1` blob and record resolver for `scopeKey`, or `null` when absent.
	 */
	loadScopeBlob(scopeKey: string): Promise<{
		readonly bytes: Uint8Array
		readonly expectedBinding: RaBitQExpectedBinding
		readonly rotation: RaBitQRotation
		readonly resolveHit: (hit: RaBitQSearchHit) => LearnedSpanRetrievalCandidate | null
		readonly fromCache?: boolean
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
		| "script_not_allowed"
		| "fix_restricted_to_confirm"
		| "rabitq_header_mismatch"
		| "rabitq_format_error"
		| "hard_component_invariant_blocked"
		| "privacy_cache_bypassed"
		| "corruption_head_routed"
		| "ranker_applied"
		| "work_budget_exhausted"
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
	constrainedDecodeCalls?: number
	rankerVetoCalls?: number
	rankerVetoed?: boolean
	rankerVetoReason?: string | null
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
	readonly cachedViterbiDecodeState?: CachedViterbiDecodeState | null
	readonly corruptionLogits?: readonly (readonly number[])[] | null
	readonly corruptionClasses?: readonly string[]
	readonly corruptionThreshold?: number
	readonly topK?: number
	readonly allowedScripts?: readonly RankerAddressScript[] | null
	readonly allowConfirmSuggestions?: boolean
	readonly confirmRetrievalScripts?: readonly RankerAddressScript[] | null
	readonly hasInstalledAddressRegister?: boolean | null
	readonly excludeOSMSources?: boolean
	readonly isPrivateOrBYODQuery?: boolean
	readonly onDiagnostic?: (diagnostic: LearnedRoutingDiagnostic) => void
	readonly telemetry?: LearnedRoutingTelemetry
	readonly budget?: WorkBudgetTracker
}

/**
 * Structured output of {@link runLearnedCorrectionRouting}.
 *
 * @public
 */
export interface LearnedCorrectionRoutingOutcome {
	readonly invoked: boolean
	readonly scriptBlocked: boolean
	readonly fixAuthorized: boolean
	readonly fixAuthorizationReason: CorrectionFixAuthorizationReason | null
	readonly confirmRetrievalAllowed: boolean
	readonly detectedScript: RankerAddressScript | null
	readonly mixedScriptProfile: MixedScriptProfileResult | null
	readonly corruptionVerdict: CorruptionRoutingVerdict | null
	readonly retrievedCandidates: readonly LearnedSpanRetrievalCandidate[]
	readonly rankerCandidates: readonly RankerCandidateInput[]
	readonly rankerResult: LearnedRankerResult | null
	readonly adoptedCandidate: RankerCandidateInput | null
	readonly winnerBlocked?: boolean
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

/**
 * Scripts promoted to default-on learned correction after `v3.1/confirm.jsonl`.
 *
 * Non-Latin scripts stay deterministic unless `allowedScripts` or the ranker artifact permits them.
 *
 * @public
 */
export const DEFAULT_PROMOTED_CORRECTION_SCRIPTS: readonly RankerAddressScript[] = ["Latin"]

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
	return scoreCorruptionRoutingLogits(corruptionLogits, options)
}

/**
 * Reports whether `result` and `tree` succeeded on the deterministic exact path.
 *
 * When true, learned routing executes zero GBDT, embedding, `RBQ1`, or `detail.db` calls.
 * Deterministic exact matches always short-circuit before consulting the corruption head.
 *
 * @public
 */
export function isExactDeterministicMatch(
	result: GeocodeResult,
	tree: AddressTree,
	_corruptionVerdict?: CorruptionRoutingVerdict | null
): boolean {
	return checkExactDeterministicMatch(result, tree)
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
		constrainedDecodeCalls: 0,
		rankerVetoCalls: 0,
		rankerVetoed: false,
		rankerVetoReason: null,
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

	const skippedOutcome = (params: {
		scriptBlocked: boolean
		fixAuthorized: boolean
		fixAuthorizationReason: CorrectionFixAuthorizationReason | null
		confirmRetrievalAllowed: boolean
		detectedScript: RankerAddressScript | null
		mixedScriptProfile: MixedScriptProfileResult | null
		corruptionVerdict: CorruptionRoutingVerdict | null
	}): LearnedCorrectionRoutingOutcome => createSkippedRoutingOutcome({ ...params, diagnostics, telemetry })

	const hasActiveRanker = options.learnedRanker === true && options.learnedRankerArtifact != null
	const hasActiveRetrieval = options.neuralSpanRetrieval === true && options.spanEmbedRetriever != null
	const hasActiveCorruption = options.corruptionHeadRouting === true && Boolean(options.corruptionLogits?.length)

	if (!hasActiveRanker && !hasActiveRetrieval && !hasActiveCorruption) {
		return skippedOutcome({
			scriptBlocked: false,
			fixAuthorized: false,
			fixAuthorizationReason: null,
			confirmRetrievalAllowed: false,
			detectedScript: null,
			mixedScriptProfile: null,
			corruptionVerdict: null,
		})
	}

	const fallbackText = result.input || buildQuerySpanForRetrieval(result)

	const scriptClassification = classifyGeographicSpanScript({
		components: result.components,
		street: result.street,
		locality: result.locality,
		dependent_locality: result.dependent_locality,
		region: result.region,
		countryCode: result.countryCode,
		fallbackText,
	})

	const detectedScript = scriptClassification.script

	// Invariant 1: deterministic exact matches skip all learned work before script or corruption routing.
	if (isExactDeterministicMatch(result, tree)) {
		// Report exact-path short-circuit only when the request has made zero learned calls.
		telemetry.exactPathShortCircuited = !hasLearnedRoutingCalls(telemetry)

		emit({
			code: "exact_path_skipped",
			message: "Deterministic exact match succeeded; skipped GBDT ranker, span-embed, and RBQ1 retrieval.",
		})

		return skippedOutcome({
			scriptBlocked: false,
			fixAuthorized: false,
			fixAuthorizationReason: null,
			confirmRetrievalAllowed: false,
			detectedScript,
			mixedScriptProfile: null,
			corruptionVerdict: null,
		})
	}

	const mixedScriptProfile = classifyMixedScriptProfile(fallbackText)

	const allowedScripts = resolveEffectiveAllowedScripts(
		options.allowedScripts,
		options.learnedRankerArtifact?.allowedScripts
	)

	const fixPolicy = evaluateCorrectionFixAuthorization({
		tier: result.resolution_tier,
		countryCode: result.countryCode,
		inputScript: detectedScript,
		allowedScripts,
		hasInstalledAddressRegister: options.hasInstalledAddressRegister,
	})

	const confirmAllowedScripts =
		options.confirmRetrievalScripts != null ? new Set<RankerAddressScript>(options.confirmRetrievalScripts) : null

	const confirmRetrievalAllowed =
		options.allowConfirmSuggestions !== false &&
		(confirmAllowedScripts == null || confirmAllowedScripts.has(detectedScript))

	if (!fixPolicy.allowFix && !confirmRetrievalAllowed) {
		emit({
			code: "script_not_allowed",
			message: `Detected geographic script "${detectedScript}" is outside allowedScripts and confirm retrieval is disabled; staying deterministic.`,
		})

		return skippedOutcome({
			scriptBlocked: true,
			fixAuthorized: false,
			fixAuthorizationReason: fixPolicy.reason,
			confirmRetrievalAllowed: false,
			detectedScript,
			mixedScriptProfile,
			corruptionVerdict: null,
		})
	}

	if (!fixPolicy.allowFix) {
		emit({
			code: "fix_restricted_to_confirm",
			message: `Automatic FIX is disabled for (${result.resolution_tier ?? "unknown"}, ${result.countryCode ?? "unknown"}, ${detectedScript}) [${fixPolicy.reason}]; running non-mutating CONFIRM retrieval only.`,
		})
	}

	const evaluatedCorruption =
		options.corruptionHeadRouting === true
			? evaluateCorruptionRouting(options.corruptionLogits, {
					...(options.corruptionClasses ? { classes: options.corruptionClasses } : {}),
					...(options.corruptionThreshold != null ? { threshold: options.corruptionThreshold } : {}),
				})
			: null

	// Treat missing or empty `corruptionLogits` as unavailable so retrieval is never suppressed by absence.
	const corruptionVerdict = evaluatedCorruption?.available ? evaluatedCorruption : null

	if (corruptionVerdict?.invokeFallbackRetrieval) {
		emit({
			code: "corruption_head_routed",
			message: `CORRUPTION head flagged ${corruptionVerdict.flaggedErrorClasses.join(", ")} for fallback retrieval selection.`,
		})
	}

	telemetry.exactPathShortCircuited = false

	if (options.budget && !options.budget.allowFallbackPass()) {
		emit({
			code: "work_budget_exhausted",
			message: "Work budget exhausted before learned routing pass; staying strictly deterministic.",
		})

		return skippedOutcome({
			scriptBlocked: false,
			fixAuthorized: fixPolicy.allowFix,
			fixAuthorizationReason: fixPolicy.reason,
			confirmRetrievalAllowed,
			detectedScript,
			mixedScriptProfile,
			corruptionVerdict,
		})
	}

	const privateOrBYOD = isPrivateOrBYODContext(result, options)

	const shouldRunRetrieval =
		options.neuralSpanRetrieval === true &&
		options.spanEmbedRetriever != null &&
		(options.corruptionHeadRouting !== true ||
			corruptionVerdict == null ||
			!corruptionVerdict.available ||
			corruptionVerdict.invokeFallbackRetrieval ||
			result.lat == null)

	const retrievedCandidates = shouldRunRetrieval
		? await retrieveSpanCandidates(result, options, privateOrBYOD, telemetry, emit, isPrivateOrBYODContext)
		: []

	// Enforce Invariant 2 (hard component invariants) before ranking or adopting any retrieved candidate.
	const querySubject: ComponentInvariantSubject = {
		houseNumber: result.house_number ?? result.components.house_number ?? null,
		unit: result.unit ?? result.components.unit ?? null,
		street: result.street ?? result.components.street ?? null,
	}

	const admissibleRetrieved: LearnedSpanRetrievalCandidate[] = []

	for (const cand of retrievedCandidates) {
		if (options.excludeOSMSources === true && (isODbLPlaceID(cand.id) || isODbLSyntheticPlaceID(cand.recordID))) {
			continue
		}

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
	let winnerBlocked = false
	let rankerCandidates: RankerCandidateInput[] = []

	if (options.learnedRanker === true && options.learnedRankerArtifact != null) {
		// Preserve schema v4 `detectRankerScript` feature extraction parity with `correction-ranker-v6.json`.
		const built = buildRankerInputFromResult(result, admissibleRetrieved, {
			tree,
			cachedViterbiDecodeState: options.cachedViterbiDecodeState,
			...(options.excludeOSMSources === true ? { excludeOSMSources: true } : {}),
			telemetry,
		})

		rankerCandidates = built.candidates

		if (built.shouldConsultRanker) {
			telemetry.gbdtRankerCalls += 1

			const effectiveArtifact: LearnedCandidateRankerArtifact = fixPolicy.allowFix
				? options.learnedRankerArtifact
				: { ...options.learnedRankerArtifact, allowFix: false }

			rankerResult = rankCandidatesWithGBDT(effectiveArtifact, built.query, rankerCandidates)

			emit({
				code: "ranker_applied",
				message: `GBDT ranker emitted ${rankerResult.action} (reason=${rankerResult.decisionReason}, cal=${rankerResult.calibratedConfidence.toFixed(4)}).`,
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
					winnerBlocked = true

					emit({
						code: "hard_component_invariant_blocked",
						message: `Blocked GBDT winner "${winnerInput.id}" due to hard component invariant: ${winnerCheck.reason}.`,
					})
				} else if (fixPolicy.allowFix && rankerResult.action === LearnedRankerAction.Fix) {
					const topCandidate = result.candidates[0]

					const topCandidateID = topCandidate
						? (topCandidate.placeID ?? `${topCandidate.tag}:${topCandidate.name}:${topCandidate.countryCode ?? ""}`)
						: null

					if (topCandidateID === rankerResult.winner.id) {
						adoptedCandidate = winnerInput
					} else if (
						tryAtomicallyAdoptAdminWinner(result, winnerInput, rankerResult, admissibleRetrieved, options.budget)
					) {
						adoptedCandidate = winnerInput
					}
				}
			}
		}
	}

	return {
		invoked: true,
		scriptBlocked: false,
		fixAuthorized: fixPolicy.allowFix,
		fixAuthorizationReason: fixPolicy.reason,
		confirmRetrievalAllowed,
		detectedScript,
		mixedScriptProfile,
		corruptionVerdict,
		retrievedCandidates: admissibleRetrieved,
		rankerCandidates,
		rankerResult,
		adoptedCandidate,
		...(winnerBlocked ? { winnerBlocked: true } : {}),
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
	 * Optional top-K candidate count requested from `spanEmbedRetriever`
	 * when `neuralSpanRetrieval` is enabled.
	 */
	retrievalTopK?: number
	/**
	 * Optional shared retrieval cache (automatically bypassed for private and BYOD contexts).
	 */
	sharedRetrievalCache?: SharedRetrievalCache | null
	/**
	 * Lightweight read-only handle to the parse's cached Viterbi objective and unconstrained score.
	 */
	cachedViterbiDecodeState?: CachedViterbiDecodeState | null
	/**
	 * Optional per-token `CORRUPTION` head logits when `corruptionHeadRouting: true`.
	 */
	corruptionLogits?: readonly (readonly number[])[] | null
	/**
	 * Optional script allowlist restricting automatic `FIX` promotion.
	 *
	 * Defaults to {@link DEFAULT_PROMOTED_CORRECTION_SCRIPTS} when no allowlist is set.
	 * Pass `null` to leave script selection to the loaded ranker artifact.
	 */
	allowedScripts?: readonly RankerAddressScript[] | null
	/**
	 * Controls non-mutating `CONFIRM` and `ABSTAIN` retrieval independently from
	 * automatic `FIX` authorization.
	 *
	 * Defaults to `true` when learned switches are enabled.
	 */
	allowConfirmSuggestions?: boolean
	/**
	 * Optional script allowlist restricting non-mutating `CONFIRM` retrieval.
	 *
	 * Defaults to `null`, allowing non-mutating suggestions across all scripts
	 * when `allowConfirmSuggestions` isn't `false`.
	 */
	confirmRetrievalScripts?: readonly RankerAddressScript[] | null
	/**
	 * Optional hint stating whether a permissive address register is installed for the resolved country.
	 */
	hasInstalledAddressRegister?: boolean | null
	/**
	 * Excludes ODbL-origin candidates from learned retrieval and ranker inputs.
	 */
	excludeOSMSources?: boolean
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
	/**
	 * Optional deterministic per-request work budget limiting learned fallback passes.
	 */
	budget?: WorkBudgetTracker
}

interface AppliedLearnedRouting {
	readonly rankerDecision: StandardizedRankerDecision | null
	readonly exactPathShortCircuited: boolean
	readonly scriptBlocked: boolean
	readonly fixAuthorized: boolean | null
	readonly detectedScript: RankerAddressScript | null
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
	const applied = await runAppliedOptInLearnedCorrection(result, resolved, switches, deps)

	return applied.rankerDecision?.result.action ?? null
}

async function runAppliedOptInLearnedCorrection(
	result: GeocodeResult,
	resolved: AddressTree,
	switches: { learnedRanker: boolean; neuralSpanRetrieval: boolean; corruptionHeadRouting: boolean },
	deps: LearnedDeps
): Promise<AppliedLearnedRouting> {
	if (!switches.learnedRanker && !switches.neuralSpanRetrieval && !switches.corruptionHeadRouting) {
		return {
			rankerDecision: null,
			exactPathShortCircuited: false,
			scriptBlocked: false,
			fixAuthorized: null,
			detectedScript: null,
		}
	}

	const effectiveAllowedScripts =
		deps.allowedScripts === null
			? null
			: deps.allowedScripts != null
				? deps.allowedScripts
				: deps.learnedRankerArtifact?.allowedScripts != null
					? undefined
					: DEFAULT_PROMOTED_CORRECTION_SCRIPTS

	const routing = await runLearnedCorrectionRouting(result, resolved, {
		learnedRanker: switches.learnedRanker,
		neuralSpanRetrieval: switches.neuralSpanRetrieval,
		corruptionHeadRouting: switches.corruptionHeadRouting,
		...(deps.learnedRankerArtifact != null ? { learnedRankerArtifact: deps.learnedRankerArtifact } : {}),
		...(deps.spanEmbedRetriever != null ? { spanEmbedRetriever: deps.spanEmbedRetriever } : {}),
		...(deps.retrievalTopK != null ? { topK: deps.retrievalTopK } : {}),
		...(deps.sharedRetrievalCache != null ? { sharedRetrievalCache: deps.sharedRetrievalCache } : {}),
		...(deps.cachedViterbiDecodeState != null ? { cachedViterbiDecodeState: deps.cachedViterbiDecodeState } : {}),
		...(deps.corruptionLogits != null ? { corruptionLogits: deps.corruptionLogits } : {}),
		...(effectiveAllowedScripts === null || Array.isArray(effectiveAllowedScripts)
			? { allowedScripts: effectiveAllowedScripts }
			: {}),
		...(deps.allowConfirmSuggestions != null ? { allowConfirmSuggestions: deps.allowConfirmSuggestions } : {}),
		...(deps.confirmRetrievalScripts === null || Array.isArray(deps.confirmRetrievalScripts)
			? { confirmRetrievalScripts: deps.confirmRetrievalScripts }
			: {}),
		...(deps.hasInstalledAddressRegister != null
			? { hasInstalledAddressRegister: deps.hasInstalledAddressRegister }
			: {}),
		...(deps.excludeOSMSources === true ? { excludeOSMSources: true } : {}),
		...(deps.isPrivateOrBYODQuery === true ? { isPrivateOrBYODQuery: true } : {}),
		...(deps.onLearnedRoutingDiagnostic ? { onDiagnostic: deps.onLearnedRoutingDiagnostic } : {}),
		...(deps.learnedRoutingTelemetry ? { telemetry: deps.learnedRoutingTelemetry } : {}),
		...(deps.budget ? { budget: deps.budget } : {}),
	})

	const fixAuthorized = routing.invoked || routing.scriptBlocked ? routing.fixAuthorized : null

	if (routing.rankerResult == null) {
		return {
			rankerDecision: null,
			exactPathShortCircuited: routing.telemetry.exactPathShortCircuited,
			scriptBlocked: routing.scriptBlocked,
			fixAuthorized,
			detectedScript: routing.detectedScript,
		}
	}

	return {
		rankerDecision: {
			result: routing.rankerResult,
			candidates: routing.rankerCandidates,
			sourceByID: sourceMapForRankerCandidates(result, routing.retrievedCandidates),
			...(routing.winnerBlocked ? { winnerBlocked: true } : {}),
		},
		exactPathShortCircuited: false,
		scriptBlocked: false,
		fixAuthorized,
		detectedScript: routing.detectedScript,
	}
}

/**
 * Downgrades `standardized.action` from `FIX` to `CONFIRM` when the ranker refuses `FIX`
 * or when the backing coordinate is disputed across sources.
 */
export function applyLearnedStandardizationCap(result: GeocodeResult, rankerAction: LearnedRankerAction | null): void {
	const isDisputed = Boolean(result.disputed || result.rooftop?.disputed || result.standardized?.disputed)

	if (
		(isDisputed || rankerAction === LearnedRankerAction.Confirm || rankerAction === LearnedRankerAction.Abstain) &&
		result.standardized?.action === StandardizationAction.Fix
	) {
		result.standardized.action = StandardizationAction.Confirm
	}
}

/**
 * Runs opt-in learned correction, attaches standardized output, and enforces ranker veto power on `FIX`.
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
	const activeTelemetry = passTelemetry ?? deps.learnedRoutingTelemetry

	const applied = await runAppliedOptInLearnedCorrection(
		result,
		resolved,
		switches,
		passTelemetry ? { ...deps, learnedRoutingTelemetry: passTelemetry } : deps
	)

	let rankerDecision = applied.rankerDecision

	const fixDisallowedByPolicy = !applied.exactPathShortCircuited && applied.fixAuthorized === false

	const attachProjection = (extra?: { rankerDecision?: StandardizedRankerDecision; budgetTruncated?: boolean }) =>
		attachStandardizedProjection(result, resolved, {
			...deps,
			allowOSMStandardization: switches.allowOSMStandardization,
			...(fixDisallowedByPolicy ? { fixDisallowedByPolicy: true } : {}),
			...extra,
		})

	attachProjection(rankerDecision != null ? { rankerDecision } : undefined)

	if (rankerDecision != null && result.standardized?.issues.some((issue) => issue.code === "vetoed_by_ranker")) {
		recordExplicitRankerVeto(result, rankerDecision, activeTelemetry)
	}

	// Consult the ranker when non-exact routing skipped it and standardization emitted `FIX`.
	// Preserve Invariant 1 on deterministic exact matches and honor `WorkBudget` before vetoing.
	const shouldRunVeto =
		result.standardized?.action === StandardizationAction.Fix &&
		rankerDecision == null &&
		!applied.exactPathShortCircuited &&
		!applied.scriptBlocked &&
		!deps.budget?.isTruncated() &&
		switches.learnedRanker &&
		deps.learnedRankerArtifact != null

	if (shouldRunVeto) {
		const preview = buildRankerInputFromResult(result, [], {
			tree: resolved,
			...(deps.excludeOSMSources === true ? { excludeOSMSources: true } : {}),
		})

		if (preview.shouldConsultRanker) {
			if (deps.budget && !deps.budget.allowFallbackPass()) {
				deps.onLearnedRoutingDiagnostic?.({
					code: "work_budget_exhausted",
					message: "Work budget exhausted before ranker veto pass; downgrading automatic FIX to CONFIRM.",
				})

				attachProjection({ budgetTruncated: true })
			} else {
				const vetoInput =
					deps.cachedViterbiDecodeState != null
						? buildRankerInputFromResult(result, [], {
								tree: resolved,
								cachedViterbiDecodeState: deps.cachedViterbiDecodeState,
								...(deps.excludeOSMSources === true ? { excludeOSMSources: true } : {}),
								...(activeTelemetry ? { telemetry: activeTelemetry } : {}),
							})
						: preview

				if (activeTelemetry) {
					activeTelemetry.gbdtRankerCalls += 1
					activeTelemetry.exactPathShortCircuited = false
				}

				const vetoArtifact: LearnedCandidateRankerArtifact = fixDisallowedByPolicy
					? { ...deps.learnedRankerArtifact!, allowFix: false }
					: deps.learnedRankerArtifact!

				const vetoRankerResult = rankCandidatesWithGBDT(vetoArtifact, vetoInput.query, vetoInput.candidates)

				rankerDecision = {
					result: vetoRankerResult,
					candidates: vetoInput.candidates,
					sourceByID: vetoInput.sourceByID,
				}

				if (vetoRankerResult.action !== LearnedRankerAction.Fix) {
					attachProjection({ rankerDecision })
					recordExplicitRankerVeto(result, rankerDecision, activeTelemetry)
				}
			}
		}
	}

	if (scope && passTelemetry) {
		mergeLearnedRoutingTelemetry(scope.target, passTelemetry, scope.hasPriorPass)

		if (passTelemetry.rankerVetoed) {
			scope.target.rankerVetoed = true
			scope.target.rankerVetoReason = passTelemetry.rankerVetoReason ?? scope.target.rankerVetoReason ?? null
		}

		scope.hasPriorPass = true
	}

	const effectiveRankerAction =
		rankerDecision != null &&
		(result.standardized?.basis !== "address_point" || hasPremiseRankerCandidates(rankerDecision.candidates))
			? rankerDecision.winnerBlocked
				? LearnedRankerAction.Confirm
				: rankerDecision.result.action
			: null

	applyLearnedStandardizationCap(result, effectiveRankerAction)
}
