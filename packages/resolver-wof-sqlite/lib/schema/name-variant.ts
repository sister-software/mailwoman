// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file ISO 15924 script detection and name-variant classification (`kind`, `attestation`, `script`)
 *   shared across WOF, Overture, GeoNames, and candidate/POI builds.
 */

import { EpistemicStatus, isNameAttestation, isNameKind, NameKind, type NameMatch } from "@mailwoman/evidence"

/**
 * ISO 15924 script codes recognized in language tags (both BCP 47 and WOF underscore forms),
 * ordered with the most common postal-address scripts first.
 */
const SCRIPT_DETECTORS: ReadonlyArray<readonly [code: string, pattern: RegExp]> = [
	["Latn", /\p{Script=Latin}/gu],
	["Hani", /\p{Script=Han}/gu],
	["Kana", /\p{Script=Katakana}/gu],
	["Hira", /\p{Script=Hiragana}/gu],
	["Hang", /\p{Script=Hangul}/gu],
	["Cyrl", /\p{Script=Cyrillic}/gu],
	["Arab", /\p{Script=Arabic}/gu],
	["Hebr", /\p{Script=Hebrew}/gu],
	["Grek", /\p{Script=Greek}/gu],
	["Deva", /\p{Script=Devanagari}/gu],
	["Thai", /\p{Script=Thai}/gu],
	["Beng", /\p{Script=Bengali}/gu],
	["Taml", /\p{Script=Tamil}/gu],
	["Telu", /\p{Script=Telugu}/gu],
	["Knda", /\p{Script=Kannada}/gu],
	["Mlym", /\p{Script=Malayalam}/gu],
	["Gujr", /\p{Script=Gujarati}/gu],
	["Guru", /\p{Script=Gurmukhi}/gu],
	["Orya", /\p{Script=Oriya}/gu],
	["Sinh", /\p{Script=Sinhala}/gu],
	["Geor", /\p{Script=Georgian}/gu],
	["Armn", /\p{Script=Armenian}/gu],
	["Khmr", /\p{Script=Khmer}/gu],
	["Laoo", /\p{Script=Lao}/gu],
	["Mymr", /\p{Script=Myanmar}/gu],
	["Tibt", /\p{Script=Tibetan}/gu],
	["Ethi", /\p{Script=Ethiopic}/gu],
	["Mong", /\p{Script=Mongolian}/gu],
]

/**
 * Explicit ISO 15924 script subtags accepted from language tags, including `Hans`/`Hant`
 * and macro-scripts (`Jpan`, `Kore`, `Hrkt`) that codepoint inspection can't distinguish.
 */
const KNOWN_SCRIPT_SUBTAGS: ReadonlySet<string> = new Set([
	...SCRIPT_DETECTORS.map(([code]) => code),
	"Hans",
	"Hant",
	"Jpan",
	"Kore",
	"Hrkt",
])

/**
 * WOF's three-letter script shorthands (`srp_lat`, `rus_cyr`) mapped to canonical ISO 15924 codes.
 */
const WOF_SCRIPT_SHORTHAND: Readonly<Record<string, string>> = {
	lat: "Latn",
	cyr: "Cyrl",
}

/**
 * Checks whether a detected text script is compatible with an explicit script subtag in a language tag.
 */
function tagScriptCompatibleWithText(tagScript: string, textScript: string | null): boolean {
	if (!textScript) return true

	if (tagScript === textScript) return true

	if ((tagScript === "Hans" || tagScript === "Hant") && textScript === "Hani") return true

	if (tagScript === "Jpan" && (textScript === "Hani" || textScript === "Kana" || textScript === "Hira")) return true

	if (tagScript === "Hrkt" && (textScript === "Kana" || textScript === "Hira")) return true

	if (tagScript === "Kore" && (textScript === "Hang" || textScript === "Hani")) return true

	return false
}

/**
 * Character length of every ISO 15924 alpha-4 script code (e.g. `Latn`, `Hant`, `Kana`).
 */
const ISO_15924_CODE_LENGTH = 4

/**
 * Extracts an explicit ISO 15924 script subtag from a BCP 47 (`zh-Hant`, `sr-Latn`) or WOF
 * (`zho_hant`, `srp_latn`, `srp_lat`) language tag, or returns `null` when none is stated.
 */
function scriptSubtagFromLanguageTag(languageTag: string | null | undefined): string | null {
	if (!languageTag) return null

	const parts = languageTag.trim().split(/[-_]/u)

	if (parts.length < 2) return null

	for (let i = 1; i < parts.length; i++) {
		const raw = parts[i]!.toLowerCase()

		if (raw.length === ISO_15924_CODE_LENGTH && /^[a-z]{4}$/u.test(raw)) {
			const canonical = raw[0]!.toUpperCase() + raw.slice(1)

			if (KNOWN_SCRIPT_SUBTAGS.has(canonical)) return canonical
		}

		const shorthand = WOF_SCRIPT_SHORTHAND[raw]

		if (shorthand) return shorthand
	}

	return null
}

/**
 * Detects the dominant ISO 15924 script of `text` by counting Unicode script characters.
 *
 * Returns `null` when `text` contains no letter belonging to a recognized script (e.g. bare digits).
 */
