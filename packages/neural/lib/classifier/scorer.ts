// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The scorer: a `NeuralAddressClassifier` built from a weights bundle and fed every
 *   channel its model card requires, for evaluation and tools.
 */

import { ADDRESS_SYSTEM_CONVENTIONS } from "@mailwoman/codex"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { dirname, resolvePath, type PathBuilderLike } from "path-ts"
import { z } from "zod"

import { shapedKeyerObligationViolation, type AnchorLookup, type AnchorSpanMode } from "#channels/anchor-inference"
import { parseCountryLexicon, type CountryLexicon } from "#channels/country-inference"
import { parseGazetteerLexicon, type GazetteerLexicon } from "#channels/gazetteer-inference"
import { NeuralAddressClassifier } from "#classifier"
import { type ConventionsSetting, declaredClassifierConfig, type ModelCardToggle } from "#classifier/options"
import { parseSemiCRFTransitions } from "#decode/semi-markov"
import { MailwomanTokenizer } from "#input/tokenizer"
import type { AddressSystemTable } from "#labels/address-system"
import { NativeNeuralRunner, readByteStemModelBytes } from "#native-runner"
import { ONNXRunner } from "#onnx-runner"
import { inferRequiredChannelsFromInputs } from "#onnx/feeds"
import { resolveWeights, type ResolvedWeights } from "#weights"
import {
	loadAnchorLookup,
	lookupTagCapability,
	readAddressSystemsFromModelCard,
	readCapabilityManifest,
	readCRFTransitions,
	readDecoderFromModelCard,
	readEncoderFromModelCard,
	readFormatFromModelCard,
	readLabelsFromModelCard,
	readOutcomesFromModelCard,
	readRequiredChannels,
	type RequiredChannels,
} from "#weights/channels"
import { EVIDENCE_LEXICON_FAMILIES } from "#weights/lexicon"

/**
 * A scorer's channel override: `"declared"` (the default) feeds the channel and enforces
 * the card's requirement, and `"off"` ablates it even when the card requires it.
 */
export const ScorerChannelSchema = z.enum(["declared", "off"])

export type ScorerChannel = z.infer<typeof ScorerChannelSchema>

/**
 * The largest F1 drop (`maskOffF1 − maskOnF1`) a conventions mask may cause on a
 * certified tag before {@link createScorer} rejects it.
 *
 * The limit is a difference, so an unchanged F1 passes regardless of its level.
 */
export const CAPABILITY_DELTA_THRESHOLD = 0.05

/**
 * The default postcode anchor lookup used to train the shipped en-US model.
 */
export const DEFAULT_ANCHOR_LOOKUP = dataRootPath("anchor", "pilot-anchor-lookup.json")

/**
 * The default repository-relative gazetteer lexicon, generated from the codex.
 */
export const DEFAULT_GAZETTEER_LEXICON = "data/gazetteer/anchor-lexicon-v1.json"

/**
 * The default repository-relative country-surface lexicon, generated from the codex
 * and tried before the weights package's copy.
 */
export const DEFAULT_COUNTRY_LEXICON = "data/gazetteer/country-surface-lexicon-v1.json"

function createWeightsMemo(locale: string | null | undefined): () => Promise<ResolvedWeights | null> {
	let memo: Promise<ResolvedWeights | null> | null = null

	return () => (memo ??= resolveWeights(locale ? { locale } : {}).catch(() => null))
}

async function resolveDefaultLexicon(
	weightsOnce: () => Promise<ResolvedWeights | null>,
	repoCandidate: string | null,
	pick: (weights: ResolvedWeights) => string | undefined
): Promise<string | null> {
	if (repoCandidate && (await pathExists(repoCandidate))) return repoCandidate

	const resolved = await weightsOnce()

	return resolved ? (pick(resolved) ?? null) : null
}

