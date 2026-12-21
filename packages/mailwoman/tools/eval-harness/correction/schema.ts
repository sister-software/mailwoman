// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Typed schema and deterministic normalization helpers for grouped multilingual
 * address-correction evaluation splits.
 */

import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { foldNFKCWhitespace } from "@mailwoman/normalize/fold"
import { z } from "zod"

/**
 * Schema version written to correction split manifests and audit receipts.
 */
export const CORRECTION_SPLIT_SCHEMA_VERSION = 1

/**
 * Evaluation case categories for address standardization and correction.
 */
export const CorrectionCategory = {
	Clean: "clean",
	Colloquial: "colloquial",
	Transliterated: "transliterated",
	MixedError: "mixed_error",
	Ambiguous: "ambiguous",
	AbsentFromRegister: "absent_from_register",
	SyntheticStress: "synthetic_stress",
} as const

export type CorrectionCategory = (typeof CorrectionCategory)[keyof typeof CorrectionCategory]

/**
 * Ordered list of all correction evaluation categories.
 */
export const CORRECTION_CATEGORIES: readonly CorrectionCategory[] = [
	CorrectionCategory.Clean,
	CorrectionCategory.Colloquial,
	CorrectionCategory.Transliterated,
	CorrectionCategory.MixedError,
	CorrectionCategory.Ambiguous,
	CorrectionCategory.AbsentFromRegister,
	CorrectionCategory.SyntheticStress,
] as const

/**
 * Real evaluation split names.
 * Synthetic stress cases stay outside these splits.
 */
export const RealCorrectionSplit = {
	Train: "train",
	Dev: "dev",
	Calibration: "calibration",
	Confirm: "confirm",
} as const

export type RealCorrectionSplit = (typeof RealCorrectionSplit)[keyof typeof RealCorrectionSplit]

/**
 * Ordered list of the four real evaluation splits.
 */
export const REAL_CORRECTION_SPLITS: readonly RealCorrectionSplit[] = [
	RealCorrectionSplit.Train,
	RealCorrectionSplit.Dev,
	RealCorrectionSplit.Calibration,
	RealCorrectionSplit.Confirm,
] as const

/**
 * All split buckets written by a correction split freeze.
 */
export const CorrectionSplit = {
	...RealCorrectionSplit,
	SyntheticStress: "synthetic_stress",
} as const

export type CorrectionSplit = (typeof CorrectionSplit)[keyof typeof CorrectionSplit]

/**
 * Ordered list of every frozen split bucket, including `synthetic_stress`.
 */
export const ALL_CORRECTION_SPLITS: readonly CorrectionSplit[] = [
	...REAL_CORRECTION_SPLITS,
	CorrectionSplit.SyntheticStress,
] as const

/**
 * Whether a case's gold record is verified present in the inference atlas.
 *
 * This status is independent of {@linkcode TrainingExposureStatus}.
 */
export const AtlasSearchableStatus = {
	Searchable: "searchable",
	Absent: "absent",
	Unverified: "unverified",
} as const

export type AtlasSearchableStatus = (typeof AtlasSearchableStatus)[keyof typeof AtlasSearchableStatus]

/**
 * Known exposure of a case to model training corpora, separate from inference atlas presence.
 */
export const TrainingExposureStatus = {
	Unseen: "unseen",
	SeenInPublished: "seen_in_published",
	KnownOverlap: "known_overlap",
	Unknown: "unknown",
} as const

export type TrainingExposureStatus = (typeof TrainingExposureStatus)[keyof typeof TrainingExposureStatus]

/**
 * Permitted edit classifications for an acceptable field change.
 */
export const FieldChangeKind = {
	Formatting: "formatting",
	CanonicalRewrite: "canonical_rewrite",
	Transliteration: "transliteration",
	AliasExpansion: "alias_expansion",
	PostcodeRepair: "postcode_repair",
	LocalityRepair: "locality_repair",
	Abstain: "abstain",
} as const

export type FieldChangeKind = (typeof FieldChangeKind)[keyof typeof FieldChangeKind]

