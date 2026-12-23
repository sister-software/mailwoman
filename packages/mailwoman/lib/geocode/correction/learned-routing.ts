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

import { walkNodes, type AddressTree } from "@mailwoman/core/decoder"
import { type GeocodeResult, StandardizationAction } from "@mailwoman/core/geocode"
import type { WorkBudgetTracker } from "@mailwoman/core/resolver"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import {
	CORRUPTION_CLASS_NAMES,
	isCorruptionErrorClass,
	isCorruptionValidAttributeClass,
} from "@mailwoman/neural/mwn1/corruption"
import {
	createRaBitQRotation,
	type RaBitQBitDepth,
	type RaBitQExpectedBinding,
	type RaBitQHeaderMismatchDetail,
	type RaBitQRotation,
	type RaBitQSearchHit,
} from "@mailwoman/neural/rabitq"
import {
	detectRankerScript,
	LearnedRankerAction,
	rankCandidatesWithGBDT,
	type LearnedCandidateRankerArtifact,
	type LearnedRankerResult,
	type RankerAddressScript,
	type RankerCandidateInput,
	type RankerQueryContext,
} from "@mailwoman/resolver/ranking/learned-ranker"

import {
	applyLearnedCandidateOrderingToResult,
	attachConstrainedDecodeSignals,
	buildQuerySpanForRetrieval,
	buildRankerCandidatesFromResult,
	buildRankerQuerySpan,
	buildVetoRankerQuery,
	computeHasUnresolvedPremise,
	extractCanonicalDirectional,
	extractCountryFromScopeKey,
	hasLearnedRoutingCalls,
	hasPremiseRankerCandidates,
	mergeLearnedRoutingTelemetry,
	normalizeHouseNumberToken,
	normalizeUnitToken,
	OPPOSITE_DIRECTIONALS,
	resolveEffectiveAllowedScripts,
	retrieveSpanCandidates,
	shouldConsultRankerForResult,
	sourceMapForRankerCandidates,
} from "#geocode/correction/learned-routing/helpers"
import { attachStandardizedProjection } from "#geocode/result/standardized"
import type { StandardizedRankerDecision } from "#geocode/result/standardized/suggestions"

/**
 * Default maximum per-country `RBQ1` file size (`2 MiB`) enforced by {@link ScopedRBQ1IndexMap}.
 *
 * Keeps country-scoped retrieval compact on Workers and browsers instead of scanning a 27 MB global blob.
 *
 * @public
 */
export const DEFAULT_MAX_COUNTRY_RBQ1_BYTES = 2 * 1024 * 1024

/**
 * Manifest metadata for one per-country `int8` `RBQ1` file.
 *
 * @public
 */
export interface CountryRBQ1IndexEntry {
	readonly country: string
	readonly file: string
	readonly recordCount: number
	readonly blobByteLength: number
	readonly blobSHA256: string
	readonly bitDepth: RaBitQBitDepth
	readonly dim: number
	readonly encoderVersion: string
	readonly normalizerVersion: string
	readonly rotationSeed: string
	readonly rotationSeedHash: string
	readonly sourceSnapshotHash: string
}

/**
 * Directory manifest describing per-country `RBQ1` files (`<cc>.rbq1`).
 *
 * @public
 */
export interface CountryRBQ1DirectoryManifest {
	readonly schemaVersion: 1
	readonly createdAt: string
	readonly encoderVersion: string
	readonly encoderSHA256: string
	readonly normalizerVersion: string
	readonly bitDepth: RaBitQBitDepth
	readonly dim: number
	readonly maxRecordsPerCountry: number
	readonly totalCountries: number
	readonly totalRecords: number
	readonly maxBlobBytes: number
	readonly entries: Readonly<Record<string, CountryRBQ1IndexEntry>>
}

/**
 * Loader options for {@link ScopedRBQ1IndexMap}.
 *
 * Node callers pass a local file reader.
 * Workers and browsers fetch `<cc>.rbq1` files from R2 or Cache.
 *
 * @public
 */
export interface ScopedRBQ1IndexMapOptions {
	readonly manifest: CountryRBQ1DirectoryManifest
	readonly embedSpan: (text: string) => Promise<Float32Array>
	readonly loadCountryBlob: (country: string, entry: CountryRBQ1IndexEntry) => Promise<Uint8Array | null>
	readonly resolveHit: (country: string, hit: RaBitQSearchHit) => LearnedSpanRetrievalCandidate | null
	readonly maxBlobBytes?: number
}

