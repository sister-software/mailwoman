// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared street-level geocode core used by CLI and service.
 *
 * Cascade:
 * 1. Parse with neural classifier.
 * 2. Select region databases.
 * 3. Resolve with available coordinate tiers.
 * 4. Extract best coordinate and tier.
 *
 * Database access is injected via {@link RegionDatabaseResolver}.
 */

import type { PostalStandard } from "@mailwoman/codex/address/standardize"
import { placetypeMapForCountry } from "@mailwoman/codex/labels/placetype-map"
import type { AddressTree } from "@mailwoman/core/decoder"
import { decodeAsJSON, loneValueNode, walkNodes } from "@mailwoman/core/decoder"
import type { GeocodeProfile, GeocodeResult } from "@mailwoman/core/geocode"
import type { ShapeExposureLookup } from "@mailwoman/core/geocode/shape-exposure"
import {
	COARSE_PLACER_ANCHOR_WEIGHT,
	type CaseNormalization,
	type ClassifierOpts,
	createRequestContext,
	DEFAULT_CASE_NORMALIZATION,
	deriveInputMode,
	type InputMode,
	type InputModeSelection,
	hardCountryFor,
	isBareLocalityTree,
	isBarePostcodeTree,
	type QueryKindResult,
	recordFault,
	runStage,
	runStages,
	StageID,
	WORD_CONSISTENCY_SHIP_DEFAULT,
} from "@mailwoman/core/pipeline"
import type {
	AuthoritativeProvider,
	DefaultCountry,
	InterpolationLookup,
	ParentPlaceScope,
	RegionDatabases,
	ResolveOpts,
	Resolver,
	StreetCentroidLookup,
} from "@mailwoman/core/resolver"
import { hardCountryOf } from "@mailwoman/core/resolver"
import type { OutcomeOptions, OutcomeVocabularyLike, ResolveOutcome } from "@mailwoman/core/resolver/outcome"
import { classifyKindSync } from "@mailwoman/kind-classifier"
import { countriesFromPostcodeFormat, countryFromPostcodeFormat } from "@mailwoman/postcode/postcode-format"
import { computeQueryShape, type QueryShape } from "@mailwoman/postcode/recognizer/query-shape"

import type { PlaceCountryFn } from "#default/placer"
import { classifierForInput, type GeocodeClassifier, normalizeGeocodeInput } from "#geocode/classifier"
import { finalizeLearned, withScopedLearnedTelemetry, type LearnedDeps } from "#geocode/correction/learned-routing"
import { buildVenueStreetHypothesis, shouldAdoptVenueStreetHypothesis } from "#geocode/hypothesis-arbitration"
import { coarserAnswerMarker, declaredAmbiguityMarker } from "#geocode/intent/markers"
import { nonAddressRefusalMarkers, thingQueryRefusalMarkers } from "#geocode/intent/refusal"
import { type RegionDatabaseResolver, regionSubdivisionOfTree } from "#geocode/layers/regions"
import { applyOSMSourceSuppression, type GeocodeSwitches, geocodeSwitches } from "#geocode/options/switches"
import { parsePriorOptions } from "#geocode/parse-priors"
import { extractGeocodeResult } from "#geocode/result"
import { authoritativeQueryFrom, consultAuthoritativeProvider } from "#geocode/result/authoritative"
import { attachCorroboration, configureTierSources } from "#geocode/result/corroboration"
import { traceCollector } from "#geocode/result/derivation"
import { applyDIGIPINOverride } from "#geocode/result/digipin-override"
import { applyEntityTiers, nameDroppingRescoreToWithdraw, repickLocalityByVenue } from "#geocode/result/fork-entity"
import { isAmbiguousPOIName } from "#geocode/result/fork-entity/answer"
import { applyTrailingLocalityVenueRescue, buildHasStreetNear } from "#geocode/result/fork-entity/match-helpers"
import { applyOutcomeResult, outcomeHeadOrderOf, resolveOutcomeFor } from "#geocode/result/outcome"
import { applyPlusCodeOverride } from "#geocode/result/plus-code-override"
import { resolveDirectPointQuery } from "#geocode/result/point-query"
import { attachShapeExposureDiagnostic } from "#geocode/result/shape-exposure"
import { attachStandardizedProjection } from "#geocode/result/standardized"
import {
	isCoarseGeocodeResult,
	isFinerGeocodeResult,
	rewriteGluedHouseNumber,
} from "#geocode/rewrites/glued-house-number"
import {
	hasNearOnlyStreetTier,
	inferredScopeYieldsOnMiss,
	largerNamesakeChecksInCountryStreet,
	resolvedStreetInCountry,
	ScopeWithheldReason,
} from "#geocode/scope/inferred"
import {
	countryScopeRecord,
	countryScopeStage,
	DECODE_TRACE_FAULT,
	type GeocodeRequestContext,
	postDecodeRepairStages,
	rooftopResolveStage,
} from "#geocode/stages"
import { treePostcodeValue } from "#geocode/tree-reads"
// Observation-layer routes are imported from one barrel.
import { layerDesignationMarkers, type LayerDesignationRoutes } from "#observations"
import type { POIExecutorLookup } from "#poi/executor"
import type { InterpCalibrationTable } from "#street/interp-calibration"
import { applyStreetMissFallback } from "#street/miss-fallback"

type PositionOpts = Pick<ResolveOpts, "positionPreference" | "includePositions">