async function resolveAnchorSource(
	pinned: PathBuilderLike | null | undefined,
	weightsOnce: () => Promise<ResolvedWeights | null>,
	spanMode: AnchorSpanMode | null
): Promise<{ path: PathBuilderLike; binary: boolean } | null> {
	if (pinned) return { path: pinned, binary: pinned.endsWith(".bin") }

	if (spanMode !== "shaped" && spanMode !== "postal" && (await pathExists(DEFAULT_ANCHOR_LOOKUP))) {
		return { path: DEFAULT_ANCHOR_LOOKUP, binary: false }
	}

	const resolved = await weightsOnce()

	if (resolved) return resolved.anchorLookupPath ?? { path: DEFAULT_ANCHOR_LOOKUP, binary: false }

	return (await pathExists(DEFAULT_ANCHOR_LOOKUP)) ? { path: DEFAULT_ANCHOR_LOOKUP, binary: false } : null
}

function streetTypeRepoCandidate(declared: RequiredChannels): string {
	return `data/gazetteer/${declared.street_type?.lexicon ?? EVIDENCE_LEXICON_FAMILIES.street_type.legacy}`
}

function fstPathEntry(fstPath: PathBuilderLike | null | undefined): { fstPath?: PathBuilderLike } {
	return fstPath ? { fstPath } : {}
}

async function addressSystemsEntry(modelCardPath: PathBuilderLike): Promise<{ addressSystems?: AddressSystemTable }> {
	const addressSystems = await readAddressSystemsFromModelCard(modelCardPath)

	return addressSystems ? { addressSystems } : {}
}

function declaredAnchorSpanMode(declared: RequiredChannels): AnchorSpanMode | null {
	return declared.anchor?.span_mode ?? null
}

function assertShapedKeyerObligation(
	lookup: AnchorLookup | null,
	spanMode: AnchorSpanMode | null,
	anchorSourcePath: PathBuilderLike | null | undefined,
	strict: boolean
): void {
	const violation = shapedKeyerObligationViolation(lookup, spanMode, anchorSourcePath ?? null)

	if (violation) {
		fail(strict, violation)
	}
}

/**
 * Deliberate departures from the model card's declared channel configuration
 * for ablations. {@link createScorer} applies them and logs a warning when they
 * change a required channel or the conventions mode.
 */
export interface ScorerOverrides {
	/**
	 * The postcode anchor channel.
	 */
	anchor?: ScorerChannel

	/**
	 * The gazetteer channel.
	 */
	gazetteer?: ScorerChannel

	/**
	 * The street-type evidence channel.
	 */
	streetType?: ScorerChannel

	/**
	 * The locality-surface evidence channel.
	 */
	localitySurface?: ScorerChannel

	/**
	 * The country channel.
	 */
	country?: ScorerChannel

	/**
	 * The conventions mode: `"declared"` (the default) follows the card, `"off"` disables
	 * conventions, and `"auto"` or a system code replaces the card's mode.
	 */
	conventions?: ConventionsSetting

	/**
	 * Punctuation-gap bridging: `"declared"` (the default) follows the card's `bridge` declaration.
	 */
	bridge?: ModelCardToggle

	/**
	 * Gazetteer suppression near postcodes: `"declared"` (the default) follows the
	 * card's `suppress_gazetteer_near_postcode` declaration.
	 */
	suppressGazetteerNearPostcode?: ModelCardToggle
}

/**
 * Options for {@link createScorer}; omitted lexicon paths resolve to repository
 * defaults first and then to the weights package's copy.
 */
export interface CreateScorerOpts {
	modelPath: PathBuilderLike

	tokenizerPath?: PathBuilderLike

	/**
	 * The model card that supplies the labels, the `requires` channel declaration
	 * and the certified capabilities.
	 */
	modelCardPath: PathBuilderLike

	/**
	 * The per-locale FST gazetteer, such as `fst-<locale>.bin`, exposed through
	 * {@link NeuralAddressClassifier.fstPath}: only the path is stored because `neural` doesn't
	 * depend on `resolver-wof-sqlite`, and without it the pipeline applies no FST bias.
	 */
	fstPath?: PathBuilderLike

	/**
	 * The postcode anchor lookup, read as a PCB1 binary when the path ends in `.bin` and as JSON otherwise.
	 *
	 * @defaultValue {@linkcode DEFAULT_ANCHOR_LOOKUP} and then to the weights package's lookup,
	 * except that a card declaring `span_mode: "shaped"` tries the weights package first.
	 */
	anchorLookupPath?: PathBuilderLike

