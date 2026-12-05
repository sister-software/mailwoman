// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Builds the runtime pipeline: `createRuntimePipeline` composes the normalizer, the kind and locale stages,
 * a classifier, and an optional resolver and POI stage into one parse function.
 */

import { memoizeResettable } from "@mailwoman/core/async/memoize"
import {
	type AnchorRegionLookupLike,
	type CaseNormalization,
	type FSTMatcherLike,
	type LocaleHint,
	type MaskProfile,
	runPipeline,
	type StageSource,
	type MachinePreferences,
	type PipelineOpts,
	type PipelineResult,
	type POIIntent,
	type POIQueryResult,
	type RuntimePipelineStages,
	type VenueHeadStage,
} from "@mailwoman/core/pipeline"
import type { Resolver, WOFAncestor } from "@mailwoman/core/resolver"
import {
	classifyKind as defaultClassifyKind,
	createKindClassifier,
	type POIPhraseLookup,
} from "@mailwoman/kind-classifier"
import { detectLocale } from "@mailwoman/locale-hint"
import { type NeuralAddressClassifier, type ParseOpts, scriptFamilyForText } from "@mailwoman/neural"
import { groupPhrases as defaultGroupPhrases } from "@mailwoman/phrase-grouper"
import { getPOICategory, requiresBuildLocalLayer, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"
import { venueHeadLexicon } from "@mailwoman/poi-taxonomy/venue-heads"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import { queryShapeGenerationOf } from "@mailwoman/postcode/recognizer/rule-generation"
import type { StreetLocalityEvidence } from "@mailwoman/resolver"
import type { POILookup } from "@mailwoman/resolver-wof-sqlite/poi"
import { createToken, ServiceRegistry, type ServiceToken } from "async-init"
import { resolvePath, type PathBuilderLike } from "path-ts"

import { PlaceCountryService, registerPlaceCountryService } from "#default/placer"
import { registerReverseGeocoderService, ReverseGeocoderService } from "#default/reverse-geocoder"
import { registerStreetEvidenceService, StreetEvidenceService } from "#default/street-evidence"
import { $public } from "#env"
import { type GeocodeClassifier, keepsPostalMark, normalizeGeocodeInput } from "#geocode/classifier"
import { loadParsePriors, type ParsePriorArtifacts, venueHeadOptsFor } from "#geocode/parse-priors"
import { localeToCountry } from "#geocode/scope/country"
import { resolveTreeWithCountryScope } from "#geocode/scope/inferred"
import { rerankByStreetEvidence } from "#parse/kbest-street-rerank"
import { stampSpanScripts } from "#parse/span-script"
import { createPOIExecutor } from "#poi/executor"
import { createPOIIntentStage, createPOINameLookup, poiTaxonomyLookup } from "#poi/intent"

interface ReverseGeocoderLike {
	reverseGeocodeSync(
		latitude: number,
		longitude: number
	): { hierarchy: ReadonlyArray<{ id: number; name: string; placetype: string }> }
}

function buildSyncReverseGeocode(
	geocoder: ReverseGeocoderLike
): (latitude: number, longitude: number) => ReadonlyArray<WOFAncestor> | null {
	return (latitude, longitude) => {
		try {
			const { hierarchy } = geocoder.reverseGeocodeSync(latitude, longitude)

			if (!hierarchy.length) return null

			return hierarchy.map((place) => ({ placetype: place.placetype, name: place.name, wofID: place.id }))
		} catch {
			return null
		}
	}
}

/**
 * How {@link createRuntimePipeline} handles POI queries.
 *
 * - `"extract"` detects POI queries and extracts intents without executing them.
 * - `"none"` removes the POI stage.
 * - `{ poiDatabasePath }` also executes intents against a lookup opened on the first call.
 */
export type POIQueryKindSetting = "extract" | "none" | { poiDatabasePath: PathBuilderLike }

/**
 * Options for {@link createRuntimePipeline}.
 *
 * `machinePreferences`, `placeCountry`, `streetEvidence`, `fst`, `streetMorphology`
 * and `anchorRegions` take a {@link StageSource} and default to `"auto"`.
 */
export interface CreateRuntimePipelineOpts {
	/**
	 * Host locale preferences, used only when neither the caller nor the input identifies a locale.
	 *
	 * `"auto"` reads the current `Intl` defaults and `"none"` disables host inference.
	 * `MW_LOCALE` overrides both.
	 */
	machinePreferences?: StageSource<MachinePreferences>

	/**
	 * The classification stage, typically a `NeuralAddressClassifier`.
	 */
	classifier?: RuntimePipelineStages["classifier"]

	/**
	 * The resolution stage, typically a `WOFResolver` from `@mailwoman/resolver-wof-sqlite`.
	 */
	resolver?: RuntimePipelineStages["resolver"]

	/**
	 * The FST gazetteer matcher that biases emissions during classification.
	 *
	 * `"auto"` loads the classifier's `fstPath` if one exists.
	 */
	fst?: StageSource<FSTMatcherLike>

	/**
	 * The street-morphology matcher for the FST street-context check.
	 *
	 * `"auto"` loads the sealed artifact, or builds one from the bundled dictionaries,
	 * when an FST matcher is active.
	 */
	streetMorphology?: StageSource<FSTMatcherLike>

	/**
	 * The postcode-prefix lookup that gives an anchored postcode its admin ancestry.
	 *
	 * `"auto"` loads the classifier's `postcodePrefixPaths` beside an `"auto"` FST.
	 * An explicit FST without an explicit lookup runs without one.
	 */
	anchorRegions?: StageSource<AnchorRegionLookupLike>

	/**
	 * The venue-head lexicon for each parse's detected locale.
	 *
	 * `"auto"` reads the bundled table for the locale's country, with the country's street-type
	 * and country-name tests, and `"none"` runs no venue-head prior.
	 * The default is the geocode session's.
	 *
	 * @defaultValue `"auto"`
	 */
	venueHead?: StageSource<NonNullable<RuntimePipelineStages["venueHead"]>>

	/**
	 * A replacement for the default locale detector.
	 *
	 * It combines input structure, `MW_LOCALE` and machine preferences.
	 */
	detectLocale?: RuntimePipelineStages["detectLocale"]

	/**
	 * A replacement for the default kind classifier, including the POI-aware one from `poiQueryKind`.
	 */
	classifyKind?: RuntimePipelineStages["classifyKind"]

	/**
	 * A replacement for the default rule-based phrase grouper.
	 */
	groupPhrases?: RuntimePipelineStages["groupPhrases"]

	/**
	 * The coarse country placer.
	 *
	 * Its confident guess becomes a soft country prior for the resolver.
	 */
	placeCountry?: StageSource<NonNullable<RuntimePipelineStages["placeCountry"]>>

	/**
	 * The default for each call's `caseNormalization`.
	 *
	 * A per-call value overrides it.
	 *
	 * @defaultValue `"title-case"`
	 */
	caseNormalization?: CaseNormalization

	/**
	 * The default for each call's `hardCountrySafelist`.
	 *
	 * When it is unset, the resolver artifact's safelist applies, then `HARD_PLACE_COUNTRY_SAFELIST`.
	 */
	hardCountrySafelist?: ReadonlySet<string>

	/**
	 * The street-name index for the classifier's k-best street rerank.
	 *
	 * The rerank can add a confirmed street but never removes one.
	 *
	 * `"auto"` loads the bundled French index on the first call when the classifier has a span grammar.
	 */
	streetEvidence?: StageSource<StreetLocalityEvidence>

	/**
	 * Controls POI-query detection and intent extraction.
	 *
	 * @defaultValue `"extract"`
	 */
	poiQueryKind?: POIQueryKindSetting

	/**
	 * A fallback phrase lookup, consulted only when the category lexicon and the POI name lookup both miss.
	 */
	poiSemanticLookup?: POIPhraseLookup

	/**
	 * Optional runtime mask profile collector.
	 *
	 * Records each completed parse without altering pipeline output.
	 */
	profile?: MaskProfile
}

function wrapWithStreetEvidence(
	classifier: RuntimePipelineStages["classifier"],
	evidence: StreetLocalityEvidence | null
): RuntimePipelineStages["classifier"] {
	if (!classifier || !evidence) return classifier
	const grammar = (classifier as Partial<NeuralAddressClassifier>).spanGrammar

	if (!grammar) return classifier
	const inner = classifier as NeuralAddressClassifier

	return {
		parse: async (text, cOpts) =>
			(await rerankByStreetEvidence(inner, text, evidence, grammar, { parseOpts: cOpts as ParseOpts | undefined }))
				.tree,
	}
}

/**
 * Returns the prior artifact paths a classifier exposes.
 *
 * A routed classifier delegates to its primary model.
 * A bare `{ parse }` classifier exposes no paths, so the pipeline parses without FST priors.
 */
function classifierPriorArtifacts(classifier: CreateRuntimePipelineOpts["classifier"]): ParsePriorArtifacts {
	if (!classifier || typeof classifier !== "object") return {}

	const routed = classifier as { primary?: unknown }
	const source = routed.primary && typeof routed.primary === "object" ? routed.primary : classifier

	const shaped = source as {
		fstPath?: PathBuilderLike | null
		streetMorphologyPath?: string | null
		postcodePrefixPaths?: readonly string[] | null
	}

	return {
		...("fstPath" in shaped ? { fstPath: shaped.fstPath } : {}),
		...("streetMorphologyPath" in shaped ? { streetMorphologyPath: shaped.streetMorphologyPath } : {}),
		...("postcodePrefixPaths" in shaped ? { postcodePrefixPaths: shaped.postcodePrefixPaths } : {}),
	}
}

/**
 * Wraps a resolver so locale-inferred scopes use the geocode withholding rules.
 *
 * Caller-stated scopes pass through unchanged.
 */
function wrapWithCountryScope(resolver: Resolver): Resolver {
	return {
		artifactCoverage: resolver.artifactCoverage,
		...(resolver.findPlace ? { findPlace: resolver.findPlace } : {}),
		resolveTree: (tree, resolveOpts) => resolveTreeWithCountryScope(resolver, tree, resolveOpts),
	}
}

/**
 * Returns the host's locale and time zone from `Intl`, or an empty object when `Intl` fails.
 */
export function getMachinePreferences(): MachinePreferences {
	try {
		const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions()

		return {
			...(locale ? { locale } : {}),
			...(timeZone ? { timeZone } : {}),
		}
	} catch {
		return {}
	}
}

/**
 * The token of the POI database a pipeline opens for its `poiQueryKind`.
 *
 * Each pipeline defines it on its own scope, because the path is the pipeline's option.
 */
const POILookupService: ServiceToken<POILookup> = createToken("poi-lookup")

/**
 * A parse function over the full pipeline, with the scope that holds what it loaded.
 *
 * Its async disposal closes the databases the pipeline opened and releases the bundled placer:
 *
 * ```ts
 * await using pipeline = createRuntimePipeline({ classifier })
 * const result = await pipeline("350 5th Ave, New York, NY 10118")
 * ```
 *
 * A stage the caller passed in stays the caller's to close.
 */
export interface RuntimePipeline extends AsyncDisposable {
	(raw: string, runOpts?: PipelineOpts): Promise<PipelineResult>
}

/**
 * The scope a runtime pipeline builds from.
 */
export interface RuntimePipelineScope {
	/**
	 * A scope whose services the pipeline reads in place of building its own.
	 *
	 * The pipeline registers its bundled defaults in a child of this scope,
	 * and skips each one the scope provides.
	 * Several pipelines on one parent share one copy of each default the parent registered.
	 * {@linkcode registerRuntimePipelineServices} registers them.
	 *
	 * The pipeline disposes only the services it built.
	 *
	 * Absent, the pipeline builds each default it needs and disposes them with itself.
	 */
	parent?: ServiceRegistry
}

/**
 * Registers the bundled defaults a runtime pipeline loads on its first call:
 * the place-country function, the street-name index and the reverse geocoder.
 *
 * A caller that builds several pipelines registers them on one scope and passes it as each pipeline's
 * `parent`, so the scope loads each default once and closes it when the caller disposes the scope.
 * Each registration skips a service the scope or an ancestor provides.
 */
export function registerRuntimePipelineServices(registry: ServiceRegistry): void {
	registerPlaceCountryService(registry)
	registerStreetEvidenceService(registry)
	registerReverseGeocoderService(registry)
}

/**
 * Creates a production parse function that runs the full pipeline with the given stages.
 *
 * Omitted stages use bundled defaults that load on the first call, once for the pipeline's scope.
 * The placer country use is `"filter"` unless the options or the call choose otherwise.
 */
export function createRuntimePipeline(
	opts: CreateRuntimePipelineOpts = {},
	scope: RuntimePipelineScope = {}
): RuntimePipeline {
	const registry = scope.parent ? scope.parent.createChild() : new ServiceRegistry()

	// Each registration skips a service the parent scope provides.
	registerRuntimePipelineServices(registry)

	const poiQueryKind = opts.poiQueryKind ?? "extract"
	const poiQueryKindEffective = poiQueryKind !== "none"
	const machinePreferencesSource = opts.machinePreferences ?? "auto"
	const fstSource = opts.fst ?? "auto"
	const streetMorphologySource = opts.streetMorphology ?? "auto"
	const anchorRegionsSource = opts.anchorRegions ?? "auto"
	const venueHeadSource = opts.venueHead ?? "auto"
	const placeCountrySource = opts.placeCountry ?? "auto"
	const streetEvidenceSource = opts.streetEvidence ?? "auto"

	const machinePreferences =
		machinePreferencesSource === "none"
			? null
			: machinePreferencesSource === "auto"
				? getMachinePreferences()
				: machinePreferencesSource

	let poiNameLookup: POIPhraseLookup | null = null

	const poiSubjectLookup: POIPhraseLookup = (phrase, locale) => {
		const lexical = poiTaxonomyLookup(phrase, locale)

		if (lexical.length) return lexical

		const named = poiNameLookup?.(phrase, locale) ?? []

		if (named.length) return named

		return opts.poiSemanticLookup?.(phrase, locale) ?? []
	}

	// The venue-head stage for the detected locale's country: the bundled lexicon and a street-type
	// test over the morphology matcher the first call loads, so the test is built when it is called.
	const venueHeadForLocale = (locale: LocaleHint): VenueHeadStage => {
		const country = localeToCountry(locale.locale)

		return {
			venueHead: venueHeadLexicon(country ?? ""),
			venueHeadOpts: venueHeadOptsFor(stages.streetMorphology ?? null, country),
		}
	}

	const classifierShape = opts.classifier as Pick<GeocodeClassifier, "encoder" | "forInput"> | undefined
	const queryShapeGeneration = queryShapeGenerationOf(opts.classifier)

	const keepPostalMark = (raw: string): boolean =>
		keepsPostalMark(classifierShape) ||
		(!!classifierShape?.forInput && scriptFamilyForText(raw, queryShapeGeneration) === "cjk")

	const stages: RuntimePipelineStages = {
		normalize: (raw) => normalizeGeocodeInput(raw, keepPostalMark(raw) ? { encoder: "char" } : classifierShape),
		computeQueryShape: (input) => computeQueryShape(input, queryShapeGeneration),

		classifyKind:
			opts.classifyKind ??
			(poiQueryKindEffective ? createKindClassifier({ poiLexicon: poiSubjectLookup }) : defaultClassifyKind),

		groupPhrases: opts.groupPhrases ?? defaultGroupPhrases,

		classifier:
			typeof streetEvidenceSource === "object"
				? wrapWithStreetEvidence(opts.classifier, streetEvidenceSource)
				: opts.classifier,

		...(typeof fstSource === "object" ? { fst: fstSource } : {}),
		...(typeof streetMorphologySource === "object" ? { streetMorphology: streetMorphologySource } : {}),
		...(typeof anchorRegionsSource === "object" ? { anchorRegions: anchorRegionsSource } : {}),
		...(venueHeadSource === "auto"
			? { venueHead: venueHeadForLocale }
			: venueHeadSource === "none"
				? {}
				: { venueHead: venueHeadSource }),
		...(opts.resolver ? { resolver: wrapWithCountryScope(opts.resolver) } : {}),

		...(typeof placeCountrySource === "function" ? { placeCountry: placeCountrySource } : {}),

		detectLocale:
			opts.detectLocale ??
			(async (_input, shape, detectOpts) =>
				detectLocale(shape, {
					...detectOpts,
					...($public.MW_LOCALE ? { environmentLocale: $public.MW_LOCALE } : {}),
					...(machinePreferences ? { machinePreferences } : {}),
				})),
	}

	const requiresBuildLocal = (categoryID: string): boolean => {
		const category = getPOICategory(categoryID)

		return category ? requiresBuildLocalLayer(category) : false
	}

	let poiExecute: ((intent: POIIntent) => POIQueryResult) | null = poiQueryKindEffective
		? createPOIExecutor({ lookup: null, requiresBuildLocal, resolveOvertureCategories })
		: null

	if (poiQueryKindEffective) {
		stages.poiIntent = createPOIIntentStage({
			lookup: poiSubjectLookup,

			parseAnchor: (text, runOpts) =>
				runPipeline(text, { ...stages, classifyKind: defaultClassifyKind, poiIntent: undefined }, runOpts),

			execute: (intent) => poiExecute!(intent),
		})
	}

	const poiDatabasePath = typeof poiQueryKind === "object" ? poiQueryKind.poiDatabasePath : null

	if (poiDatabasePath) {
		registry.define(POILookupService, {
			build: async () => {
				const { POILookup } = await import("@mailwoman/resolver-wof-sqlite/poi")

				return new POILookup({ databasePath: resolvePath(poiDatabasePath) })
			},
		})
	}

	// Every call awaits this one load before it reads `stages`, so concurrent
	// first calls run with the same stages.
	// A load that throws clears the memo and the next call loads again.
	// Each assignment below writes the same value on a retry.
	const loadFirstCallStages = memoizeResettable(async () => {
		if (placeCountrySource === "auto") {
			const fn = await registry.resolve(PlaceCountryService)

			if (fn) {
				stages.placeCountry = fn
			}
		}

		if (poiDatabasePath) {
			try {
				// A POI database that fails to open leaves the pipeline extracting intents without executing them.
				const lookup = await registry.resolve(POILookupService)
				const reverseGeocoder = await registry.resolve(ReverseGeocoderService)

				poiNameLookup = createPOINameLookup(lookup)

				poiExecute = createPOIExecutor({
					lookup,
					requiresBuildLocal,
					resolveOvertureCategories,
					...(reverseGeocoder ? { reverseGeocode: buildSyncReverseGeocode(reverseGeocoder) } : {}),
				})
			} catch {}
		}

		if (streetEvidenceSource === "auto") {
			const grammar = (opts.classifier as Partial<NeuralAddressClassifier> | undefined)?.spanGrammar

			if (grammar) {
				const evidence = await registry.resolve(StreetEvidenceService)

				if (evidence) {
					stages.classifier = wrapWithStreetEvidence(opts.classifier, evidence)
				}
			}
		}

		if (fstSource === "auto" || streetMorphologySource === "auto") {
			const artifacts = classifierPriorArtifacts(opts.classifier)

			// A classifier without an FST artifact parses without the FST priors, as it did
			// before the loader, so a bare classifier raises no warning.
			const loaded = await loadParsePriors(artifacts, {
				gazetteerPrior: Boolean(stages.fst) || (fstSource === "auto" && Boolean(artifacts.fstPath)),
				...(stages.fst ? { fst: stages.fst } : {}),
			})

			if (fstSource === "auto" && loaded.fst) {
				stages.fst = loaded.fst
			}

			if (fstSource === "auto" && anchorRegionsSource === "auto" && loaded.anchorRegions) {
				stages.anchorRegions = loaded.anchorRegions
			}

			if (streetMorphologySource === "auto" && loaded.streetMorphology) {
				stages.streetMorphology = loaded.streetMorphology
			}
		}
	})

	const parse = async (raw: string, runOpts?: PipelineOpts): Promise<PipelineResult> => {
		await loadFirstCallStages()

		let effectiveRunOpts = runOpts

		if (opts.caseNormalization && !effectiveRunOpts?.caseNormalization) {
			effectiveRunOpts = { ...effectiveRunOpts, caseNormalization: opts.caseNormalization }
		}

		if (opts.hardCountrySafelist && !effectiveRunOpts?.hardCountrySafelist) {
			effectiveRunOpts = { ...effectiveRunOpts, hardCountrySafelist: opts.hardCountrySafelist }
		}

		const result = await runPipeline(raw, stages, effectiveRunOpts)

		stampSpanScripts(result.tree, result.normalized.normalized, queryShapeGeneration)
		opts.profile?.record(result)

		return result
	}

	return Object.assign(parse, { [Symbol.asyncDispose]: () => registry[Symbol.asyncDispose]() })
}