// Spatial layers are passed as one route bundle.
export interface GeocodeDeps extends LayerDesignationRoutes, Partial<GeocodeSwitches>, PositionOpts, LearnedDeps {
	/**
	 * Customer-local private entity-alias lookup (`custom-entity-aliases`), consulted first.
	 */
	privatePOILookup?: POIExecutorLookup
	/**
	 * Poi.db reader for the fork→entity probe.
	 */
	poiLookup?: POIExecutorLookup
	/**
	 * Suppresses OpenStreetMap lookup, corroboration, and standardization layers upstream.
	 * Excluded OSM layers receive zero calls.
	 */
	excludeOSMSources?: boolean
	/**
	 * OpenStreetMap POI reader consulted alongside Overture `poiLookup` per `sourceOrder`.
	 */
	osmPOILookup?: POIExecutorLookup
	/**
	 * Country-keyed OpenStreetMap street table consulted alongside permissive street tables per `sourceOrder`.
	 */
	osmStreetTable?: (country: string) => StreetCentroidLookup | null
	/**
	 * OpenStreetMap `addr:interpolation` lookup consulted alongside TIGER ranges per `sourceOrder`.
	 */
	osmInterpolation?: InterpolationLookup | ((country: string) => InterpolationLookup | null)
	/**
	 * Street-morphology token test used by the fork→entity probe.
	 */
	isStreetGeneric?: (token: string) => boolean
	/**
	 * Returns whether a POI row's category agrees with the venue name that found it.
	 */
	rowFitsVenueHead?: (name: string, categoryID: string | null) => boolean
	/**
	 * Returns whether a POI row's category explicitly confirms a dual-use venue
	 * head word in the street-morphology FST.
	 */
	confirmDualUseVenueHead?: (name: string, categoryID: string | null) => boolean
	/**
	 * Returns whether a word is a POI category, read by span rescore for a venue's last word.
	 */
	isVenueCategoryWord?: (word: string) => boolean
	/**
	 * The landmark layer.
	 * It answers an input that's a place's name.
	 */
	landmarks?: import("@mailwoman/core/resolver").LandmarkLookup
	/**
	 * The OpenStreetMap place layer, read after span rescore.
	 */
	osmPlaces?: import("@mailwoman/core/resolver").LandmarkLookup
	/**
	 * The request's outcome hint and filter.
	 * Absent, the geocode runs today's sequence.
	 */
	outcome?: OutcomeOptions
	/**
	 * The outcome vocabulary the request's ids are checked against.
	 * A request with an outcome field is refused without it.
	 */
	outcomeVocabulary?: readonly OutcomeVocabularyLike[]
	/**
	 * The former divisions table, read under {@link GeocodeSwitches.formerDivisions}.
	 */
	formerDivisionLookup?: import("@mailwoman/core/resolver").FormerDivisionLookup
	/**
	 * Gazetteer FST prior.
	 */
	fst?: import("@mailwoman/core/pipeline").FSTMatcherLike
	/**
	 * Street-morphology matcher for street-context checks.
	 */
	streetMorphology?: import("@mailwoman/core/pipeline").FSTMatcherLike
	/**
	 * The admin ancestry of an anchored postcode, for the anchor-region prior.
	 * Absent, the prior doesn't run.
	 */
	anchorRegions?: import("@mailwoman/core/pipeline").AnchorRegionLookupLike
	/**
	 * Venue-head lookups for the session's locale.
	 * Absent, the venue-head prior doesn't run.
	 */
	venueHead?: import("@mailwoman/core/pipeline").VenueHeadLexiconLike
	/**
	 * Overrides for the venue-head prior's bias scale, cap and extension.
	 */
	venueHeadOpts?: import("@mailwoman/core/pipeline").VenueHeadPriorOpts
	/**
	 * Per-channel feed pins for a diagnostic parse.
	 *
	 * A channel pinned `off` is fed zeros.
	 * An absent pin set feeds every channel as built.
	 */
	channelPins?: import("@mailwoman/core/pipeline").ChannelPins
	/**
	 * Optional lexicon-aware kind classifier used for early refusal.
	 */
	classifyKind?: (
		input: { raw: string; normalized: string },
		shape: ReturnType<typeof computeQueryShape>
	) => Promise<QueryKindResult>
	classifier: GeocodeClassifier
	resolver: Resolver
	/**
	 * The input register.
	 * The default `"auto"` derives it from the query kind.
	 */
	inputMode?: InputModeSelection
	/**
	 * Per-state database resolver.
	 */
	databases?: RegionDatabaseResolver
	/**
	 * Country-keyed national rooftop databases (preferred over OSM).
	 */
	nationalDatabases?: (country: string) => RegionDatabases
	/**
	 * Country-keyed OSM rooftop databases used when no national database exists.
	 */
	osmDatabases?: (country: string) => RegionDatabases
	/**
	 * Optional authoritative provider consulted after open resolution.
	 */
	authoritativeProvider?: AuthoritativeProvider
	/**
	 * Country scope passed to the resolver, who chose it, and whether it filters or ranks.
	 * When it is unset, the resolver has no default country.
	 */
	defaultCountry?: DefaultCountry
	/**
	 * The bonus a soft country scope gives a candidate in its country, in log10-population units.
	 */
	softCountryWeight?: number
	/**
	 * A caller-supplied parent place that scopes every lookup.
	 */
	parentPlace?: ParentPlaceScope
	/**
	 * Capital status callback for bounded capital promotion.
	 */
	capitalLevel?: (place: { name: string; country: string | null; lat: number; lon: number }) => number
	/**
	 * Locale hint country for fuzzy matching only.
	 */
	fuzzyCountryScope?: string
	/**
	 * How the classifier treats letter case.
	 *
	 * @defaultValue {@linkcode DEFAULT_CASE_NORMALIZATION}
	 */
	caseNormalization?: CaseNormalization
	/**
	 * Pre-parsed tree to skip internal parsing.
	 */
	parsedTree?: AddressTree
	/**
	 * Interpolation radius calibration override or per-region table.
	 */
	interpCalibration?: number | InterpCalibrationTable
	/**
	 * The coarse country router behind the soft country prior, or `"none"` for no prior.
	 *
	 * A caller states one or the other.
	 * `loadBundledPlaceCountry` in `#default/placer` loads the bundled placer's router,
	 * and a caller loads it once and passes the same function to every call.
	 */
	placeCountry: PlaceCountryFn | "none"
	/**
	 * Proximity bias points forwarded to resolver bias.
	 */
	bias?: Array<{ lat: number; lon: number; weight?: number }>
	/**
	 * Optional override for the hard-country coverage safelist.
	 */
	hardCountrySafelist?: ReadonlySet<string>
	/**
	 * Optional resolver trace sink.
	 */
	resolveTraceSink?: import("@mailwoman/core/resolver").ResolveOpts["traceSink"]
	/**
	 * Optional model-bound training shape-exposure lookup.
	 *
	 * When provided (including `null` with `includeShapeExposure: true`), `result.diagnostics.shape_exposure`
	 * is attached without changing coordinates, parse tags, or resolution tiers.
	 */
	shapeExposureIndex?: ShapeExposureLookup | null
	/**
	 * Emit `result.diagnostics.shape_exposure` even when no exposure index is
	 * loaded (emitting `status: "unknown"`).
	 */
	includeShapeExposure?: boolean
	/**
	 * Response profile (`"functional"` by default).
	 *
	 * Under `"legal"`, bare spatial grid references withhold coordinates
	 * and report `epistemic_status: "unresolved"`.
	 */
	profile?: GeocodeProfile
	/**
	 * Attaches `standardized` and requests canonical `detail.db` columns on address-point lookups.
	 *
	 * Defaults to `false` so single-hit lookups perform zero `detail.db` reads.
	 */
	includeStandardized?: boolean
	/**
	 * Postal standardization profile (`national`, `usps-pub28`, `afnor-nf-z-10-011`, `din-5008`, `upu-s42`)
	 * applied when {@link includeStandardized} is true.
	 */
	postalStandard?: PostalStandard
}