interface LoadedCountryIndex {
	readonly bytes: Uint8Array
	readonly expectedBinding: RaBitQExpectedBinding
	readonly rotation: RaBitQRotation
	readonly resolveHit: (hit: RaBitQSearchHit) => LearnedSpanRetrievalCandidate | null
}

/**
 * Country-scoped `RBQ1` index map implementing {@link LearnedSpanRetriever}.
 *
 * Resolves a query scoped to country `CC` against only that country's `< 2 MiB` `RBQ1` file.
 * Returns `null` when no file covers the country so routing stays deterministic.
 *
 * @public
 */
export class ScopedRBQ1IndexMap implements LearnedSpanRetriever {
	readonly #manifest: CountryRBQ1DirectoryManifest
	readonly #embedSpan: (text: string) => Promise<Float32Array>
	readonly #loadCountryBlob: (country: string, entry: CountryRBQ1IndexEntry) => Promise<Uint8Array | null>
	readonly #resolveHit: (country: string, hit: RaBitQSearchHit) => LearnedSpanRetrievalCandidate | null
	readonly #maxBlobBytes: number
	readonly #loaded = new Map<string, LoadedCountryIndex | null>()

	constructor(options: ScopedRBQ1IndexMapOptions) {
		this.#manifest = options.manifest
		this.#embedSpan = options.embedSpan
		this.#loadCountryBlob = options.loadCountryBlob
		this.#resolveHit = options.resolveHit
		this.#maxBlobBytes = options.maxBlobBytes ?? DEFAULT_MAX_COUNTRY_RBQ1_BYTES
	}

	/**
	 * Lists the ISO 3166-1 alpha-2 country codes present in this per-country manifest.
	 */
	countries(): string[] {
		return Object.keys(this.#manifest.entries).toSorted()
	}

	/**
	 * Returns the manifest entry for `country`, or `null` when absent.
	 */
	countryEntry(country: string): CountryRBQ1IndexEntry | null {
		const cc = country.trim().toUpperCase()

		return this.#manifest.entries[cc] ?? null
	}

	/**
	 * Encodes `text` with the backing `span-embed.mwn1` handle.
	 */
	embedSpan(text: string): Promise<Float32Array> {
		return this.#embedSpan(text)
	}

	/**
	 * Loads the per-country `RBQ1` file matching `scopeKey`, or returns `null` when absent.
	 */
	async loadScopeBlob(scopeKey: string): Promise<LoadedCountryIndex | null> {
		const country = extractCountryFromScopeKey(scopeKey)

		if (!country) return null

		if (this.#loaded.has(country)) {
			return this.#loaded.get(country) ?? null
		}

		const entry = this.#manifest.entries[country]

		if (!entry || entry.blobByteLength > this.#maxBlobBytes) {
			this.#loaded.set(country, null)

			return null
		}

		const bytes = await this.#loadCountryBlob(country, entry)

		if (!bytes || bytes.byteLength > this.#maxBlobBytes) {
			this.#loaded.set(country, null)

			return null
		}

		const rotation = await createRaBitQRotation(entry.dim, entry.rotationSeed)

		const expectedBinding: RaBitQExpectedBinding = {
			encoderVersion: entry.encoderVersion,
			normalizerVersion: entry.normalizerVersion,
			rotationSeedHash: entry.rotationSeedHash,
			bitDepth: entry.bitDepth,
			sourceSnapshotHash: entry.sourceSnapshotHash,
			dim: entry.dim,
		}

		const loaded: LoadedCountryIndex = {
			bytes,
			expectedBinding,
			rotation,
			resolveHit: (hit) => this.#resolveHit(country, hit),
		}

		this.#loaded.set(country, loaded)

		return loaded
	}
}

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
		| "script_not_allowed"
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
	readonly allowedScripts?: readonly RankerAddressScript[]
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
	readonly detectedScript: RankerAddressScript | null
	readonly corruptionVerdict: CorruptionRoutingVerdict | null
	readonly retrievedCandidates: readonly LearnedSpanRetrievalCandidate[]
	readonly rankerCandidates: readonly RankerCandidateInput[]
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

	const classes = options.classes ?? CORRUPTION_CLASS_NAMES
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