/**
 * Zod schema validating one acceptable field edit on a correction evaluation case.
 */
export const AcceptableFieldChangeSchema = z.object({
	field: z.string().min(1),
	from: z.string().nullable(),
	to: z.string().nullable(),
	kind: z.enum([
		FieldChangeKind.Formatting,
		FieldChangeKind.CanonicalRewrite,
		FieldChangeKind.Transliteration,
		FieldChangeKind.AliasExpansion,
		FieldChangeKind.PostcodeRepair,
		FieldChangeKind.LocalityRepair,
		FieldChangeKind.Abstain,
	]),
})

export type AcceptableFieldChange = z.infer<typeof AcceptableFieldChangeSchema>

/**
 * Zod schema validating expected parsed address components keyed by component tag.
 */
export const ExpectedComponentsSchema = z.record(z.string(), z.union([z.string(), z.array(z.string())]))

export type ExpectedComponents = z.infer<typeof ExpectedComponentsSchema>

/**
 * One multilingual address-correction evaluation case.
 */
export const CorrectionEvalCaseSchema = z.object({
	caseID: z.string().min(1),
	source: z.string().min(1),
	input: z.string().min(1),
	country: z.string().min(2).max(2),
	script: z.string().min(1),
	category: z.enum([
		CorrectionCategory.Clean,
		CorrectionCategory.Colloquial,
		CorrectionCategory.Transliterated,
		CorrectionCategory.MixedError,
		CorrectionCategory.Ambiguous,
		CorrectionCategory.AbsentFromRegister,
		CorrectionCategory.SyntheticStress,
	]),
	entityGroupID: z.string().min(1),
	linkedAliasGroupIDs: z.array(z.string().min(1)),
	acceptableRecordIDs: z.array(z.string().min(1)),
	expectAbstain: z.boolean(),
	acceptableFieldChanges: z.array(AcceptableFieldChangeSchema),
	expectedComponents: ExpectedComponentsSchema.nullable(),
	addressKey: z.string().min(1).nullable(),
	atlas_searchable: z.enum([
		AtlasSearchableStatus.Searchable,
		AtlasSearchableStatus.Absent,
		AtlasSearchableStatus.Unverified,
	]),
	atlasEvidence: z.string().nullable(),
	trainingExposure: z.enum([
		TrainingExposureStatus.Unseen,
		TrainingExposureStatus.SeenInPublished,
		TrainingExposureStatus.KnownOverlap,
		TrainingExposureStatus.Unknown,
	]),
	trainingExposureEvidence: z.string().nullable(),
	pinnedSplit: z
		.enum([
			RealCorrectionSplit.Train,
			RealCorrectionSplit.Dev,
			RealCorrectionSplit.Calibration,
			RealCorrectionSplit.Confirm,
		])
		.nullable()
		.optional(),
	notes: z.string().nullable(),
})

export type CorrectionEvalCase = z.infer<typeof CorrectionEvalCaseSchema>

const SCRIPT_DEFINITIONS = [
	"Latin",
	"Cyrillic",
	"Arabic",
	"Han",
	"Hiragana",
	"Katakana",
	"Hangul",
	"Devanagari",
	"Bengali",
	"Tamil",
	"Telugu",
	"Gujarati",
	"Kannada",
	"Malayalam",
	"Gurmukhi",
	"Greek",
	"Hebrew",
	"Thai",
	"Armenian",
	"Georgian",
] as const

const SCRIPT_REGEXES = SCRIPT_DEFINITIONS.map((script) => [script, new RegExp(`\\p{Script=${script}}`, "u")] as const)

/**
 * Classifies the dominant writing script of an address string.
 *
 * Hiragana and Katakana map to `Japanese`.
 * A string with Kana and Han letters maps to `Japanese` when CJK letters equal or exceed Latin letters.
 * Strings with zero Unicode letters return `Numeric`.
 */