function dominantScriptInText(text: string): string | null {
	if (!text) return null

	let bestCode: string | null = null
	let bestCount = 0

	for (const [code, pattern] of SCRIPT_DETECTORS) {
		pattern.lastIndex = 0
		let count = 0

		while (pattern.exec(text) !== null) {
			count++
		}

		if (count > bestCount) {
			bestCount = count
			bestCode = code
		}
	}

	return bestCode
}

/**
 * Determines the ISO 15924 script code of a name surface, preferring an explicit script subtag
 * on `languageTag` when it agrees with the surface text (preserving `Hans`/`Hant` distinctions)
 * and falling back to character-level script detection on `text`.
 */
export function detectNameScript(text: string, languageTag?: string | null): string | null {
	const textScript = dominantScriptInText(text)
	const tagScript = scriptSubtagFromLanguageTag(languageTag)

	if (tagScript && tagScriptCompatibleWithText(tagScript, textScript)) {
		return tagScript
	}

	return textScript
}

/**
 * Variant classification fields stored on a `names` row.
 */
export interface NameVariantClassification {
	script: string
	kind: NameKind
	attestation: EpistemicStatus
}

/**
 * Classifies one WOF `name:<lang>_x_<privateuse>` row into script, kind, and attestation.
 *
 * - An official preferred name (`official === 1`) is `preferred` + `designated`.
 * - A preferred name in a non-official language of a known country is `exonym` + `observed`.
 * - Abbreviations, variants, colloquial, and unclassified forms are `variant` + `observed`.
 */
export function classifyWOFName(opts: {
	name: string
	language: string
	privateuse: string
	official: number
	country: string
}): NameVariantClassification {
	const script = detectNameScript(opts.name, opts.language) ?? ""
	const attestation: EpistemicStatus = opts.official === 1 ? EpistemicStatus.Designated : EpistemicStatus.Observed

	let kind: NameKind

	if (opts.language === "abbr" || opts.language === "short") {
		kind = NameKind.Variant
	} else if (opts.privateuse === "preferred") {
		kind = opts.official === 1 || !opts.country ? NameKind.Preferred : NameKind.Exonym
	} else {
		kind = NameKind.Variant
	}

	return { script, kind, attestation }
}

/**
 * Classifies one Overture Divisions `names` row (`primary` or `names.common` entry).
 */
export function classifyOvertureDivisionName(opts: {
	name: string
	language: string
	official: number
	isPrimary: boolean
}): NameVariantClassification {
	const script = detectNameScript(opts.name, opts.language) ?? ""
	const kind: NameKind = opts.isPrimary || opts.official === 1 ? NameKind.Preferred : NameKind.Exonym

	return { script, kind, attestation: EpistemicStatus.Observed }
}

/**
 * Classifies one GeoNames `names` row (`primary` or alternate-name row).
 */
export function classifyGeonamesName(opts: {
	name: string
	language: string
	privateuse: string
	official: number
	isPrimary?: boolean
}): NameVariantClassification {
	const script = detectNameScript(opts.name, opts.language) ?? ""
	const attestation: EpistemicStatus = opts.official === 1 ? EpistemicStatus.Designated : EpistemicStatus.Observed

	let kind: NameKind

	if (opts.isPrimary || opts.official === 1) {
		kind = NameKind.Preferred
	} else if (opts.privateuse === "preferred") {
		kind = NameKind.Exonym
	} else {
		kind = NameKind.Variant
	}

	return { script, kind, attestation }
}

const ATTESTATION_RANK: Readonly<Record<string, number>> = {
	[EpistemicStatus.Designated]: 3,
	[EpistemicStatus.Observed]: 2,
	[EpistemicStatus.Derived]: 1,
}

const KIND_RANK: Readonly<Record<string, number>> = {
	[NameKind.Preferred]: 7,
	[NameKind.Exonym]: 6,
	[NameKind.Variant]: 5,
	[NameKind.Transliteration]: 4,
	[NameKind.Transcription]: 3,
	[NameKind.Translation]: 2,
	[NameKind.Brand]: 1,
}

/**
 * Compares two {@link NameMatch} records by attestation strength (`designated` > `observed` > `derived`),
 * then kind specificity (`preferred` > `exonym` > `variant` > …), returning the stronger record.
 */
export function selectStrongerNameMatch(current: NameMatch | undefined, candidate: NameMatch): NameMatch {
	if (!current) return candidate

	const attDiff = (ATTESTATION_RANK[candidate.attestation] ?? 0) - (ATTESTATION_RANK[current.attestation] ?? 0)

	if (attDiff !== 0) return attDiff > 0 ? candidate : current

	const kindDiff = (KIND_RANK[candidate.kind] ?? 0) - (KIND_RANK[current.kind] ?? 0)

	if (kindDiff !== 0) return kindDiff > 0 ? candidate : current

	return current.script ? current : candidate
}

/**
 * Reconstructs a {@link NameMatch} from raw database columns.
 *
 * Returns `null` when either `kind` or `attestation` is absent or invalid,
 * so legacy rows never receive fabricated provenance.
 */
export function parseStoredNameMatch(kind: unknown, attestation: unknown, script: unknown): NameMatch | null {
	if (!isNameKind(kind) || !isNameAttestation(attestation)) return null

	const cleanScript = typeof script === "string" && script.trim().length ? script.trim() : null

	return { kind, attestation, script: cleanScript }
}