	const skippedOutcome = (
		scriptBlocked: boolean,
		detectedScript: RankerAddressScript | null,
		corruptionVerdict: CorruptionRoutingVerdict | null
	): LearnedCorrectionRoutingOutcome => ({
		invoked: false,
		scriptBlocked,
		detectedScript,
		corruptionVerdict,
		retrievedCandidates: [],
		rankerCandidates: [],
		rankerResult: null,
		adoptedCandidate: null,
		diagnostics,
		telemetry,
	})

	const anyEnabled =
		options.learnedRanker === true || options.neuralSpanRetrieval === true || options.corruptionHeadRouting === true

	if (!anyEnabled) return skippedOutcome(false, null, null)

	const detectedScript = detectRankerScript(result.input || buildQuerySpanForRetrieval(result))

	const allowedScripts = resolveEffectiveAllowedScripts(
		options.allowedScripts,
		options.learnedRankerArtifact?.allowedScripts
	)

	if (allowedScripts != null && !allowedScripts.has(detectedScript)) {
		emit({
			code: "script_not_allowed",
			message: `Detected script "${detectedScript}" is outside allowedScripts; staying strictly deterministic.`,
		})

		return skippedOutcome(true, detectedScript, null)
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

		return skippedOutcome(false, detectedScript, corruptionVerdict)
	}

	telemetry.exactPathShortCircuited = false

	if (options.budget && !options.budget.allowFallbackPass()) {
		emit({
			code: "work_budget_exhausted",
			message: "Work budget exhausted before learned routing pass; staying strictly deterministic.",
		})

		return skippedOutcome(false, detectedScript, corruptionVerdict)
	}

	const privateOrBYOD = isPrivateOrBYODContext(result, options)