/**
 * Kind-derived register for geocode input.
 */
export function deriveGeocodeRegister(parseInput: string, queryShape?: QueryShape): InputMode {
	const shape = queryShape ?? computeQueryShape(parseInput)

	return deriveInputMode("auto", classifyKindSync({ raw: parseInput, normalized: parseInput }, shape).kind)
}

/**
 * Inputs derived before parse: normalized text, query shape, register and parse opts.
 */
export interface GeocodeParseInputs {
	/**
	 * Exact text sent to the classifier.
	 */
	parseInput: string
	queryShape: QueryShape
	inputMode: InputMode
	/**
	 * The kind verdict behind `inputMode`, or `null` when the caller chose the register.
	 */
	kind: QueryKindResult | null
	opts: NonNullable<Parameters<GeocodeClassifier["parse"]>[1]>
}

/**
 * The geocode switches that change only the parse's decode, each off by default.
 */
export const DECODER_SETTING_KEYS = [
	"pairPriorWordPieces",
	"pairPriorChildPostcodeStrip",
] as const satisfies readonly (keyof GeocodeSwitches)[]

/**
 * A choice of {@link DECODER_SETTING_KEYS} values, where an unset key keeps its default.
 */
export type DecoderSettings = Partial<Pick<GeocodeSwitches, (typeof DECODER_SETTING_KEYS)[number]>>

/**
 * The decoder settings a geocode's parse reads.
 */
export type GeocodeDecoderSettingDeps = Pick<GeocodeDeps, "pairPriorWordPieces" | "pairPriorChildPostcodeStrip">

/**
 * The classifier options for the decoder settings that are on.
 *
 * An unset setting adds no option, so the classifier runs as it does without the setting.
 */
export function decoderSettingOptions(
	deps: GeocodeDecoderSettingDeps
): Pick<ClassifierOpts, "pairPriorWordPieces" | "pairPriorChildPostcodeStrip"> {
	const switches = geocodeSwitches(deps)

	return {
		...(switches.pairPriorWordPieces ? { pairPriorWordPieces: true } : {}),
		...(switches.pairPriorChildPostcodeStrip ? { pairPriorChildPostcodeStrip: true } : {}),
	}
}

export function geocodeParseInputs(
	input: string,
	deps: Pick<
		GeocodeDeps,
		| "caseNormalization"
		| "inputMode"
		| "fst"
		| "streetMorphology"
		| "anchorRegions"
		| "venueHead"
		| "venueHeadOpts"
		| "channelPins"
	> &
		GeocodeDecoderSettingDeps &
		Partial<Pick<GeocodeDeps, "classifier" | "outcome" | "outcomeHeadOrdering">>
): GeocodeParseInputs {
	const switches = geocodeSwitches(deps)
	// Stage-1 input normalization before parse.
	const parseInput = normalizeGeocodeInput(input, deps.classifier).normalized

	// Query shape used as a parse prior.
	const queryShape = computeQueryShape(parseInput)

	// An explicit register wins.
	// Otherwise the mode derives from the kind.
	const inputModeSelection = deps.inputMode ?? "auto"
	let kind: QueryKindResult | null = null
	let inputMode: InputMode

	if (inputModeSelection === "auto") {
		kind = classifyKindSync({ raw: parseInput, normalized: parseInput }, queryShape)
		inputMode = deriveInputMode(inputModeSelection, kind.kind)
	} else {
		inputMode = inputModeSelection
	}

	return {
		parseInput,
		queryShape,
		inputMode,
		kind,
		opts: {
			postcodeRepair: true,
			caseNormalization: deps.caseNormalization ?? DEFAULT_CASE_NORMALIZATION,
			queryShape,
			inputMode,
			// The classifier zeros each pinned channel at feed time.
			...(deps.channelPins ? { channels: deps.channelPins } : {}),
			// Forward caller outcome hint and runner-up interpretation recording into the model parse.
			...(deps.outcome?.outcomeHint != null ? { outcomeHint: deps.outcome.outcomeHint } : {}),
			...(switches.outcomeHeadOrdering ? { runnerUpInterpretations: true } : {}),
			// Default word-consistency enforcement.
			enforceWordConsistency: WORD_CONSISTENCY_SHIP_DEFAULT,
			// The loaded priors, through the options builder every production parse path uses.
			...parsePriorOptions(
				{
					fst: deps.fst ?? null,
					streetMorphology: deps.streetMorphology ?? null,
					anchorRegions: deps.anchorRegions ?? null,
				},
				{
					venueHead: deps.venueHead ?? null,
					...(deps.venueHeadOpts ? { venueHeadOpts: deps.venueHeadOpts } : {}),
				}
			),
			...decoderSettingOptions(deps),
		},
	}
}