	/**
	 * The gazetteer lexicon.
	 *
	 * @defaultValue {@linkcode DEFAULT_GAZETTEER_LEXICON} when present, followed by the weights package's copy.
	 */
	gazetteerLexiconPath?: PathBuilderLike

	/**
	 * The street-type evidence lexicon.
	 *
	 * @defaultValue the file listed on the card under `data/gazetteer/`,
	 * followed by the weights package's copy.
	 */
	streetTypeLexiconPath?: string

	/**
	 * The locality-surface evidence lexicon.
	 *
	 * @defaultValue the weights package's copy.
	 */
	localitySurfaceLexiconPath?: string

	/**
	 * The country-surface lexicon.
	 *
	 * @defaultValue {@linkcode DEFAULT_COUNTRY_LEXICON} when present, followed by the weights package's copy.
	 */
	countryLexiconPath?: string

	/**
	 * The locale of the weights package that supplies default lexicons and the anchor lookup.
	 *
	 * The model, tokenizer and card are never resolved from that package.
	 */
	locale?: string

	/**
	 * Whether to throw when a required channel cannot be fed or a conventions mask would break
	 * a certified capability, defaulting to `true`; with `false` the scorer logs and continues.
	 */
	strict?: boolean

	/**
	 * The serving tier whose certified capabilities the conventions check reads,
	 * defaulting to `"server"`; the check has no effect for a tier the card doesn't certify.
	 */
	tier?: string

	/**
	 * Deliberate ablations.
	 * The scorer logs a warning instead of throwing for them.
	 */
	overrides?: ScorerOverrides
}

class UnfedChannelError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "UnfedChannelError"
	}
}

class CapabilityViolationError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "CapabilityViolationError"
	}
}

let warnedNoCapabilities = false

async function assertConventionsRespectCapabilities(
	modelCardPath: PathBuilderLike,
	tier: string,
	strict: boolean
): Promise<void> {
	const manifest = await readCapabilityManifest(modelCardPath)

	if (!manifest) {
		if (!warnedNoCapabilities) {
			warnedNoCapabilities = true

			console.error(
				`[createScorer] model-card has no \`capabilities\` block — the conventions capability-check ` +
					`(#718/#719) is SKIPPED. Regenerate the card via \`mailwoman eval capability-manifest\` to ` +
					`certify per-tag capability and enable the check.`
			)
		}

		return
	}

	for (const [system, conventions] of Object.entries(ADDRESS_SYSTEM_CONVENTIONS)) {
		for (const tag of conventions?.forbiddenTags ?? []) {
			const cap = lookupTagCapability(manifest, tier, system, tag)

			if (!cap) continue
			const delta = cap.maskOffF1 - (cap.maskOnF1 ?? 0)

			if (delta > CAPABILITY_DELTA_THRESHOLD) {
				const maskOn = !cap.maskOnF1 ? "unmeasured (assumed 0 — hard −1e9 ban)" : String(cap.maskOnF1)

				fail(
					strict,
					`conventions forbids \`${tag}\` for system \`${system}\` but the model is certified to emit it ` +
						`(tier \`${tier}\`: maskOff F1 ${cap.maskOffF1} vs maskOn ${maskOn}; Δ=${delta.toFixed(2)} > ` +
						`${CAPABILITY_DELTA_THRESHOLD}); this mask would destroy a real capability — #718/#719. ` +
						`Either remove \`${tag}\` from the codex forbiddenTags for \`${system}\`, or re-certify the ` +
						`model and prove the mask is benign (record a maskOnF1 within ${CAPABILITY_DELTA_THRESHOLD} of maskOff).`,
					CapabilityViolationError
				)
			}
		}
	}
}

/**
 * Creates a `NeuralAddressClassifier` with the channels its model card declares.
 *
 * When the card has no `requires` block, the scorer infers channels from ONNX input names.
 * The `strict` option controls whether the scorer throws or logs when it cannot feed a
 * required channel or when a conventions mask would break a certified capability.
 */