	const shouldRunRetrieval =
		options.neuralSpanRetrieval === true &&
		options.spanEmbedRetriever != null &&
		(options.corruptionHeadRouting !== true ||
			corruptionVerdict == null ||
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
	let rankerCandidates: RankerCandidateInput[] = []

	if (options.learnedRanker === true && options.learnedRankerArtifact != null) {
		const built = buildRankerCandidatesFromResult(result, admissibleRetrieved, tree)

		rankerCandidates = built.candidates

		if (shouldConsultRankerForResult(result, rankerCandidates)) {
			if (options.cachedViterbiDecodeState != null) {
				rankerCandidates = attachConstrainedDecodeSignals(rankerCandidates, {
					cachedViterbiDecodeState: options.cachedViterbiDecodeState,
					resultCandidates: result.candidates,
					retrievedCandidates: admissibleRetrieved,
					telemetry,
				})
			}

			const isPremiseCandidateSpace = hasPremiseRankerCandidates(rankerCandidates)

			const queryCtx: RankerQueryContext = {
				text: buildRankerQuerySpan(result, rankerCandidates),
				countryScope: result.countryCode,
				script: detectedScript,
				postcode: result.postcode,
				regionQualifier: result.region,
				isStreet: isPremiseCandidateSpace,
				hasUnresolvedPremise: computeHasUnresolvedPremise(result, rankerCandidates),
			}

			telemetry.gbdtRankerCalls += 1
			rankerResult = rankCandidatesWithGBDT(options.learnedRankerArtifact, queryCtx, rankerCandidates)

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
		scriptBlocked: false,
		detectedScript,
		corruptionVerdict,
		retrievedCandidates: admissibleRetrieved,
		rankerCandidates,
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
	 * Lightweight read-only handle to the parse's cached Viterbi objective and unconstrained score.
	 */
	cachedViterbiDecodeState?: CachedViterbiDecodeState | null
	/**
	 * Optional per-token `CORRUPTION` head logits when `corruptionHeadRouting: true`.
	 */
	corruptionLogits?: readonly (readonly number[])[] | null
	/**
	 * Optional per-script allowlist restricting learned routing and ranker promotion to verified scripts.
	 */
	allowedScripts?: readonly RankerAddressScript[]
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
	readonly scriptBlocked: boolean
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
		return { rankerDecision: null, scriptBlocked: false, detectedScript: null }
	}

	const routing = await runLearnedCorrectionRouting(result, resolved, {
		learnedRanker: switches.learnedRanker,
		neuralSpanRetrieval: switches.neuralSpanRetrieval,
		corruptionHeadRouting: switches.corruptionHeadRouting,
		...(deps.learnedRankerArtifact != null ? { learnedRankerArtifact: deps.learnedRankerArtifact } : {}),
		...(deps.spanEmbedRetriever != null ? { spanEmbedRetriever: deps.spanEmbedRetriever } : {}),
		...(deps.sharedRetrievalCache != null ? { sharedRetrievalCache: deps.sharedRetrievalCache } : {}),
		...(deps.cachedViterbiDecodeState != null ? { cachedViterbiDecodeState: deps.cachedViterbiDecodeState } : {}),
		...(deps.corruptionLogits != null ? { corruptionLogits: deps.corruptionLogits } : {}),
		...(deps.allowedScripts != null ? { allowedScripts: deps.allowedScripts } : {}),
		...(deps.isPrivateOrBYODQuery === true ? { isPrivateOrBYODQuery: true } : {}),
		...(deps.onLearnedRoutingDiagnostic ? { onDiagnostic: deps.onLearnedRoutingDiagnostic } : {}),
		...(deps.learnedRoutingTelemetry ? { telemetry: deps.learnedRoutingTelemetry } : {}),
		...(deps.budget ? { budget: deps.budget } : {}),
	})

	if (routing.rankerResult == null) {
		return { rankerDecision: null, scriptBlocked: routing.scriptBlocked, detectedScript: routing.detectedScript }
	}

	return {
		rankerDecision: {
			result: routing.rankerResult,
			candidates: routing.rankerCandidates,
			sourceByID: sourceMapForRankerCandidates(result, routing.retrievedCandidates),
		},
		scriptBlocked: false,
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

	const attachProjection = (extra?: { rankerDecision?: StandardizedRankerDecision; budgetTruncated?: boolean }) =>
		attachStandardizedProjection(result, resolved, {
			...deps,
			allowOSMStandardization: switches.allowOSMStandardization,
			...extra,
		})

	attachProjection(rankerDecision != null ? { rankerDecision } : undefined)

	// Consult the ranker when exact-path short-circuit skipped it yet standardization emitted `FIX`.
	// Never spend a pass that `WorkBudget` already refused, and honor `allowFallbackPass()` before vetoing.
	const shouldRunVeto =
		result.standardized?.action === StandardizationAction.Fix &&
		rankerDecision == null &&
		!applied.scriptBlocked &&
		!deps.budget?.isTruncated() &&
		switches.learnedRanker &&
		deps.learnedRankerArtifact != null

	if (shouldRunVeto) {
		const { candidates: rawCandidates, sourceByID } = buildRankerCandidatesFromResult(result, [], resolved)

		if (shouldConsultRankerForResult(result, rawCandidates)) {
			if (deps.budget && !deps.budget.allowFallbackPass()) {
				deps.onLearnedRoutingDiagnostic?.({
					code: "work_budget_exhausted",
					message: "Work budget exhausted before ranker veto pass; downgrading automatic FIX to CONFIRM.",
				})

				attachProjection({ budgetTruncated: true })
			} else {
				const candidates = attachConstrainedDecodeSignals(rawCandidates, {
					cachedViterbiDecodeState: deps.cachedViterbiDecodeState,
					resultCandidates: result.candidates,
					...(activeTelemetry ? { telemetry: activeTelemetry } : {}),
				})

				const queryCtx = buildVetoRankerQuery(result, candidates, applied.detectedScript, detectRankerScript)

				if (activeTelemetry) {
					activeTelemetry.gbdtRankerCalls += 1
					activeTelemetry.exactPathShortCircuited = false
				}

				const vetoRankerResult = rankCandidatesWithGBDT(deps.learnedRankerArtifact!, queryCtx, candidates)

				rankerDecision = { result: vetoRankerResult, candidates, sourceByID }

				if (vetoRankerResult.action !== LearnedRankerAction.Fix) {
					attachProjection({ rankerDecision })
				}
			}
		}
	}

	if (scope && passTelemetry) {
		mergeLearnedRoutingTelemetry(scope.target, passTelemetry, scope.hasPriorPass)
		scope.hasPriorPass = true
	}

	const effectiveRankerAction =
		rankerDecision != null &&
		(result.standardized?.basis !== "address_point" || hasPremiseRankerCandidates(rankerDecision.candidates))
			? rankerDecision.result.action
			: null

	applyLearnedStandardizationCap(result, effectiveRankerAction)
}
