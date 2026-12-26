// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Geographic-span script classification, UTS #39 Section 5.2 mixed-script profiling,
 * and automatic `FIX` authorization policy for learned correction routing.
 *
 * Imports no `node:` modules so it runs on Node, Workers, and browsers.
 */

import { resolveCountryISO2 } from "@mailwoman/codex/country"
import { countriesOfScript, hasCountry } from "@mailwoman/codex/country/sets"
import { COUNTRY_SCRIPTS, type ScriptCode } from "@mailwoman/codex/country/writing-systems"
import { supportTargetsFor, type SupportTarget } from "@mailwoman/codex/support"
import { isScriptCode, isWrittenInScript, parseScriptCode, unicodeScriptsOf } from "@mailwoman/registry/iso15924/codes"
import type { BCP47 } from "@mailwoman/registry/types"

import type { RankerAddressScript } from "#ranking/learned-ranker"

/**
 * Geographic delivery-point component tags inspected for correction-routing script classification.
 *
 * Excludes addressee and non-geographic fields (`venue`, `building_name`, `attention`,
 * `organization`, `house_number`, `unit`, `postcode`, and trailing UPU `country` lines).
 *
 * @public
 */
export const GEOGRAPHIC_DELIVERY_SPAN_TAGS = [
	"street",
	"locality",
	"dependent_locality",
	"district",
	"subregion",
	"region",
	"prefecture",
	"municipality",
	"block",
	"sub_block",
] as const

const STREET_SUBPART_SPAN_TAGS = ["street_prefix", "street_prefix_particle", "street_suffix"] as const

const PREMISE_TIERS: ReadonlySet<string> = new Set(["address_point", "street", "interpolated", "intersection"])

const JAPANESE_SCRIPT_COUNTRIES = countriesOfScript("Hira")

function requireScriptCode(code: string): BCP47.ScriptCode {
	const parsed = parseScriptCode(code)

	if (!parsed.ok) {
		throw new TypeError(`Invalid ISO 15924 script code "${code}": ${parsed.reason}`)
	}

	return parsed.value
}

const SCRIPT_LATN = requireScriptCode("Latn")
const SCRIPT_JPAN = requireScriptCode("Jpan")
const SCRIPT_KORE = requireScriptCode("Kore")
const SCRIPT_HANB = requireScriptCode("Hanb")

/**
 * ISO 15924 script codes corresponding to {@link RankerAddressScript} labels.
 *
 * @public
 */
export const RANKER_SCRIPT_TO_ISO15924: Readonly<Partial<Record<RankerAddressScript, BCP47.ScriptCode>>> = {
	Latin: SCRIPT_LATN,
	Cyrillic: requireScriptCode("Cyrl"),
	Arabic: requireScriptCode("Arab"),
	Han: requireScriptCode("Hani"),
	Japanese: SCRIPT_JPAN,
	Hangul: requireScriptCode("Hang"),
	Devanagari: requireScriptCode("Deva"),
	Bengali: requireScriptCode("Beng"),
	Tamil: requireScriptCode("Taml"),
	Telugu: requireScriptCode("Telu"),
	Gujarati: requireScriptCode("Gujr"),
	Kannada: requireScriptCode("Knda"),
	Malayalam: requireScriptCode("Mlym"),
	Gurmukhi: requireScriptCode("Guru"),
	Greek: requireScriptCode("Grek"),
	Hebrew: requireScriptCode("Hebr"),
	Thai: requireScriptCode("Thai"),
	Armenian: requireScriptCode("Armn"),
	Georgian: requireScriptCode("Geor"),
}