export async function createScorer(opts: CreateScorerOpts): Promise<NeuralAddressClassifier> {
	const strict = opts.strict ?? true
	const overrides = opts.overrides ?? {}

	if (!(await pathExists(opts.modelPath))) throw new Error(`createScorer: modelPath does not exist: ${opts.modelPath}`)

	if (!(await pathExists(opts.modelCardPath))) {
		throw new Error(`createScorer: modelCardPath does not exist: ${opts.modelCardPath}`)
	}

	const { byteStem, labels, decoderOptions, outcomes, tokenizer, runner } = await loadScorerRuntime(opts)

	const declared: RequiredChannels =
		(await readRequiredChannels(opts.modelCardPath)) ?? inferRequiredChannelsFromInputs(await runner.inputNames())

	await assertConventionsRespectCapabilities(opts.modelCardPath, opts.tier ?? "server", strict)

	const declaredSpanMode = declaredAnchorSpanMode(declared)

	const weightsOnce = createWeightsMemo(opts.locale)

	const anchorSource = await resolveAnchorSource(opts.anchorLookupPath, weightsOnce, declaredSpanMode)

	const anchorRequired = declared.anchor?.required ?? false
	let postcodeAnchorLookup: AnchorLookup | null = null

	if (overrides.anchor === "off") {
		if (anchorRequired) {
			console.error(
				`[createScorer] OVERRIDE: anchor channel ABLATED (override anchor:"off") but the model-card ` +
					`declares it REQUIRED. Deliberate OOD — the model was TRAINED with the anchor channel.`
			)
		}
	} else {
		postcodeAnchorLookup =
			anchorSource && (await pathExists(anchorSource.path)) ? await loadAnchorLookup(anchorSource) : null

		if (anchorRequired && !(postcodeAnchorLookup && postcodeAnchorLookup.size)) {
			const reason = postcodeAnchorLookup
				? `parsed lookup is EMPTY (size 0)`
				: `lookup not found (tried ${anchorSource?.path ?? DEFAULT_ANCHOR_LOOKUP} + weights-package sibling)`

			fail(
				strict,
				`anchor channel is declared REQUIRED by the model-card but cannot be fed: ${reason}. ` +
					`Provide a valid --anchor-lookup, or pass overrides.anchor="off" for a deliberate ablation.`
			)
		}
	}

	const gazetteerLexiconPath =
		opts.gazetteerLexiconPath ??
		(await resolveDefaultLexicon(weightsOnce, DEFAULT_GAZETTEER_LEXICON, (weights) => weights.gazetteerLexiconPath))

	const gazetteerRequired = declared.gazetteer?.required ?? false
	let gazetteerLexicon: GazetteerLexicon | null = null

	if (overrides.gazetteer === "off") {
		if (gazetteerRequired) {
			console.error(
				`[createScorer] OVERRIDE: gazetteer channel ABLATED (override gazetteer:"off") but the ` +
					`model-card declares it REQUIRED. Deliberate OOD — the model was TRAINED with the gazetteer clue.`
			)
		}
	} else {
		gazetteerLexicon =
			gazetteerLexiconPath && (await pathExists(gazetteerLexiconPath))
				? parseGazetteerLexicon(await readLocalJSONFile(gazetteerLexiconPath))
				: null

		if (gazetteerRequired && !gazetteerLexicon) {
			fail(
				strict,
				`gazetteer channel is declared REQUIRED by the model-card but the lexicon file was not found ` +
					`at ${gazetteerLexiconPath ?? DEFAULT_GAZETTEER_LEXICON}. Provide a valid --gazetteer-lexicon, or pass ` +
					`overrides.gazetteer="off" for a deliberate ablation.`
			)
		}
	}

	const countryLexiconPath =
		opts.countryLexiconPath ??
		(await resolveDefaultLexicon(weightsOnce, DEFAULT_COUNTRY_LEXICON, (weights) => weights.countryLexiconPath))

	const countryRequired = declared.country?.required ?? false
	let countryLexicon: CountryLexicon | null = null

	if (overrides.country === "off") {
		if (countryRequired) {
			console.error(
				`[createScorer] OVERRIDE: country channel ABLATED (override country:"off") but the ` +
					`model-card declares it REQUIRED. Deliberate OOD — the model was TRAINED with the country clue.`
			)
		}
	} else {
		countryLexicon =
			countryLexiconPath && (await pathExists(countryLexiconPath))
				? parseCountryLexicon(await readLocalJSONFile(countryLexiconPath))
				: null

		if (countryRequired && !countryLexicon) {
			fail(
				strict,
				`country channel is declared REQUIRED by the model-card but the lexicon file was not found ` +
					`at ${countryLexiconPath ?? DEFAULT_COUNTRY_LEXICON}. Provide a valid --country-lexicon, or pass ` +
					`overrides.country="off" for a deliberate ablation.`
			)
		}
	}

	const streetTypeLexiconPath =
		opts.streetTypeLexiconPath ??
		(await resolveDefaultLexicon(
			weightsOnce,
			streetTypeRepoCandidate(declared),
			(weights) => weights.streetTypeLexiconPath
		))

	const streetTypeRequired = declared.street_type?.required ?? false
	let streetTypeLexicon: GazetteerLexicon | null = null

	if (overrides.streetType === "off") {
		if (streetTypeRequired) {
			console.error(
				`[createScorer] OVERRIDE: street_type channel ABLATED (override streetType:"off") but the ` +
					`model-card declares it REQUIRED. Deliberate OOD — the model was TRAINED with the bundle.`
			)
		}
	} else {
		streetTypeLexicon =
			streetTypeLexiconPath && (await pathExists(streetTypeLexiconPath))
				? parseGazetteerLexicon(await readLocalJSONFile(streetTypeLexiconPath))
				: null

		if (streetTypeRequired && !streetTypeLexicon) {
			fail(
				strict,
				`street_type channel is declared REQUIRED by the model-card but the lexicon was not found ` +
					`at ${streetTypeLexiconPath ?? "(unresolved)"}. Provide streetTypeLexiconPath, or pass ` +
					`overrides.streetType="off" for a deliberate ablation.`
			)
		}
	}

	const localitySurfaceLexiconPath =
		opts.localitySurfaceLexiconPath ??
		(await resolveDefaultLexicon(weightsOnce, null, (weights) => weights.localitySurfaceLexiconPath))

	const localitySurfaceRequired = declared.locality_surface?.required ?? false
	let localitySurfaceLexicon: GazetteerLexicon | null = null

	if (overrides.localitySurface === "off") {
		if (localitySurfaceRequired) {
			console.error(
				`[createScorer] OVERRIDE: locality_surface channel ABLATED (override localitySurface:"off") but ` +
					`the model-card declares it REQUIRED. Deliberate OOD — the model was TRAINED with the bundle.`
			)
		}
	} else {
		localitySurfaceLexicon =
			localitySurfaceLexiconPath && (await pathExists(localitySurfaceLexiconPath))
				? parseGazetteerLexicon(await readLocalJSONFile(localitySurfaceLexiconPath))
				: null

		if (localitySurfaceRequired && !localitySurfaceLexicon) {
			fail(
				strict,
				`locality_surface channel is declared REQUIRED by the model-card but the lexicon was not found ` +
					`at ${localitySurfaceLexiconPath ?? "(unresolved)"}. Provide localitySurfaceLexiconPath, or pass ` +
					`overrides.localitySurface="off" for a deliberate ablation.`
			)
		}
	}

	const conventionsRequired = declared.conventions?.required ?? false
	const declaredConventionsMode = declared.conventions?.mode ?? "auto"
	const conventionsOverride = overrides.conventions ?? "declared"

	if (conventionsOverride === "off") {
		if (conventionsRequired) {
			console.error(
				`[createScorer] OVERRIDE: conventions DISABLED (override conventions:"off") but the ` +
					`model-card declares them REQUIRED (mode "${declaredConventionsMode}").`
			)
		}
	} else if (conventionsOverride !== "declared" && conventionsOverride !== declaredConventionsMode) {
		console.error(
			`[createScorer] OVERRIDE: conventions mode set to "${conventionsOverride}" (model-card ` +
				`declares "${declaredConventionsMode}").`
		)
	}

	const declaredConfig = declaredClassifierConfig(declared, {
		addressSystemConventions: conventionsOverride,
		bridgePunctuationGaps: overrides.bridge ?? "declared",
		suppressGazetteerNearPostcode: overrides.suppressGazetteerNearPostcode ?? "declared",
	})

	assertShapedKeyerObligation(postcodeAnchorLookup, declaredSpanMode, anchorSource?.path, strict)

	return new NeuralAddressClassifier({
		...(tokenizer ? { tokenizer } : {}),
		...(byteStem ? { byteStem } : {}),
		runner,
		...fstPathEntry(opts.fstPath),
		...(labels ? { labels } : {}),
		...(await addressSystemsEntry(opts.modelCardPath)),
		...(outcomes ? { outcomes } : {}),
		...decoderOptions,
		...(declared.code_unit?.required ? { codeUnits: true } : {}),
		...(declared.route?.required ? { routeDesignators: true } : {}),
		...(postcodeAnchorLookup ? { postcodeAnchorLookup } : {}),
		...(gazetteerLexicon ? { gazetteerLexicon } : {}),
		...(countryLexicon ? { countryLexicon } : {}),
		...(streetTypeLexicon ? { streetTypeLexicon } : {}),
		...(localitySurfaceLexicon ? { localitySurfaceLexicon } : {}),
		...declaredConfig,
	})
}