export function classifyAddressScript(text: string): string {
	const counts = new Map<string, number>()
	let hasKana = false
	let letterCount = 0

	for (const character of text) {
		if (!/\p{L}/u.test(character)) continue

		letterCount += 1

		let matched = "Other"

		for (const [script, pattern] of SCRIPT_REGEXES) {
			if (pattern.test(character)) {
				matched = script

				break
			}
		}

		if (matched === "Hiragana" || matched === "Katakana") {
			hasKana = true
			matched = "Japanese"
		}

		counts.set(matched, (counts.get(matched) ?? 0) + 1)
	}

	if (!letterCount) return "Numeric"

	const kanaCount = counts.get("Japanese") ?? 0
	const hanCount = counts.get("Han") ?? 0
	const latinCount = counts.get("Latin") ?? 0

	if (hasKana && kanaCount + hanCount >= latinCount) {
		return "Japanese"
	}

	let best = "Other"
	let most = 0

	for (const [script, count] of counts) {
		if (count > most) {
			best = script
			most = count
		}
	}

	return best
}

/**
 * Folds an address input for cross-split text overlap detection using the repository's
 * NFKC whitespace fold and combining-mark strip.
 */
export function foldCorrectionInputText(input: string): string {
	const folded = foldKeyText(input)

	return folded || foldNFKCWhitespace(input)
}

function componentValue(components: ExpectedComponents, key: string): string {
	const raw = components[key]

	if (raw == null) return ""

	if (Array.isArray(raw)) return raw.join(" ").trim()

	return raw.trim()
}

/**
 * Computes a deterministic canonical address key from structured address components
 * or a spatial geohash fallback.
 *
 * Returns `null` when neither structured components nor a geohash identify a canonical address.
 */
export function canonicalCorrectionAddressKey(input: {
	country: string
	components?: ExpectedComponents | null
	geohash10?: string | null
}): string | null {
	const cc = input.country.trim().toLowerCase() || "zz"
	const components = input.components

	if (components != null) {
		const postcode = foldKeyText(componentValue(components, "postcode")).replaceAll(" ", "")

		const locality = foldKeyText(
			componentValue(components, "locality") || componentValue(components, "dependent_locality")
		)

		const street = foldKeyText(
			[
				componentValue(components, "street_prefix"),
				componentValue(components, "street_prefix_particle"),
				componentValue(components, "street"),
				componentValue(components, "street_suffix"),
			]
				.filter((part) => part.length > 0)
				.join(" ")
		)

		const houseNumber = foldKeyText(componentValue(components, "house_number"))
		const unit = foldKeyText(componentValue(components, "unit"))

		if (street || houseNumber || postcode) {
			return `addr:${cc}|${postcode}|${locality}|${street}|${houseNumber}|${unit}`
		}

		const region = foldKeyText(componentValue(components, "region"))
		const venue = foldKeyText(componentValue(components, "venue"))

		if (locality || region || venue) {
			return `place:${cc}|${region}|${locality}|${venue}`
		}
	}

	if (input.geohash10 != null) {
		const geohash = input.geohash10.trim().toLowerCase()

		if (geohash.length) {
			return `geo:${cc}|${geohash}`
		}
	}

	return null
}

/**
 * Extracts a canonical WOF numeric entity key (`wof:<id>`) from a source or group string when present.
 */
export function extractWOFEntityID(value: string | null | undefined): string | null {
	if (value == null) return null

	const trimmed = value.trim()

	const direct = /^wof:(\d+)$/u.exec(trimmed)

	if (direct) return `wof:${direct[1]}`

	const prefixed = /^wof-(?:admin|postalcode)-(\d+)(?:$|[+#-])/u.exec(trimmed)

	if (prefixed) return `wof:${prefixed[1]}`

	return null
}

/**
 * Normalizes a corpus group identifier by stripping augmentation and render suffixes.
 */
export function canonicalEntityGroupFromCorpusID(source: string, groupOrSourceID: string): string {
	const wofID = extractWOFEntityID(groupOrSourceID)

	if (wofID != null) return wofID

	const stripped = groupOrSourceID
		.trim()
		.replace(/[+#].*$/u, "")
		.replace(/-o\d+$/u, "")

	if (stripped.includes(":")) return stripped

	return `${source}:${stripped}`
}