/**
 * The parse path `geocodeAddress` runs: the decode, then the tree rewrites of `postDecodeRepairStages`.
 * It is exported so a caller can reuse the parse.
 *
 * Each step is a stage of `context`, so the request's signal is checked before it
 * and a rewrite that changes the tree writes a record to the request's trace.
 */
export async function parseForGeocode(
	input: string,
	deps: Pick<
		GeocodeDeps,
		| "classifier"
		| "caseNormalization"
		| "inputMode"
		| "fst"
		| "streetMorphology"
		| "anchorRegions"
		| "venueHead"
		| "venueHeadOpts"
	> &
		GeocodeDecoderSettingDeps &
		Partial<Pick<GeocodeDeps, "outcome" | "outcomeHeadOrdering">> & {
			onQueryShape?: (shape: QueryShape) => void
		},
	context: GeocodeRequestContext = createRequestContext()
): Promise<AddressTree> {
	const classifier = await classifierForInput(deps.classifier, input)
	const { parseInput, opts, queryShape, kind, inputMode } = geocodeParseInputs(input, { ...deps, classifier })

	deps.onQueryShape?.(queryShape)
	const { trace } = context

	// A request that traces in detail takes the trace from this decode,
	// the one that builds the answer's tree.
	// A trace that can't be built is a fault of the request, and the decode's tree is the answer all the same.
	const decodeOpts: typeof opts =
		trace && context.detail
			? {
					...opts,
					onTrace: (buildTrace) => {
						try {
							const parse = buildTrace()

							trace({ kind: "decode", stage: StageID.TokenClassify, parse, queryShape, queryKind: kind, inputMode })
						} catch (error) {
							recordFault(context, DECODE_TRACE_FAULT, error)
						}
					},
				}
			: opts

	const decoded = await runStage(
		{ id: StageID.TokenClassify, run: (text: string) => classifier.parse(text, decodeOpts) },
		parseInput,
		context
	)

	return runStages(postDecodeRepairStages(queryShape), decoded, context)
}

/**
 * Run full geocode cascade for one address.
 *
 * The country scope is decided here, once, by {@linkcode countryScopeStage}.
 * When a street address has its inferred scope withheld only for a larger namesake abroad,
 * {@linkcode largerNamesakeChecksInCountryStreet} checks the locale's country first and keeps it
 * when {@linkcode resolvedStreetInCountry} finds a street or premise match inside that country.
 *
 * A locale-inferred scope that leaves the address with zero coordinates is
 * then withdrawn for a second pass, under {@linkcode inferredScopeYieldsOnMiss}.
 *
 * Each scope adjustment writes a `country-scope` record to the request's trace,
 * and the last one written is the scope the answer was resolved under.
 *
 * The decode, the tree rewrites after it, the scope decision, the choice of address points
 * and each resolve are stages of `context`.
 * A request whose signal aborted rejects with the signal's reason before the next of them starts.
 *
 * Returns a result.
 * It throws only on a fatal parse or resolve error, or on an aborted request.
 */
export async function geocodeAddress(
	input: string,
	deps: GeocodeDeps,
	context: GeocodeRequestContext = createRequestContext()
): Promise<GeocodeResult> {
	context.signal?.throwIfAborted()

	// Direct deterministic resolution for standalone coordinates, H3 cells, prefixed geohashes,
	// display-form DIGIPINs, and full plus codes skips neural parsing and gazetteer/POI lookups.
	if (!deps.parsedTree) {
		const direct = resolveDirectPointQuery(input, { profile: deps.profile })

		if (direct) {
			const emptyTree: AddressTree = { raw: input, roots: [] }

			if (deps.shapeExposureIndex != null || deps.includeShapeExposure) {
				const servedModel = (await classifierForInput(deps.classifier, input)).modelIdentity ?? null

				attachShapeExposureDiagnostic(direct, emptyTree, {
					index: deps.shapeExposureIndex ?? null,
					servedModel,
					defaultCountry: deps.defaultCountry ?? null,
				})
			}

			attachStandardizedProjection(direct, emptyTree, deps)

			return direct
		}
	}

	// Early refusal check for structural non-address inputs and thing queries.
	if ((deps.inputMode ?? "auto") === "auto") {
		const activeClassifier = await classifierForInput(deps.classifier, input)
		const parseInput = normalizeGeocodeInput(input, activeClassifier).normalized

		const refusal =
			nonAddressRefusalMarkers(input) ??
			nonAddressRefusalMarkers(parseInput) ??
			(deps.classifyKind ? await thingQueryRefusalMarkers(deps.classifyKind, parseInput) : null)

		if (refusal) {
			// Return abstain with parsed components but no resolved coordinates.
			const tree = deps.parsedTree ?? (await parseForGeocode(input, deps, context))

			// A refused outcome request is refused here too, though the address stages abstain.
			const outcome = outcomeRequestOf(deps, parseInput, tree)
			const abstained = extractGeocodeResult(input, tree)

			abstained.intent_markers = refusal

			if (outcome) {
				abstained.outcome_hint_model = tree.outcomeDistribution?.length ? "applied" : "unsupported"
			}

			if (deps.shapeExposureIndex !== undefined || deps.includeShapeExposure) {
				attachShapeExposureDiagnostic(abstained, tree, {
					index: deps.shapeExposureIndex ?? null,
					servedModel: activeClassifier.modelIdentity ?? null,
					defaultCountry: deps.defaultCountry ?? null,
				})
			}

			attachStandardizedProjection(abstained, tree, deps)

			return abstained
		}
	}

	const rewritten = rewriteGluedHouseNumber(input)

	if (!rewritten) return geocodeAddressResolved(input, withScopedLearnedTelemetry(deps), context)

	const { parsedTree, resolveTraceSink, ...retryBaseDeps } = withScopedLearnedTelemetry(deps)
	const firstTrace: Parameters<NonNullable<typeof resolveTraceSink>>[0][] = []

	const first = await geocodeAddressResolved(
		input,
		{
			...retryBaseDeps,
			...(parsedTree ? { parsedTree } : {}),
			...(resolveTraceSink ? { resolveTraceSink: (record) => void firstTrace.push(record) } : {}),
		},
		context
	)

	if (!isCoarseGeocodeResult(first)) {
		for (const record of firstTrace) {
			resolveTraceSink?.(record)
		}

		return first
	}

	const retryTrace: Parameters<NonNullable<typeof resolveTraceSink>>[0][] = []

	// Re-parse the rewritten string without the first pass's parsedTree.
	const retried = await geocodeAddressResolved(
		rewritten,
		{
			...retryBaseDeps,
			...(resolveTraceSink ? { resolveTraceSink: (record) => void retryTrace.push(record) } : {}),
		},
		context
	)

	if (isFinerGeocodeResult(retried, first)) {
		for (const record of retryTrace) {
			resolveTraceSink?.(record)
		}

		return {
			...retried,
			input,
			input_rewrite: {
				kind: "glued_house_number",
				from: input,
				to: rewritten,
			},
		}
	}

	for (const record of firstTrace) {
		resolveTraceSink?.(record)
	}

	return first
}

