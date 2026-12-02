// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Reads a weights package's model card: required channels, declared files, capabilities and labels.
 */

import { readLocalBuffer, readLocalJSONFile, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { tryParsingJSON, stringifyJSON } from "@mailwoman/core/values/json"
import { PostcodeBinaryLookup } from "@mailwoman/postcode/binary-resolver"
import { QueryShapeGeneration } from "@mailwoman/postcode/recognizer/rule-generation"
import { type PathBuilderLike, resolvePath } from "path-ts"

import {
	type AnchorLookup,
	type AnchorSpanMode,
	BinaryAnchorLookup,
	parseAnchorLookup,
} from "#channels/anchor-inference"
import {
	parseModelCardDecoder,
	parseModelCardFormat,
	type ModelCardDecoder,
	type ModelCardFormat,
} from "#classifier/options"
import { type CRFTransitions, parseCRFTransitions } from "#decode/viterbi"
import { type EncoderDescriptor, encoderDescriptorFromCard } from "#input/char-encoder"
import { type AddressSystemTable, parseAddressSystemTable } from "#labels/address-system"
import { type OutcomeTable, parseOutcomeTable } from "#outcome/table"

/**
 * The `requires` block of a `model-card.json`, which declares the channel
 * configuration the model trained with.
 *
 * `createScorer` fails when a required channel cannot be fed.
 * A missing channel counts as not required.
 */
export interface RequiredChannels {
	/**
	 * The postcode-anchor channel.
	 *
	 * `span_mode` declares which substrings the runtime looks up.
	 * Omit it or use `alnum-run` for most models.
	 *
	 * Use `shaped` or `postal` only for a model trained against a lookup with
	 * letter-containing keys (see `AnchorSpanMode`).
	 * A model trained with `anchor_paint_mode: postal` declares `postal`.
	 *
	 * A mismatch in either direction changes which postcodes get anchored.
	 */
	anchor?: { required: boolean; span_mode?: AnchorSpanMode }
	/**
	 * The gazetteer channel.
	 */
	gazetteer?: { required: boolean }
	/**
	 * The country channel.
	 */
	country?: { required: boolean }
	/**
	 * The address-system conventions.
	 * `mode` mirrors `ParseOpts.addressSystemConventions`.
	 */
	conventions?: { required: boolean; mode?: "auto" | string }
	/**
	 * The punctuation-gap span bridge.
	 */
	bridge?: { required: boolean }
	/**
	 * Whether the gazetteer channel is zeroed next to postcode-anchor hits.
	 */
	suppress_gazetteer_near_postcode?: boolean
	/**
	 * Whether `inputMode: "formatted"` suppresses `street_type` and `locality_surface` lexicons.
	 *
	 * Defaults to `true` for v8 models and `false` for v9 `byte-stem` models.
	 */
	input_mode_suppression?: boolean
	/**
	 * The street-type evidence channel.
	 *
	 * `lexicon` names the lexicon generation the model trained against.
	 * See {@linkcode EVIDENCE_LEXICON_FAMILIES}.
	 */
	street_type?: { required: boolean; lexicon?: string }
	/**
	 * The locality-surface evidence channel.
	 *
	 * `lexicon` names the lexicon generation the model trained against.
	 * See {@linkcode EVIDENCE_LEXICON_FAMILIES}.
	 */
	locality_surface?: { required: boolean; lexicon?: string }
	/**
	 * The code-unit channel (#2845), computed from the raw surface with no lexicon.
	 */
	code_unit?: { required: boolean }
	/**
	 * The route-designator channel (#3647), computed from the compiled `route` family without a lexicon.
	 */
	route?: { required: boolean }
	/**
	 * The `outcome_hint` input.
	 *
	 * The graph declares it as required.
	 * A runtime that feeds no value for it can't run the graph.
	 */
	outcome_hint?: { required: boolean }
	/**
	 * The generation of the query-shape rules the model trained beside.
	 *
	 * Absent or `legacy` selects the original thirteen postcode patterns,
	 * ten scripts and accidental behaviors.
	 * Model 10.8.0 trained with them.
	 *
	 * `postal` selects postcode hits from the postal family, every Unicode script and the specified behavior.
	 */
	query_shape?: QueryShapeGeneration
}

/**
 * The `files` keys under which a model card lists its postcode anchor artifact, in preference order.
 *
 * The PCB1 binary (`postcode-<cc>.bin`) comes first, then the older JSON lookup.
 */
export const ANCHOR_ARTIFACT_CARD_KEYS = ["postcode_anchor", "anchor_lookup"] as const

/**
 * A file listed by a package's own model card, plus whether that file exists.
 */
export interface DeclaredArtifact {
	/**
	 * The `files` key, such as `postcode_anchor`.
	 */
	key: string
	/**
	 * The filename exactly as the card gives it, such as `postcode-us.bin`.
	 */
	file: string
	/**
	 * {@link DeclaredArtifact.file} resolved against `packageDir`.
	 */
	path: string
	present: boolean
}

/**
 * Returns the first of `keys` that a weights package's own `model-card.json` lists under `files`.
 *
 * The `files` block states what this package should contain.
 * The `requires` block describes the trained encoder.
 * Overlays share that encoder with their base model.
 *
 * An overlay may therefore require a channel and still deliberately ship no artifact for it.
 *
 * Only the package's own card is read.
 * An overlay without a card makes no claim about its files and mustn't inherit the base package's list.
 *
 * @returns `null` when the package has no card, the card has no `files` block,
 * or none of `keys` appears there.
 */
export async function readDeclaredArtifactFile(
	packageDir: PathBuilderLike | null | undefined,
	keys: readonly string[] = ANCHOR_ARTIFACT_CARD_KEYS
): Promise<DeclaredArtifact | null> {
	if (!packageDir) return null

	const cardPath = resolvePath(packageDir, "model-card.json")

	if (!(await pathExists(cardPath))) return null

	let parsed: unknown

	try {
		parsed = tryParsingJSON(await readLocalTextFile(cardPath))
	} catch {
		return null
	}

	const files = (parsed as { files?: unknown } | null)?.files

	if (typeof files !== "object" || !files || Array.isArray(files)) return null

	for (const key of keys) {
		const file = (files as Record<string, unknown>)[key]

		// Cards record a deliberate absence in a `$comment_*` key, so only a plain filename counts.
		if (typeof file !== "string" || !file || file.startsWith("$")) continue

		const path = resolvePath(packageDir, file)

		return { key, file, path, present: await pathExists(path) }
	}

	return null
}

/**
 * Reads a `model-card.json` into a plain object.
 *
 * It returns `null` when the card is absent, unreadable or not an object.
 * Each caller validates its own field and throws when that field is present but malformed.
 */
async function readModelCardObject(
	modelCardPath: PathBuilderLike | null | undefined
): Promise<Record<string, unknown> | null> {
	if (!modelCardPath || !(await pathExists(modelCardPath))) return null
	let raw: string

	try {
		raw = await readLocalTextFile(modelCardPath)
	} catch {
		return null
	}

	const parsed = tryParsingJSON(raw)

	if (typeof parsed !== "object" || !parsed) return null

	return parsed as Record<string, unknown>
}

/**
 * Loads an `AnchorLookup` from a PCB1 binary or a JSON lookup.
 */
export async function loadAnchorLookup(source: { path: PathBuilderLike; binary: boolean }): Promise<AnchorLookup> {
	return source.binary
		? new BinaryAnchorLookup([new PostcodeBinaryLookup(new Uint8Array(await readLocalBuffer(source.path)))])
		: parseAnchorLookup(await readLocalJSONFile(source.path))
}

/**
 * A soft-feature channel that `loadFromWeights` can find required but unfed.
 */
export type UnfedChannel = "anchor" | "gazetteer" | "country" | "street_type" | "locality_surface"

/**
 * One required channel that `loadFromWeights` couldn't feed, as the loaded classifier reports it.
 *
 * The console warning is deduplicated per process.
 * This record is kept on every classifier it applies to, so a caller that must
 * refuse a degraded parse reads it rather than the log.
 */
export interface UnfedChannelReport {
	channel: UnfedChannel
	/**
	 * The weights package directory, or the resolution source when no directory was resolved.
	 */
	weightsPackage: string
	/**
	 * Why the channel is unfed, such as the declared file that's missing.
	 */
	detail: string
}

/**
 * The process-wide set of `<channel>:<package>` keys already warned about.
 */
const warnedUnfedChannels = new Set<string>()

/**
 * Returns a function that logs an error when a required channel of one weights package cannot be fed.
 *
 * The parse still runs with the channel off.
 * Warnings are deduplicated per channel and package, because one process can load
 * several packages and each message must identify the package that degraded.
 *
 * @param weightsPackage The package identifier for the message, such as the locale and resolved directory.
 */
export function unfedChannelWarner(weightsPackage: string): (channel: UnfedChannel, detail: string) => void {
	return (channel, detail) => {
		const key = `${channel}:${weightsPackage}`

		if (warnedUnfedChannels.has(key)) return
		warnedUnfedChannels.add(key)

		console.error(
			`[mailwoman/neural] loadFromWeights ${weightsPackage}: the model-card declares the ${channel} channel ` +
				`REQUIRED but ${detail} — running ${channel}-OFF for THIS package, parses degraded (train/inference ` +
				`mismatch). Ship the ${channel} artifact in that weights package (postcode-<cc>.bin / ` +
				`anchor-lexicon-v1.json), or pass an explicit lookup.`
		)
	}
}

/**
 * Returns the reason an unfed anchor channel deserves a warning for this package, or `null` when it doesn't.
 *
 * A package whose card lists an anchor file that's missing or empty is broken, so it gets a warning.
 * A package whose card lists no anchor file has chosen not to ship one, so it gets none.
 *
 * The `requires` block cannot decide this because overlays inherit it from the base model.
 */
export async function unfedAnchorDetail(packageDir: PathBuilderLike | null | undefined): Promise<string | null> {
	const declared = await readDeclaredArtifactFile(packageDir)

	if (!declared) return null

	return declared.present
		? `its declared files.${declared.key} (${declared.file}) parsed EMPTY`
		: `its card declares files.${declared.key} = ${declared.file}, which is NOT in the package`
}

/**
 * Reads the `encoder` block from a model card file with `encoderDescriptorFromCard`.
 */
export async function readEncoderFromModelCard(
	modelCardPath: PathBuilderLike | null | undefined
): Promise<EncoderDescriptor> {
	return encoderDescriptorFromCard(await readModelCardObject(modelCardPath), modelCardPath?.toString() ?? "model card")
}

/**
 * Reads the `requires` block from a `model-card.json`.
 *
 * It returns `null` when the card is absent, unreadable or has no `requires` field.
 * Callers then infer the required channels with `inferRequiredChannelsFromInputs`.
 *
 * @throws When the field is present but malformed, such as a channel entry with a non-boolean `required`.
 */
export async function readRequiredChannels(
	modelCardPath: PathBuilderLike | null | undefined
): Promise<RequiredChannels | null> {
	const card = await readModelCardObject(modelCardPath)

	if (!card) return null
	const requires = card.requires

	if (!requires) return null

	if (typeof requires !== "object" || !requires || Array.isArray(requires)) {
		throw new Error(
			`model-card.json at ${modelCardPath} has a malformed \`requires\` field — ` +
				`expected an object, got ${stringifyJSON(requires)}.`
		)
	}

	const obj = requires as Record<string, unknown>

	// Each channel entry that's present must have a boolean `required` field.
	for (const channel of [
		"anchor",
		"gazetteer",
		"country",
		"conventions",
		"bridge",
		"street_type",
		"locality_surface",
	] as const) {
		const entry = obj[channel]

		if (!entry) continue

		if (typeof entry !== "object" || !entry || typeof (entry as { required?: unknown }).required !== "boolean") {
			throw new Error(
				`model-card.json at ${modelCardPath} has a malformed \`requires.${channel}\` entry — ` +
					`expected { required: boolean }, got ${stringifyJSON(entry)}.`
			)
		}
	}

	// A non-string lexicon name would silently fall back to the older default filename, so it throws.
	for (const channel of ["street_type", "locality_surface"] as const) {
		const lexicon = (obj[channel] as { lexicon?: unknown } | undefined)?.lexicon

		if (lexicon && typeof lexicon !== "string") {
			throw new Error(
				`model-card.json at ${modelCardPath} has a malformed \`requires.${channel}.lexicon\` — ` +
					`expected a filename string, got ${stringifyJSON(lexicon)}.`
			)
		}
	}

	// An unrecognized span mode would anchor the wrong spans without any error, so it throws.
	const anchorSpanMode = (obj.anchor as { span_mode?: unknown } | undefined)?.span_mode

	if (anchorSpanMode && anchorSpanMode !== "alnum-run" && anchorSpanMode !== "shaped" && anchorSpanMode !== "postal") {
		throw new Error(
			`model-card.json at ${modelCardPath} has a malformed \`requires.anchor.span_mode\` — ` +
				`expected "alnum-run", "shaped" or "postal", got ${stringifyJSON(anchorSpanMode)}.`
		)
	}

	// An unknown generation would run the wrong rules without any error, so it throws.
	const queryShape = obj.query_shape

	if (
		queryShape !== undefined &&
		queryShape !== QueryShapeGeneration.Legacy &&
		queryShape !== QueryShapeGeneration.Postal
	) {
		throw new Error(
			`model-card.json at ${modelCardPath} has a malformed \`requires.query_shape\` — ` +
				`expected "legacy" or "postal", got ${stringifyJSON(queryShape)}.`
		)
	}

	if (obj.suppress_gazetteer_near_postcode && typeof obj.suppress_gazetteer_near_postcode !== "boolean") {
		throw new Error(
			`model-card.json at ${modelCardPath} has a malformed \`requires.suppress_gazetteer_near_postcode\` ` +
				`field — expected a boolean, got ${stringifyJSON(obj.suppress_gazetteer_near_postcode)}.`
		)
	}

	if (obj.input_mode_suppression != null && typeof obj.input_mode_suppression !== "boolean") {
		throw new Error(
			`model-card.json at ${modelCardPath} has a malformed \`requires.input_mode_suppression\` ` +
				`field — expected a boolean, got ${stringifyJSON(obj.input_mode_suppression)}.`
		)
	}

	return requires as RequiredChannels
}

/**
 * One tag's certified capability for one tier and address system in the capability manifest.
 */
export interface TagCapability {
	/**
	 * The measured per-tag exact-match F1, in percent, with the conventions mask off.
	 */
	maskOffF1: number
	/**
	 * The measured per-tag F1, in percent, with the mask on.
	 *
	 * It is recorded only for tags that some codex `forbiddenTags` list masks,
	 * because only the delta check reads it.
	 */
	maskOnF1?: number
}

/**
 * The `capabilities` block of a `model-card.json`, shaped as `capabilities[tier][system][tag]`.
 *
 * The tiers are `server` (anchor and gazetteer channels) and `pocket` (anchor only).
 * `createScorer` reads the block to reject a conventions mask that would forbid
 * a tag the model is certified to emit.
 * Readers ignore a `$comment` key beside the tier keys.
 */
export type CapabilityManifest = Record<string, Record<string, Record<string, TagCapability>>>

/**
 * Reads the `capabilities` block from a `model-card.json`.
 *
 * It returns `null` when the card is absent, unreadable or has no `capabilities` field.
 * The delta check is then skipped.
 *
 * Malformed cells inside the block are ignored by `lookupTagCapability`.
 *
 * @throws When the field is present but isn't an object.
 */
export async function readCapabilityManifest(
	modelCardPath: PathBuilderLike | null | undefined
): Promise<CapabilityManifest | null> {
	const card = await readModelCardObject(modelCardPath)

	if (!card) return null
	const capabilities = card.capabilities

	if (!capabilities) return null

	if (typeof capabilities !== "object" || !capabilities || Array.isArray(capabilities)) {
		throw new Error(
			`model-card.json at ${modelCardPath} has a malformed \`capabilities\` field — ` +
				`expected an object, got ${stringifyJSON(capabilities)}.`
		)
	}

	return capabilities as CapabilityManifest
}

/**
 * Returns `capabilities[tier][system][tag]`, or `null` for a missing or malformed cell.
 *
 * The scorer treats an uncertified tag as safe to mask.
 */
export function lookupTagCapability(
	manifest: CapabilityManifest | null,
	tier: string,
	system: string,
	tag: string
): TagCapability | null {
	const tierCell = manifest?.[tier]

	if (!tierCell || typeof tierCell !== "object") return null
	const systemCell = tierCell[system]

	if (!systemCell || typeof systemCell !== "object") return null
	const cap = systemCell[tag]

	if (!cap || typeof cap !== "object" || typeof (cap as TagCapability).maskOffF1 !== "number") return null

	return cap as TagCapability
}

/**
 * Reads learned CRF transition scores from `crf-transitions.json`.
 *
 * @returns `null` when the file is missing or malformed.
 * Callers then use only the structural BIO mask.
 */
export async function readCRFTransitions(crfPath: PathBuilderLike | null | undefined): Promise<CRFTransitions | null> {
	if (!crfPath || !(await pathExists(crfPath))) return null
	let raw: string

	try {
		raw = await readLocalTextFile(crfPath)
	} catch {
		return null
	}

	return parseCRFTransitions(tryParsingJSON(raw))
}

/**
 * Reads the `labels` array from a `model-card.json` file.
 *
 * It returns `null` when the file is missing, unreadable or has no `labels` field.
 * Callers then use their built-in default labels.
 *
 * @throws When `labels` is present but isn't a non-empty array of strings.
 */
export async function readLabelsFromModelCard(
	modelCardPath: PathBuilderLike | null | undefined
): Promise<readonly string[] | null> {
	const card = await readModelCardObject(modelCardPath)

	if (!card) return null
	const labels = card.labels

	if (!labels) return null

	if (!Array.isArray(labels) || !labels.length || !labels.every((l) => typeof l === "string")) {
		throw new Error(
			`model-card.json at ${modelCardPath} has a malformed \`labels\` field — ` +
				`expected a non-empty array of strings, got ${stringifyJSON(labels)}.`
		)
	}

	return Object.freeze(labels.slice()) as readonly string[]
}

/**
 * Reads the `address_systems` table from a `model-card.json` file.
 *
 * It returns `null` when the file is missing or the card has no such field.
 * That covers every model trained without the address-system head or the locale hint.
 *
 * @throws When the field is present but malformed.
 */
export async function readAddressSystemsFromModelCard(
	modelCardPath: PathBuilderLike | null | undefined
): Promise<AddressSystemTable | null> {
	const card = await readModelCardObject(modelCardPath)

	return card ? parseAddressSystemTable(card.address_systems, String(modelCardPath)) : null
}

/**
 * Reads the `outcomes` block from a `model-card.json` file.
 *
 * It returns `null` when the file is missing or the card has no such field,
 * as for every model trained without the outcome hint or head.
 *
 * @throws When the field is present but malformed.
 */
export async function readOutcomesFromModelCard(
	modelCardPath: PathBuilderLike | null | undefined
): Promise<OutcomeTable | null> {
	const card = await readModelCardObject(modelCardPath)

	return card ? parseOutcomeTable(card.outcomes, String(modelCardPath)) : null
}

/**
 * Reads the optional `format` block (`format.dynamic_sequence_length`) from a `model-card.json` file.
 */
export async function readFormatFromModelCard(
	modelCardPath: PathBuilderLike | null | undefined
): Promise<ModelCardFormat | null> {
	const card = await readModelCardObject(modelCardPath)

	return card ? parseModelCardFormat(card.format, String(modelCardPath)) : null
}

/**
 * Reads the optional `decoder` block (`decoder.mode`) from a `model-card.json` file.
 */
export async function readDecoderFromModelCard(
	modelCardPath: PathBuilderLike | null | undefined
): Promise<ModelCardDecoder | null> {
	const card = await readModelCardObject(modelCardPath)

	return card ? parseModelCardDecoder(card.decoder, String(modelCardPath)) : null
}

/**
 * Returns whether a directory holds a package's binaries.
 *
 * The binaries are `model.onnx` plus either `tokenizer.model`, the declared character
 * vocabulary (for a character encoder), or no vocabulary artifact (for a `byte-stem` encoder).
 */
export async function packageHasBinaries(dir: PathBuilderLike): Promise<boolean> {
	if (!(await pathExists(resolvePath(dir, "model.onnx")))) return false

	if (await pathExists(resolvePath(dir, "tokenizer.model"))) return true

	const cardPath = resolvePath(dir, "model-card.json")
	const encoder = await readEncoderFromModelCard(cardPath)

	if (encoder.kind === "char") return pathExists(resolvePath(dir, encoder.charVocab))

	if (encoder.kind === "byte-stem") return true

	await assertNoOrphanedCharVocab(dir, cardPath)

	return false
}

/**
 * Throws when a directory has a character vocabulary but its card declares no character encoder.
 *
 * Without this check, the package would load as a Latin model and silently
 * mis-parse every line in its script.
 */
async function assertNoOrphanedCharVocab(dir: PathBuilderLike, cardPath: PathBuilderLike): Promise<void> {
	if (!(await pathExists(resolvePath(dir, "char-vocab.json")))) return

	throw new Error(
		`${dir}: char-vocab.json is present but ${cardPath} declares no char encoder — the model card is missing or ` +
			"does not carry an `encoder` block, so this package would load as a Latin model and mis-parse every line " +
			"its script covers."
	)
}

/**
 * Returns the path of the character vocabulary file.
 *
 * It prefers the package's own copy, followed by the base package's copy shared by an overlay.
 * When neither exists, it returns the package path so the missing-file error shows where it looked.
 */
export async function resolveCharVocab(
	packageDir: PathBuilderLike,
	baseDir: PathBuilderLike | null,
	fileName: string
): Promise<string> {
	const own = resolvePath(packageDir, fileName)

	if (await pathExists(own)) return own

	if (baseDir) {
		const base = resolvePath(baseDir, fileName)

		if (await pathExists(base)) return base
	}

	return own
}