const UNICODE_SCRIPT_TO_RANKER: ReadonlyArray<{
	readonly iso: BCP47.ScriptCode
	readonly ranker: RankerAddressScript
	readonly primaryRegex: RegExp
	readonly extensionRegex: RegExp
}> = (
	[
		["Latn", "Latin"],
		["Cyrl", "Cyrillic"],
		["Arab", "Arabic"],
		["Hira", "Japanese"],
		["Kana", "Japanese"],
		["Hani", "Han"],
		["Hang", "Hangul"],
		["Deva", "Devanagari"],
		["Beng", "Bengali"],
		["Taml", "Tamil"],
		["Telu", "Telugu"],
		["Gujr", "Gujarati"],
		["Knda", "Kannada"],
		["Mlym", "Malayalam"],
		["Guru", "Gurmukhi"],
		["Grek", "Greek"],
		["Hebr", "Hebrew"],
		["Thai", "Thai"],
		["Armn", "Armenian"],
		["Geor", "Georgian"],
		["Bopo", "Other"],
		["Cher", "Other"],
	] as const
).map(([iso, ranker]) => ({
	iso: requireScriptCode(iso),
	ranker,
	primaryRegex: new RegExp(`\\p{Script=${iso}}`, "u"),
	extensionRegex: new RegExp(`\\p{Script_Extensions=${iso}}`, "u"),
}))