interface GeocodePassOutcome {
	result: GeocodeResult
	streetFromNear: boolean
}

async function geocodeAddressWithArbitration(
	input: string,
	tree: AddressTree,
	deps: GeocodeDeps,
	context: GeocodeRequestContext
): Promise<GeocodePassOutcome> {
	const { resolveTraceSink, ...baseDeps } = deps
	const firstTrace: Parameters<NonNullable<typeof resolveTraceSink>>[0][] = []

	const first = await geocodeAddressOnce(
		input,
		{
			...baseDeps,
			parsedTree: tree,
			...(resolveTraceSink ? { resolveTraceSink: (record) => void firstTrace.push(record) } : {}),
		},
		context
	)

	const hypothesis = buildVenueStreetHypothesis(tree, first.result)

	if (!hypothesis) {
		for (const record of firstTrace) {
			resolveTraceSink?.(record)
		}

		return first
	}

	const altTrace: Parameters<NonNullable<typeof resolveTraceSink>>[0][] = []

	const candidate = await geocodeAddressOnce(
		input,
		{
			...baseDeps,
			parsedTree: hypothesis.tree,
			...(resolveTraceSink ? { resolveTraceSink: (record) => void altTrace.push(record) } : {}),
		},
		context
	)

	if (shouldAdoptVenueStreetHypothesis(hypothesis.kind, candidate.result, first.result)) {
		for (const record of altTrace) {
			resolveTraceSink?.(record)
		}

		return candidate
	}

	for (const record of firstTrace) {
		resolveTraceSink?.(record)
	}

	return first
}

async function geocodeAddressResolved(
	input: string,
	deps: GeocodeDeps,
	context: GeocodeRequestContext
): Promise<GeocodeResult> {
	const tree = deps.parsedTree ?? (await parseForGeocode(input, deps, context))
	const { defaultCountry: given, resolveTraceSink, ...unscoped } = deps
	const switches = geocodeSwitches(deps)

	const scope = await runStage(
		countryScopeStage(given ?? null, {
			formatCountries: countriesFromPostcodeFormat(treePostcodeValue(tree)),
			softWhenWithheld: switches.scopeCountryRetrieval,
			scopeCountryRetrieval: switches.scopeCountryRetrieval,
			...(deps.resolver.findPlace ? { findPlace: deps.resolver.findPlace } : {}),
			...(deps.softCountryWeight != null ? { softCountryWeight: deps.softCountryWeight } : {}),
			...(deps.capitalLevel ? { capitalLevel: deps.capitalLevel } : {}),
		}),
		tree,
		context
	)

	const checkInCountryStreet = largerNamesakeChecksInCountryStreet(tree, given ?? null, scope)
	const firstPassScope = checkInCountryStreet ? given : scope.resolver

	// The first pass's resolver records reach the caller only when its answer is the one returned.
	const firstPassTrace: Parameters<NonNullable<typeof resolveTraceSink>>[0][] = []

	const { result, streetFromNear } = await geocodeAddressWithArbitration(
		input,
		tree,
		{
			...unscoped,
			...(firstPassScope ? { defaultCountry: firstPassScope } : {}),
			...(resolveTraceSink ? { resolveTraceSink: (record) => void firstPassTrace.push(record) } : {}),
		},
		context
	)

	if (checkInCountryStreet && given) {
		if (resolvedStreetInCountry(result, given.country, { streetFromNear })) {
			// The address matched a street or premise inside the locale's country, so the inferred scope stands.
			context.trace?.(countryScopeRecord({ resolver: given, withheld: null }))

			for (const record of firstPassTrace) {
				resolveTraceSink?.(record)
			}

			return result
		}

		// The locale's country had no street or premise match, so the withheld decision from the stage stands.
		const fallbackOpts = {
			...unscoped,
			...(scope.resolver ? { defaultCountry: scope.resolver } : {}),
			...(resolveTraceSink ? { resolveTraceSink } : {}),
		}

		return (await geocodeAddressWithArbitration(input, tree, fallbackOpts, context)).result
	}

	if (result.lat != null || !scope.resolver || !inferredScopeYieldsOnMiss(tree, scope)) {
		for (const record of firstPassTrace) {
			resolveTraceSink?.(record)
		}

		return result
	}

	// The address has zero match inside the locale's country, so it resolves once more without the scope.
	// The second record replaces the stage's as the scope the answer was resolved under.
	context.trace?.(
		countryScopeRecord({
			resolver: null,
			withheld: { country: scope.resolver.country, reason: ScopeWithheldReason.NoMatchInCountry },
		})
	)

	const retryOpts = { ...unscoped, ...(resolveTraceSink ? { resolveTraceSink } : {}) }

	return (await geocodeAddressWithArbitration(input, tree, retryOpts, context)).result
}