function fail(strict: boolean, message: string, ErrorClass: new (message: string) => Error = UnfedChannelError): void {
	const full = `[createScorer] ${message}`

	if (strict) throw new ErrorClass(full)

	console.error(`${full}\n[createScorer] strict=false — continuing despite the violation.`)
}

async function loadScorerRuntime(opts: CreateScorerOpts) {
	const encoder = await readEncoderFromModelCard(opts.modelCardPath)

	const byteStem =
		encoder.kind === "byte-stem" ? { byteWindow: encoder.byteWindow, maxLength: encoder.maxLength } : null

	if (!byteStem && (!opts.tokenizerPath || !(await pathExists(opts.tokenizerPath)))) {
		throw new Error(`createScorer: tokenizerPath does not exist: ${opts.tokenizerPath ?? "(missing)"}`)
	}

	const modelDir = dirname(opts.modelPath)
	const crfPath = resolvePath(modelDir, "crf-transitions.json")
	const semiCRFPath = resolvePath(modelDir, "semi-crf-transitions.json")

	const [labels, format, decoder, outcomes, crf, semiCRFGrammar] = await Promise.all([
		readLabelsFromModelCard(opts.modelCardPath),
		readFormatFromModelCard(opts.modelCardPath),
		readDecoderFromModelCard(opts.modelCardPath),
		readOutcomesFromModelCard(opts.modelCardPath),
		pathExists(crfPath).then((exists) => (exists ? readCRFTransitions(crfPath) : null)),
		pathExists(semiCRFPath).then((exists) =>
			exists ? readLocalJSONFile(semiCRFPath).then(parseSemiCRFTransitions) : null
		),
	])

	const dynamicSequenceLength = format?.dynamicSequenceLength === true || byteStem !== null

	const [tokenizer, runner] = await Promise.all([
		byteStem ? undefined : MailwomanTokenizer.loadFromFile(opts.tokenizerPath!),
		byteStem
			? createScorerByteStemRunner(opts.modelPath, byteStem.maxLength)
			: ONNXRunner.create(opts.modelPath, dynamicSequenceLength ? { fixedSeqLen: null } : {}),
	])

	const decodeMode = decoder?.mode ?? (byteStem && semiCRFGrammar ? ("semi-crf" as const) : undefined)

	const decoderOptions = {
		...(decodeMode ? { decode: decodeMode } : {}),
		transitions: crf?.transitions,
		startTransitions: crf?.startTransitions,
		endTransitions: crf?.endTransitions,
		...(semiCRFGrammar ? { semiCRFGrammar } : {}),
	}

	return { byteStem, labels, decoderOptions, outcomes, tokenizer, runner }
}

async function createScorerByteStemRunner(
	modelPath: PathBuilderLike,
	maxSequenceLength: number
): Promise<NativeNeuralRunner | ONNXRunner> {
	const { bytes, nativeCompatible } = await readByteStemModelBytes(modelPath)

	if (nativeCompatible) {
		return NativeNeuralRunner.fromBytes(bytes, {
			fixedSeqLen: null,
			maxSequenceLength,
		})
	}

	return ONNXRunner.fromBytes(bytes, {
		fixedSeqLen: null,
		maxSequenceLength,
	})
}