const COMMON_OR_INHERITED_RE = /[\p{Script=Common}\p{Script=Inherited}]/u
const UNICODE_LETTER_RE = /\p{L}/u
const NON_LATIN_LETTER_RE = /(?=\p{L})(?!\p{Script=Latin})(?!\p{Script=Common})(?!\p{Script=Inherited})/u
const TRAILING_UPU_COUNTRY_RE = /(?:[,\n;]\s*|\s+)([A-Z]{2,}(?:[\s.'-]+[A-Z]{2,})*)\s*$/u
const TOKEN_SPLIT_RE = /[\s,;:!?/\\()[\]{}"'«»「」『』【】、。，；：]+/u

/**
 * Minimum word length distinguishing uppercase UPU country names (`JAPAN`, `TAIWAN`, `USA`)
 * from two-letter regional abbreviations (`CA`, `NY`) when stripping trailing suffixes.
 */
const MIN_UPU_COUNTRY_WORD_LENGTH = 3

const JPAN_SCRIPTS: ReadonlySet<string> = new Set(unicodeScriptsOf(SCRIPT_JPAN))
const KORE_SCRIPTS: ReadonlySet<string> = new Set(unicodeScriptsOf(SCRIPT_KORE))
const HANB_SCRIPTS: ReadonlySet<string> = new Set(unicodeScriptsOf(SCRIPT_HANB))

const HIGHLY_RESTRICTIVE_SETS: readonly ReadonlySet<string>[] = [
	new Set(["Latn", ...JPAN_SCRIPTS]),
	new Set(["Latn", ...KORE_SCRIPTS]),
	new Set(["Latn", ...HANB_SCRIPTS]),
]

const SINGLE_COHERENT_SETS: readonly ReadonlySet<string>[] = [JPAN_SCRIPTS, KORE_SCRIPTS, HANB_SCRIPTS]

const CONFUSABLE_MIX_PAIRS: ReadonlyArray<readonly [string, string]> = [
	["Latn", "Cyrl"],
	["Latn", "Grek"],
	["Latn", "Cher"],
	["Cyrl", "Grek"],
]

const MODERATE_DISALLOWED_WITH_LATIN: ReadonlySet<string> = new Set(["Cyrl", "Grek", "Cher"])

/**
 * Input fields consumed by {@link classifyGeographicSpanScript}.
 *
 * @public
 */
export interface GeographicSpanScriptInput {
	readonly components?: Readonly<Record<string, string | undefined>> | null
	readonly street?: string | null
	readonly locality?: string | null
	readonly dependent_locality?: string | null
	readonly region?: string | null
	readonly countryCode?: string | null
	readonly fallbackText?: string | null
}

/**
 * Result of classifying the writing script of an address's geographic delivery-point spans.
 *
 * @public
 */
export interface GeographicSpanScriptClassification {
	readonly script: RankerAddressScript
	readonly iso15924: BCP47.ScriptCode | null
	readonly source: "geographic_spans" | "fallback_text"
	readonly spans: readonly string[]
	readonly disambiguatedByCountry: boolean
}

/**
 * Structural mixed-script profile derived from UTS #39 Section 5.2 restriction levels.
 *
 * @public
 */
export const MixedScriptProfile = {
	SingleScript: "single_script",
	ExpectedMultilingual: "expected_multilingual",
	HomoglyphSuspect: "homoglyph_suspect",
} as const

export type MixedScriptProfile = (typeof MixedScriptProfile)[keyof typeof MixedScriptProfile]

/**
 * UTS #39 Section 5.2 restriction level computed over the observed script set.
 *
 * @public
 */
export const UTS39RestrictionLevel = {
	SingleScript: "single_script",
	HighlyRestrictive: "highly_restrictive",
	ModeratelyRestrictive: "moderately_restrictive",
	MinimallyRestrictive: "minimally_restrictive",
} as const

export type UTS39RestrictionLevel = (typeof UTS39RestrictionLevel)[keyof typeof UTS39RestrictionLevel]

/**
 * Output of {@link classifyMixedScriptProfile}.
 *
 * @public
 */
export interface MixedScriptProfileResult {
	readonly mixedScriptProfile: MixedScriptProfile
	readonly restrictionLevel: UTS39RestrictionLevel
	readonly scripts: readonly BCP47.ScriptCode[]
	readonly homoglyphSuspectTokens: readonly string[]
}

/**
 * Reason code explaining why automatic `FIX` was authorized or limited to `CONFIRM`.
 *
 * @public
 */
export const CorrectionFixAuthorizationReason = {
	Authorized: "authorized",
	ScriptNotPromotedForFix: "script_not_promoted_for_fix",
	CountryScriptNotSupportedForFix: "country_script_not_supported_for_fix",
	TargetDepthBelowPremise: "target_depth_below_premise",
	NoInstalledPremiseRegister: "no_installed_premise_register",
} as const

export type CorrectionFixAuthorizationReason =
	(typeof CorrectionFixAuthorizationReason)[keyof typeof CorrectionFixAuthorizationReason]

/**
 * Input tuple evaluated by {@link evaluateCorrectionFixAuthorization}.
 *
 * @public
 */
export interface CorrectionFixAuthorizationInput {
	readonly tier?: string | null
	readonly countryCode?: string | null
	readonly inputScript: RankerAddressScript
	readonly allowedScripts?: ReadonlySet<RankerAddressScript> | null
	readonly hasInstalledAddressRegister?: boolean | null
}

/**
 * Decision returned by {@link evaluateCorrectionFixAuthorization}.
 *
 * @public
 */
export interface CorrectionFixAuthorization {
	readonly allowFix: boolean
	readonly reason: CorrectionFixAuthorizationReason
	readonly matchedSupportTarget: SupportTarget | null
}

function isSubsetOf(candidate: ReadonlySet<string>, superset: ReadonlySet<string>): boolean {
	for (const item of candidate) {
		if (!superset.has(item)) return false
	}

	return true
}

function readTargetScriptSubtag(target: SupportTarget): BCP47.ScriptCode | null {
	return target.input.split("-").find(isScriptCode) ?? null
}

function normalizeAlpha2(value: string | null | undefined): string | null {
	if (value == null) return null

	const trimmed = value.trim().toUpperCase()

	return /^[A-Z]{2}$/u.test(trimmed) ? trimmed : null
}

function stripTrailingUPUCountrySuffix(text: string): {
	readonly cleaned: string
	readonly inferredCountry: string | null
} {
	if (!NON_LATIN_LETTER_RE.test(text)) {
		return { cleaned: text, inferredCountry: null }
	}

	const match = TRAILING_UPU_COUNTRY_RE.exec(text)

	if (!match) {
		return { cleaned: text, inferredCountry: null }
	}

	const phrase = match[1]!.trim()
	const words = phrase.split(/[\s.'-]+/u).filter((word) => word.length > 0)
	const resolvedCountry = resolveCountryISO2(phrase)

	const looksLikeUPUCountryName =
		resolvedCountry != null || words.some((word) => word.length >= MIN_UPU_COUNTRY_WORD_LENGTH)

	if (!looksLikeUPUCountryName) {
		return { cleaned: text, inferredCountry: null }
	}

	const cleaned = text.slice(0, match.index).trim()

	return {
		cleaned: cleaned.length ? cleaned : text,
		inferredCountry: resolvedCountry,
	}
}

function extractGeographicDeliverySpans(input: GeographicSpanScriptInput): string[] {
	const spans: string[] = []
	const components = input.components ?? null

	const topLevelFallback: Partial<Record<(typeof GEOGRAPHIC_DELIVERY_SPAN_TAGS)[number], string | null | undefined>> = {
		street: input.street,
		locality: input.locality,
		dependent_locality: input.dependent_locality,
		region: input.region,
	}

	let hasStreetFromTopLevel = false

	for (const tag of GEOGRAPHIC_DELIVERY_SPAN_TAGS) {
		if (tag === "street") {
			const topStreet = input.street?.trim()
			const compStreet = components?.["street"]?.trim()

			if (topStreet) {
				spans.push(topStreet)
				hasStreetFromTopLevel = true
			} else if (compStreet) {
				spans.push(compStreet)
			}

			continue
		}

		const compValue = components?.[tag]?.trim()

		if (compValue) {
			spans.push(compValue)

			continue
		}

		const topValue = topLevelFallback[tag]?.trim()

		if (topValue) {
			spans.push(topValue)
		}
	}

	if (!hasStreetFromTopLevel && components != null) {
		for (const subpart of STREET_SUBPART_SPAN_TAGS) {
			const value = components[subpart]?.trim()

			if (value) {
				spans.push(value)
			}
		}
	}

	return spans
}

function classifyLetterCharacter(character: string): {
	readonly iso: BCP47.ScriptCode | null
	readonly ranker: RankerAddressScript
	readonly isKana: boolean
} {
	if (!COMMON_OR_INHERITED_RE.test(character)) {
		for (const entry of UNICODE_SCRIPT_TO_RANKER) {
			if (entry.primaryRegex.test(character)) {
				return {
					iso: entry.iso,
					ranker: entry.ranker,
					isKana: entry.iso === "Hira" || entry.iso === "Kana",
				}
			}
		}

		return { iso: null, ranker: "Other", isKana: false }
	}

	// Honor UAX #24 Script_Extensions for Common/Inherited characters such as U+30FC (`ー`).
	for (const entry of UNICODE_SCRIPT_TO_RANKER) {
		if (entry.extensionRegex.test(character)) {
			return {
				iso: entry.iso,
				ranker: entry.ranker,
				isKana: entry.iso === "Hira" || entry.iso === "Kana",
			}
		}
	}

	return { iso: null, ranker: "Other", isKana: false }
}

function countSpanScripts(spans: readonly string[]): {
	readonly counts: Map<RankerAddressScript, number>
	readonly letterCount: number
	readonly hasKana: boolean
	readonly hasHangul: boolean
} {
	const counts = new Map<RankerAddressScript, number>()
	let letterCount = 0
	let hasKana = false
	let hasHangul = false

	for (const span of spans) {
		for (const character of span) {
			if (!UNICODE_LETTER_RE.test(character)) continue

			letterCount += 1

			const classified = classifyLetterCharacter(character)

			if (classified.isKana) {
				hasKana = true
			}

			if (classified.ranker === "Hangul") {
				hasHangul = true
			}

			counts.set(classified.ranker, (counts.get(classified.ranker) ?? 0) + 1)
		}
	}

	return { counts, letterCount, hasKana, hasHangul }
}

function selectDominantScript(
	counts: ReadonlyMap<RankerAddressScript, number>,
	letterCount: number,
	hasKana: boolean,
	hasHangul: boolean,
	effectiveCountry: string | null,
	joinedText: string
): { readonly script: RankerAddressScript; readonly disambiguatedByCountry: boolean } {
	if (!letterCount) {
		return { script: "Numeric", disambiguatedByCountry: false }
	}

	const kanaCount = counts.get("Japanese") ?? 0
	const hanCount = counts.get("Han") ?? 0
	const hangulCount = counts.get("Hangul") ?? 0
	const latinCount = counts.get("Latin") ?? 0

	if (hasKana && kanaCount + hanCount >= latinCount) {
		return { script: "Japanese", disambiguatedByCountry: false }
	}

	if (hasHangul && hangulCount + hanCount >= latinCount) {
		return { script: "Hangul", disambiguatedByCountry: false }
	}

	let best: RankerAddressScript = "Other"
	let most = 0

	for (const [script, count] of counts) {
		if (count > most) {
			best = script
			most = count
		}
	}

	// Pure-Han geographic spans in Japanese-script territories (`JP`) belong to `Jpan` (`Japanese`).
	if (
		best === "Han" &&
		effectiveCountry != null &&
		hasCountry(JAPANESE_SCRIPT_COUNTRIES, effectiveCountry) &&
		isWrittenInScript(joinedText, SCRIPT_JPAN, [SCRIPT_LATN])
	) {
		return { script: "Japanese", disambiguatedByCountry: true }
	}

	return { script: best, disambiguatedByCountry: false }
}

/**
 * Classifies the writing script of an address from its geographic delivery-point spans.
 *
 * Excludes addressee and non-geographic fields (`venue`, `building_name`, `attention`,
 * `organization`, `house_number`, `unit`, `postcode`, and trailing UPU `country` spans).
 *
 * Falls back to `fallbackText` when no geographic span has letters.
 *
 * Strips trailing uppercase UPU Latin country suffixes when non-Latin letters appear.
 *
 * Disambiguates pure-`Hani` spans in `JP` (`countriesOfScript("Hira")`) to `Japanese`.
 *
 * @public
 */
export function classifyGeographicSpanScript(input: GeographicSpanScriptInput): GeographicSpanScriptClassification {
	const geoSpans = extractGeographicDeliverySpans(input)
	const geoCounts = countSpanScripts(geoSpans)

	const explicitCountry =
		normalizeAlpha2(input.countryCode) ?? resolveCountryISO2(input.components?.["country"] ?? null)

	if (geoCounts.letterCount > 0) {
		const joined = geoSpans.join(" ")

		const { script, disambiguatedByCountry } = selectDominantScript(
			geoCounts.counts,
			geoCounts.letterCount,
			geoCounts.hasKana,
			geoCounts.hasHangul,
			explicitCountry,
			joined
		)

		return {
			script,
			iso15924: RANKER_SCRIPT_TO_ISO15924[script] ?? null,
			source: "geographic_spans",
			spans: geoSpans,
			disambiguatedByCountry,
		}
	}

	const rawFallback = input.fallbackText?.trim() ?? ""
	const { cleaned, inferredCountry } = stripTrailingUPUCountrySuffix(rawFallback)
	const fallbackSpans = cleaned ? [cleaned] : []
	const fallbackCounts = countSpanScripts(fallbackSpans)
	const effectiveCountry = explicitCountry ?? inferredCountry

	const { script, disambiguatedByCountry } = selectDominantScript(
		fallbackCounts.counts,
		fallbackCounts.letterCount,
		fallbackCounts.hasKana,
		fallbackCounts.hasHangul,
		effectiveCountry,
		cleaned
	)

	return {
		script,
		iso15924: RANKER_SCRIPT_TO_ISO15924[script] ?? null,
		source: "fallback_text",
		spans: fallbackSpans,
		disambiguatedByCountry,
	}
}

function collectTokenScripts(token: string): Set<BCP47.ScriptCode> {
	const scripts = new Set<BCP47.ScriptCode>()

	for (const character of token) {
		if (!UNICODE_LETTER_RE.test(character)) continue

		const classified = classifyLetterCharacter(character)

		if (classified.iso != null) {
			scripts.add(classified.iso)
		}
	}

	return scripts
}

function tokenHasConfusableMix(tokenScripts: ReadonlySet<string>): boolean {
	if (tokenScripts.size < 2) return false

	for (const [left, right] of CONFUSABLE_MIX_PAIRS) {
		if (tokenScripts.has(left) && tokenScripts.has(right)) {
			return true
		}
	}

	return false
}

function classifyRestrictionLevel(allScripts: ReadonlySet<string>): UTS39RestrictionLevel {
	if (allScripts.size <= 1) {
		return UTS39RestrictionLevel.SingleScript
	}

	if (SINGLE_COHERENT_SETS.some((coherent) => isSubsetOf(allScripts, coherent))) {
		return UTS39RestrictionLevel.SingleScript
	}

	if (HIGHLY_RESTRICTIVE_SETS.some((allowed) => isSubsetOf(allScripts, allowed))) {
		return UTS39RestrictionLevel.HighlyRestrictive
	}

	if (allScripts.has("Latn") && allScripts.size === 2) {
		let disallowed = false

		for (const script of allScripts) {
			if (script !== "Latn" && MODERATE_DISALLOWED_WITH_LATIN.has(script)) {
				disallowed = true
			}
		}

		if (!disallowed) {
			return UTS39RestrictionLevel.ModeratelyRestrictive
		}
	}

	return UTS39RestrictionLevel.MinimallyRestrictive
}

/**
 * Classifies one string or span list under UTS #39 Section 5.2 mixed-script restriction levels.
 *
 * Cross-token combinations such as `Latn + Jpan`, `Latn + Kore`, `Latn + Hanb`,
 * `Latn + Arab/Hebr/Deva/Thai`, and cross-token Latin country or venue lines beside
 * single-script Cyrillic or Greek spans return `expected_multilingual` (or `single_script`).
 * Intra-token confusable mixing (`Latn + Cyrl`, `Latn + Grek`, `Latn + Cher`, or `Cyrl + Grek`
 * inside one word token) returns `homoglyph_suspect` with the offending tokens listed.
 *
 * @public
 */
export function classifyMixedScriptProfile(input: string | readonly string[]): MixedScriptProfileResult {
	const segments = typeof input === "string" ? [input] : input
	const allScripts = new Set<BCP47.ScriptCode>()
	const homoglyphSuspectTokens: string[] = []

	for (const segment of segments) {
		for (const rawToken of segment.split(TOKEN_SPLIT_RE)) {
			const token = rawToken.trim()

			if (!token) continue

			const tokenScripts = collectTokenScripts(token)

			for (const script of tokenScripts) {
				allScripts.add(script)
			}

			if (tokenHasConfusableMix(tokenScripts)) {
				homoglyphSuspectTokens.push(token)
			}
		}
	}

	const restrictionLevel = classifyRestrictionLevel(allScripts)
	const sortedScripts = [...allScripts].toSorted()

	if (homoglyphSuspectTokens.length) {
		return {
			mixedScriptProfile: MixedScriptProfile.HomoglyphSuspect,
			restrictionLevel: UTS39RestrictionLevel.MinimallyRestrictive,
			scripts: sortedScripts,
			homoglyphSuspectTokens,
		}
	}

	const mixedScriptProfile =
		restrictionLevel === UTS39RestrictionLevel.SingleScript
			? MixedScriptProfile.SingleScript
			: MixedScriptProfile.ExpectedMultilingual

	return {
		mixedScriptProfile,
		restrictionLevel,
		scripts: sortedScripts,
		homoglyphSuspectTokens: [],
	}
}

function findMatchingSupportTarget(countryCode: string, inputScript: RankerAddressScript): SupportTarget | null {
	const targetISO = RANKER_SCRIPT_TO_ISO15924[inputScript]

	if (!targetISO) return null

	return (
		supportTargetsFor(countryCode).find((target) => {
			const subtag = readTargetScriptSubtag(target)

			if (subtag == null) return false

			if (subtag === targetISO) return true

			const targetUnicode = unicodeScriptsOf(subtag)
			const inputUnicode = unicodeScriptsOf(targetISO)

			return inputUnicode.length > 0 && inputUnicode.every((code) => targetUnicode.includes(code))
		}) ?? null
	)
}

function countryOfficiallyWritesScript(countryCode: string, inputScript: RankerAddressScript): boolean {
	if (inputScript === "Numeric") return true

	const official = COUNTRY_SCRIPTS[countryCode]

	if (!official?.length) return false

	if (inputScript === "Japanese") {
		return official.includes("Hira") || official.includes("Kana")
	}

	if (inputScript === "Han") {
		return official.includes("Hani") && !hasCountry(JAPANESE_SCRIPT_COUNTRIES, countryCode)
	}

	if (inputScript === "Hangul") {
		return official.includes("Hang")
	}

	const iso = RANKER_SCRIPT_TO_ISO15924[inputScript]

	if (!iso) return false

	return official.includes(iso as ScriptCode)
}

/**
 * Evaluates automatic `FIX` authorization for a `(tier, countryCode, inputScript)` tuple.
 *
 * Enforces the promoted script allowlist, installed premise-register availability,
 * CLDR country-script correspondence, and `packages/codex/lib/support/targets.json`.
 *
 * Refuses automatic `FIX` on foreign-script visitor queries (`JP en-Latn`, `EG en-Latn`)
 * and on unpromoted scripts while leaving non-mutating `CONFIRM` retrieval separate.
 *
 * @public
 */
export function evaluateCorrectionFixAuthorization(input: CorrectionFixAuthorizationInput): CorrectionFixAuthorization {
	const countryCode = normalizeAlpha2(input.countryCode)
	const matchedSupportTarget = countryCode != null ? findMatchingSupportTarget(countryCode, input.inputScript) : null

	if (input.allowedScripts != null && !input.allowedScripts.has(input.inputScript)) {
		return {
			allowFix: false,
			reason: CorrectionFixAuthorizationReason.ScriptNotPromotedForFix,
			matchedSupportTarget,
		}
	}

	const isPremiseTier = input.tier != null && PREMISE_TIERS.has(input.tier.trim().toLowerCase())

	if (isPremiseTier && input.hasInstalledAddressRegister === false) {
		return {
			allowFix: false,
			reason: CorrectionFixAuthorizationReason.NoInstalledPremiseRegister,
			matchedSupportTarget,
		}
	}

	if (countryCode != null) {
		const isOfficial = countryOfficiallyWritesScript(countryCode, input.inputScript)

		if (!isOfficial && matchedSupportTarget == null) {
			return {
				allowFix: false,
				reason: CorrectionFixAuthorizationReason.CountryScriptNotSupportedForFix,
				matchedSupportTarget: null,
			}
		}

		if (
			isPremiseTier &&
			!isOfficial &&
			matchedSupportTarget != null &&
			matchedSupportTarget.depth !== "address-point" &&
			matchedSupportTarget.depth !== "street" &&
			input.hasInstalledAddressRegister !== true
		) {
			return {
				allowFix: false,
				reason: CorrectionFixAuthorizationReason.TargetDepthBelowPremise,
				matchedSupportTarget,
			}
		}
	}

	return {
		allowFix: true,
		reason: CorrectionFixAuthorizationReason.Authorized,
		matchedSupportTarget,
	}
}