/**
 * The request's outcome fields as the resolver reads them, or null when the request sets neither.
 *
 * @throws {OutcomeRequestError} For a request the vocabulary refuses.
 */
function outcomeRequestOf(deps: GeocodeDeps, parseInput: string, tree: AddressTree): ResolveOutcome | null {
	const headOrdering = geocodeSwitches(deps).outcomeHeadOrdering

	if (!deps.outcome && !headOrdering) return null

	const kind = classifyKindSync({ raw: parseInput, normalized: parseInput }, computeQueryShape(parseInput)).kind

	// The decode writes a small-margin runner-up tag to a span's `interpretations`.
	const leading = [...walkNodes(tree.roots)].toSorted((a, b) => a.start - b.start)[0]

	return resolveOutcomeFor(
		deps.outcome,
		{ vocabulary: deps.outcomeVocabulary, headOrder: outcomeHeadOrderOf(tree), headOrdering },
		{ kind, interpretedSpan: !!leading?.interpretations?.length }
	)
}

/**
 * The coarse country router a caller stated, or `null` for `"none"`.
 *
 * @throws {TypeError} When the caller stated neither, as a JavaScript caller can.
 * A missing router would otherwise turn the country prior off without a word.
 */
function statedPlaceCountry(source: GeocodeDeps["placeCountry"]): PlaceCountryFn | null {
	if (source === "none") return null

	if (typeof source !== "function") {
		throw new TypeError(
			'geocodeAddress needs `placeCountry`: pass the function `loadBundledPlaceCountry()` returns, or "none" for no country prior.'
		)
	}

	return source
}

/**
 * Apply country-related evidence to resolver options.
 */
function applyCountryEvidence(opts: ResolveOpts, tree: AddressTree, deps: GeocodeDeps): void {
	// Countries implied by postcode format.
	const formatCountries = countriesFromPostcodeFormat(treePostcodeValue(tree))

	// `geocodeAddress` decided the scope, so this pass's default country is the resolver's.
	Object.assign(opts, {
		...(deps.defaultCountry ? { defaultCountry: deps.defaultCountry } : {}),
		...(deps.softCountryWeight != null ? { softCountryWeight: deps.softCountryWeight } : {}),
		...(deps.parentPlace ? { parentPlace: deps.parentPlace } : {}),
		...(formatCountries.length ? { postcodeFormatCountries: formatCountries } : {}),
		...(deps.fuzzyCountryScope ? { fuzzyCountryScope: deps.fuzzyCountryScope } : {}),
		...(deps.capitalLevel ? { capitalLevel: deps.capitalLevel } : {}),
	})
}

/**
 * The geocode switches the resolver reads under the same name, each forwarded as an explicit value.
 */
const FORWARDED_RESOLVER_SWITCHES = [
	"countyDesignatorFallback",
	"formerDivisions",
	"scopeCountryRetrieval",
	"extentAdminWinner",
] as const satisfies readonly (keyof GeocodeSwitches & keyof ResolveOpts)[]

/**
 * The hard-country safelist for a geocode: the caller's override, then the artifact's safelist.
 */
function hardCountrySetting(deps: GeocodeDeps): { safelist: ReadonlySet<string> | null } {
	return {
		safelist: deps.hardCountrySafelist ?? deps.resolver.artifactCoverage?.hardCountrySafelist ?? null,
	}
}

/**
 * Extracts the result after the parsed venue picks between towns that share a name,
 * and without a name-dropping span-rescore locality.
 *
 * {@linkcode repickLocalityByVenue} moves the locality to the namesake the venue stands in.
 * The name-dropping locality is removed when no venue answers near it, so the input abstains.
 * See {@linkcode nameDroppingRescoreToWithdraw}.
 *
 * It leaves `resolved.roots` in place, so later tiers read the tree as these steps left it.
 */
function extractWithoutNameDroppingRescore(
	input: string,
	resolved: AddressTree,
	deps: Parameters<typeof nameDroppingRescoreToWithdraw>[2] & Parameters<typeof repickLocalityByVenue>[1]
): GeocodeResult {
	repickLocalityByVenue(resolved.roots, deps)

	const result = extractGeocodeResult(input, resolved)
	const withdrawn = nameDroppingRescoreToWithdraw(result, resolved.roots, deps)

	if (!withdrawn) return result

	resolved.roots.splice(resolved.roots.indexOf(withdrawn), 1)

	return extractGeocodeResult(input, resolved)
}

/**
 * Reports whether the tree's dominant exact locality or region bearer disagrees with `placedCountry`.
 *
 * When a locality node has an exact bearer, that bearer decides agreement.
 * When no exact locality bearer answers and a region node is present, every exact region bearer
 * lying outside `placedCountry` counts as disagreement so a misfired placer cannot pin the lookup.
 */
async function placerDisagreesWithBearer(
	tree: AddressTree,
	placedCountry: string,
	findPlace: Resolver["findPlace"]
): Promise<boolean> {
	if (!findPlace) return false

	const parsed = decodeAsJSON(tree)
	const target = placedCountry.toUpperCase()

	const queryExact = (text: string, placetype: "locality" | "region", limit: number) =>
		findPlace({ text, placetype, limit, exactOnly: true }).catch(() => [])

	if (typeof parsed.locality === "string") {
		const [dominant] = await queryExact(parsed.locality, "locality", 1)

		if (dominant?.country && dominant.exactMatch !== false) {
			return dominant.country.toUpperCase() !== target
		}
	}

	if (typeof parsed.region !== "string") return false

	const exactRegionCountries = (await queryExact(parsed.region, "region", 10))
		.filter((hit) => hit.country && hit.exactMatch !== false)
		.map((hit) => hit.country!.toUpperCase())

	return exactRegionCountries.length > 0 && !exactRegionCountries.includes(target)
}

async function geocodeAddressOnce(
	input: string,
	rawDeps: GeocodeDeps,
	context: GeocodeRequestContext
): Promise<GeocodePassOutcome> {
	const deps = applyOSMSourceSuppression(rawDeps)

	// Normalize input for parse/placer while keeping raw input for output.
	const switches = geocodeSwitches(deps)
	const activeClassifier = await classifierForInput(deps.classifier, input)

	const parseInput = normalizeGeocodeInput(input, activeClassifier).normalized

	const tree = deps.parsedTree ?? (await parseForGeocode(input, deps, context))
	const queryShape = computeQueryShape(parseInput)
	const subdivision = regionSubdivisionOfTree(tree)
	const { addressPoints: regionAddressPoints, interpolation } = deps.databases?.(subdivision) ?? {}

	// Wrap trace sink so records can also be attached to the final result.
	const trace = traceCollector(deps.resolveTraceSink)

	const opts: ResolveOpts = {
		includeAncestors: true,
		...(trace.traceSink ? { traceSink: trace.traceSink } : {}),
		...(switches.diagnoseUnreachable ? { diagnoseUnreachable: true } : {}),
		...(deps.positionPreference ? { positionPreference: deps.positionPreference } : {}),
		...(deps.includePositions ? { includePositions: true } : {}),
		...(deps.includeStandardized ? { includeRecord: true } : {}),
		...(switches.allowOSMStandardization ? { allowOSMStandardization: true } : {}),
	}

	applyCountryEvidence(opts, tree, deps)

	// The hint and the filter act in the resolver, because they read record sets.
	const outcome = outcomeRequestOf(deps, parseInput, tree)

	if (outcome) {
		opts.outcome = outcome
	}

	if (deps.bias && deps.bias.length) {
		opts.bias = deps.bias
	}

	// Coarse country router: default loader, custom function, or disabled.
	const placeCountry = statedPlaceCountry(deps.placeCountry)

	// Placer country reused for later country-dependent steps.
	let placedCountry: string | null = null

	// Compute placer prediction once and reuse it.
	const placerResult = placeCountry ? placeCountry(parseInput) : null

	const streetPlacerCountry =
		placerResult?.country && placerResult.country !== "OTHER" ? placerResult.country.toLowerCase() : null

	const bareAdmin = isBareLocalityTree(tree) || loneValueNode(tree)?.tag === "region"

	// Prefer postcode-format country prior when eligible.
	if (!hardCountryOf(opts.defaultCountry) && !opts.anchorPosterior && !bareAdmin) {
		const pcCountry = countryFromPostcodeFormat(decodeAsJSON(tree).postcode as string | null)

		if (pcCountry) {
			placedCountry = pcCountry
			opts.anchorPosterior = { [pcCountry]: 1 }
			opts.anchorWeight = COARSE_PLACER_ANCHOR_WEIGHT

			// Hard-country safelist precedence: override -> artifact -> fallback.
			const hardCountry = hardCountryFor({ country: pcCountry, confidence: 1 }, opts, hardCountrySetting(deps))

			if (hardCountry) {
				opts.hardCountry = hardCountry
			}
		}
	}

	// Skip placer anchoring on bare locality/region/postcode trees.
	if (placeCountry && placerResult && !bareAdmin && !isBarePostcodeTree(tree)) {
		const placed = placerResult
		placedCountry = placed.country && placed.country !== "OTHER" ? placed.country : null

		if (placed.country && placed.country !== "OTHER" && !opts.anchorPosterior) {
			const dominantDisagreesWithPlacer = await placerDisagreesWithBearer(tree, placed.country, deps.resolver.findPlace)

			// Apply anchor only when placer doesn't contradict dominant locality or region bearer.
			if (!dominantDisagreesWithPlacer) {
				opts.anchorPosterior = placed.posterior ?? { [placed.country]: placed.confidence }
				opts.anchorWeight = COARSE_PLACER_ANCHOR_WEIGHT
			}

			// Hard-country filter with shared coverage guard.
			const hardCountry = hardCountryFor(
				{ country: placed.country, confidence: placed.confidence },
				opts,
				hardCountrySetting(deps)
			)

			if (hardCountry && !dominantDisagreesWithPlacer) {
				opts.hardCountry = hardCountry
			}
		}
	}

	// Non-US rooftop selection: national DB first, then OSM fallback.
	// Pre-resolve country: explicit default first, then placer.
	const preResolveCountry = (hardCountryOf(deps.defaultCountry) ?? placedCountry)?.toLowerCase() ?? null

	// Country-specific placetype map.
	opts.placetypeMap = placetypeMapForCountry(preResolveCountry)

	const { corroborations, recordCorroboration, streetHints, interpolationForCountry } = configureTierSources(opts, {
		...(deps.defaultCountry ? { defaultCountry: deps.defaultCountry } : {}),
		...(deps.nationalDatabases ? { nationalDatabases: deps.nationalDatabases } : {}),
		...(deps.osmDatabases ? { osmDatabases: deps.osmDatabases } : {}),
		...(deps.osmStreetTable ? { osmStreetTable: deps.osmStreetTable } : {}),
		...(deps.osmInterpolation ? { osmInterpolation: deps.osmInterpolation } : {}),
		...(deps.interpCalibration != null ? { interpCalibration: deps.interpCalibration } : {}),
		switches,
		placedCountry,
		streetPlacerCountry,
		preResolveCountry,
		subdivision,
		tigerInterpolation: interpolation ?? null,
	})

	for (const key of FORWARDED_RESOLVER_SWITCHES) {
		opts[key] = switches[key]
	}

	const poiLookups = deps.osmPlaces ? [deps.poiLookup, deps.osmPOILookup].filter((lookup) => lookup != null) : []

	Object.assign(opts, {
		...(deps.isVenueCategoryWord ? { isVenueCategoryWord: deps.isVenueCategoryWord } : {}),
		...(deps.formerDivisionLookup ? { formerDivisionLookup: deps.formerDivisionLookup } : {}),
		...(deps.landmarks ? { landmarks: deps.landmarks } : {}),
		...(deps.landmarks || deps.osmPlaces ? { writtenInput: input } : {}),
		...(deps.osmPlaces
			? {
					osmPlaces: deps.osmPlaces,
					osmPlaceOrder: switches.sourceOrder,
					corroboratePlaces: switches.corroborateSources,
					...(poiLookups.length ? { isAmbiguousPOIName: (name: string) => isAmbiguousPOIName(name, poiLookups) } : {}),
				}
			: {}),
	})

	// The stage picks the address points, resolves, and resolves once more when the
	// resolved country differs from the one the databases were picked for.
	const resolved = await runStage(
		rooftopResolveStage({
			resolver: deps.resolver,
			opts,
			preResolveCountry,
			regionSubdivision: subdivision,
			regionAddressPoints: regionAddressPoints ?? null,
			streetHints,
			sourceOrder: switches.sourceOrder,
			corroborateSources: switches.corroborateSources,
			...(corroborations ? { onCorroboration: recordCorroboration } : {}),
			...(deps.osmInterpolation || deps.osmDatabases
				? {
						interpolationForCountry: (country: string, probeAbsent?: boolean) =>
							interpolationForCountry(
								country,
								subdivision?.slice(0, 2).toLowerCase() === country.toLowerCase() ? (interpolation ?? null) : null,
								probeAbsent ? { probeAbsent: true } : undefined
							),
					}
				: {}),
			...(deps.databases ? { regionDatabases: deps.databases } : {}),
			...(deps.nationalDatabases ? { nationalDatabases: deps.nationalDatabases } : {}),
			...(deps.osmDatabases ? { osmDatabases: deps.osmDatabases } : {}),
		}),
		tree,
		context
	)

	let result = extractWithoutNameDroppingRescore(input, resolved, {
		...deps,
		explicitCountry: deps.defaultCountry?.source === "caller",
	})

	// Compute kind verdict over parseInput for downstream markers and fallback behavior.
	const verdict = classifyKindSync({ raw: parseInput, normalized: parseInput }, queryShape)
	const forkDeclared = (verdict.intentMarkers ?? []).some((m) => m.code === "declared_fork")

	result = await applyStreetMissFallback(result, {
		tree,
		opts,
		deps,
		input,
		forkDeclared,
		extract: extractGeocodeResult,
	})

	await applyPlusCodeOverride(result, input, resolved, { findPlace: deps.resolver.findPlace, profile: deps.profile })
	applyDIGIPINOverride(result, input, resolved, { profile: deps.profile })

	// Build intent markers from any earlier overrides plus verdict and resolve-time checks.
	const markers = [...result.intent_markers, ...(verdict.intentMarkers ?? [])]

	// Add ambiguity/coarser-answer markers when those checks fire.
	const kinds = [verdict.kind, ...verdict.alternatives.map((a) => a.kind)]

	markers.push(
		...[
			declaredAmbiguityMarker({ kinds, tree: resolved, lat: result.lat, lon: result.lon }),
			coarserAnswerMarker({
				kinds,
				// Pass only component surface fields.
				components: {
					house_number: result.house_number,
					unit: result.unit,
					street: result.street,
					postcode: result.postcode,
				},
				reachedTier: result.resolution_tier,
			}),
		].filter((marker) => marker !== null)
	)

	const hasStreetNear = buildHasStreetNear(deps, switches.sourceOrder)

	// Apply entity tiers (declared-fork rescue and the venue tier).
	applyEntityTiers(result, markers, parseInput, resolved.roots, {
		...deps,
		sourceOrder: switches.sourceOrder,
		corroborateSources: switches.corroborateSources,
		...(corroborations ? { onCorroboration: recordCorroboration } : {}),
		venueWholeNameWithStreetGeneric: switches.venueWholeNameWithStreetGeneric,
		...(hasStreetNear ? { hasStreetNear } : {}),
		kind: verdict.kind,
	})

	await applyTrailingLocalityVenueRescue(result, parseInput, resolved.roots, deps, switches.sourceOrder)

	if (corroborations?.size) {
		attachCorroboration(result, corroborations)
	}

	// Append designation markers from attached spatial layers.
	result.intent_markers = [...markers, ...layerDesignationMarkers(deps, result.lat, result.lon, verdict)]

	if (outcome) {
		result = applyOutcomeResult(result, resolved, outcome, {
			kind: verdict.kind,
			headLoaded: Boolean(tree.outcomeDistribution?.length),
			unresolved: () => extractGeocodeResult(input, tree),
		})
	}

	// Optional authoritative consult runs last and is attached beside open result.
	if (deps.authoritativeProvider) {
		const query = authoritativeQueryFrom(input, parseInput, result)

		result.authoritative = await consultAuthoritativeProvider(deps.authoritativeProvider, query)
	}

	if (deps.shapeExposureIndex !== undefined || deps.includeShapeExposure) {
		attachShapeExposureDiagnostic(result, tree, {
			index: deps.shapeExposureIndex ?? null,
			servedModel: activeClassifier.modelIdentity ?? null,
			placedCountry,
			defaultCountry: deps.defaultCountry ?? null,
		})
	}

	await finalizeLearned(result, resolved, switches, deps)

	return { result: trace.attach(result), streetFromNear: hasNearOnlyStreetTier(resolved) }
}
