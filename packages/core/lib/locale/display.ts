// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Framework-neutral locale display formatting, Han-script resolution, matching, and sorting.
 *
 * Uses standard `Intl` APIs with zero Node builtins so it runs in Node, browsers, and edge runtimes.
 */

/**
 * Han script subtags distinguishing Simplified and Traditional Chinese.
 *
 * @public
 */
export const HanScriptTag = {
	Simplified: "Hans",
	Traditional: "Hant",
} as const

/**
 * Han script subtag union (`"Hans"` or `"Hant"`).
 *
 * @public
 */
export type HanScriptTag = (typeof HanScriptTag)[keyof typeof HanScriptTag]

const HAN_LANGUAGE_TAGS: ReadonlySet<string> = new Set(["zh-Hans", "zh-Hant"])

const ZH_REGION_TO_HAN_SCRIPT: ReadonlyMap<string, HanScriptTag> = new Map([
	["TW", HanScriptTag.Traditional],
	["HK", HanScriptTag.Traditional],
	["MO", HanScriptTag.Traditional],
	["CN", HanScriptTag.Simplified],
	["SG", HanScriptTag.Simplified],
	["MY", HanScriptTag.Simplified],
])

const DEFAULT_SPECIAL_LOCALE_FALLBACKS: ReadonlyMap<string, string> = new Map([
	["en", "English"],
	["zh-Hans", "Chinese (Simplified)"],
	["zh-Hant", "Chinese (Traditional)"],
	["ja", "Japanese"],
	["ja-JP", "Japanese"],
	["ko", "Korean"],
	["ko-KR", "Korean"],
])

/**
 * Locale tag paired with its reader-localized name and its native autonym.
 *
 * @public
 */
export type LocaleDisplay<T extends string = string> = [
	locale: T,
	localizedDisplayName: string,
	relativeDisplayName: string,
]

/**
 * Options controlling {@link formatLocaleDisplayNames}.
 *
 * @public
 */
export interface FormatLocaleDisplayOptions {
	languageNames?: Intl.DisplayNames
	collatorOptions?: Intl.CollatorOptions
	specialFallbacks?: ReadonlyMap<string, string>
}

const localeCache = new Map<string, Intl.Locale | null>()

/**
 * Parses a BCP 47 locale tag with memoization, returning `null` for invalid tags.
 *
 * @public
 */
export function safeParseLocale(candidate: string): Intl.Locale | null {
	if (localeCache.has(candidate)) {
		return localeCache.get(candidate) ?? null
	}

	let locale: Intl.Locale | null = null

	try {
		locale = new Intl.Locale(candidate)
	} catch {
		// Invalid or unsupported BCP 47 locale identifier.
	}

	localeCache.set(candidate, locale)

	return locale
}

/**
 * Reports whether a locale tag denotes a Han-script Chinese variant (`zh-Hans` or `zh-Hant`).
 *
 * @public
 */
export function isHanLanguageTag(languageTag: string): boolean {
	if (HAN_LANGUAGE_TAGS.has(languageTag)) return true

	const parsed = safeParseLocale(languageTag)

	return (
		parsed?.language === "zh" &&
		(parsed.script === HanScriptTag.Simplified || parsed.script === HanScriptTag.Traditional)
	)
}

/**
 * Reports whether a locale tag belongs to the CJK group (Chinese, Japanese, or Korean).
 *
 * @public
 */
export function isCJKLanguageTag(languageTag: string): boolean {
	const parsed = safeParseLocale(languageTag)
	const primary = parsed?.language ?? languageTag.split(/[-_]/)[0]?.toLowerCase()

	return primary === "zh" || primary === "ja" || primary === "ko"
}

/**
 * Resolves a parsed Chinese `Intl.Locale` to `"Hans"` or `"Hant"`.
 *
 * Checks explicit script subtags, regional conventions, and `maximize()`, defaulting to `"Hans"`.
 *
 * @public
 */
export function resolveChineseScript(locale: Intl.Locale): HanScriptTag {
	if (locale.script === HanScriptTag.Traditional || locale.script === HanScriptTag.Simplified) {
		return locale.script
	}

	const viaRegion = locale.region ? ZH_REGION_TO_HAN_SCRIPT.get(locale.region) : undefined

	if (viaRegion) return viaRegion

	try {
		const maximized = locale.maximize()

		if (maximized.script === HanScriptTag.Traditional || maximized.script === HanScriptTag.Simplified) {
			return maximized.script
		}
	} catch {
		// `maximize()` unavailable or failed for this tag.
	}

	return HanScriptTag.Simplified
}

function resolveChineseScriptFromText(candidate: string): HanScriptTag {
	if (/[-_]hant\b/i.test(candidate)) return HanScriptTag.Traditional

	if (/[-_]hans\b/i.test(candidate)) return HanScriptTag.Simplified

	if (/[-_](?:tw|hk|mo)\b/i.test(candidate)) return HanScriptTag.Traditional

	return HanScriptTag.Simplified
}

/**
 * Matches a single candidate BCP 47 tag against a list of supported locale tags.
 *
 * Resolves Chinese region tags (`zh-TW`, `zh-HK`, `zh-CN`) to `zh-Hant` or `zh-Hans`
 * and checks exact normalized tags before falling back to primary language subtags.
 *
 * @public
 */
export function getBestMatchLocale<T extends string>(
	candidate: string,
	supportedLocales: readonly T[],
	sourceLocale?: T
): T | null {
	const normalized = candidate.trim()

	if (!normalized) return null

	const exact = supportedLocales.find((tag) => tag.toLowerCase() === normalized.toLowerCase())

	if (exact) return exact

	const locale = safeParseLocale(normalized)
	const language = locale?.language ?? normalized.split(/[-_]/)[0]?.toLowerCase() ?? ""

	if (sourceLocale && supportedLocales.includes(sourceLocale)) {
		const sourceLanguage = safeParseLocale(sourceLocale)?.language ?? sourceLocale.split(/[-_]/)[0]?.toLowerCase()

		if (language === sourceLanguage) return sourceLocale
	}

	if (language === "zh") {
		const script = locale ? resolveChineseScript(locale) : resolveChineseScriptFromText(normalized)
		const target = `zh-${script}`
		const matched = supportedLocales.find((tag) => tag.toLowerCase() === target.toLowerCase())

		if (matched) return matched
	}

	for (const tag of supportedLocales) {
		const parsed = safeParseLocale(tag)
		const tagLanguage = parsed?.language ?? tag.split(/[-_]/)[0]?.toLowerCase()

		if (tagLanguage === language) return tag
	}

	return null
}

/**
 * Returns the first supported locale matched from an ordered candidate list.
 *
 * @public
 */
export function findSupportedLocale<T extends string>(
	candidates: readonly string[],
	supportedLocales: readonly T[],
	sourceLocale?: T
): T | null {
	for (const candidate of candidates) {
		const match = getBestMatchLocale(candidate, supportedLocales, sourceLocale)

		if (match) return match
	}

	return null
}

function getMinimizedLocaleID(tag: string): string {
	const locale = safeParseLocale(tag)

	if (!locale) return tag.split(/[-_]/)[0]?.toLowerCase() ?? tag

	try {
		return locale.minimize().baseName
	} catch {
		return locale.language
	}
}

function getDisplayLocaleID(tag: string): string {
	const locale = safeParseLocale(tag)

	if (!locale) return tag

	return isHanLanguageTag(tag) ? locale.baseName : locale.language
}

/**
 * Formats a single locale identifier via `Intl.DisplayNames` with a clean fallback.
 *
 * @public
 */
export function formatDisplayName(
	localeID: Intl.Locale | Intl.UnicodeBCP47LocaleIdentifier,
	fallback?: string,
	languageNames?: Intl.DisplayNames
): string {
	const id = typeof localeID === "string" ? localeID : localeID.baseName
	const resolvedFallback = fallback ?? id
	const displayNames = languageNames ?? new Intl.DisplayNames([id], { type: "language" })

	try {
		return displayNames.of(id) || resolvedFallback
	} catch {
		return resolvedFallback
	}
}

/**
 * Normalizes a display name for deduplication by stripping combining diacritics and lowercasing.
 *
 * @public
 */
export function normalizeDisplayName(displayName: string): string {
	return displayName
		.normalize("NFD")
		.replaceAll(/[\u0300-\u036F]/g, "")
		.toLowerCase()
}

/**
 * Builds a multi-tier comparator for {@link LocaleDisplay} entries.
 *
 * The comparator applies four tiers:
 * 1. Pin the reader's active locale first.
 * 2. Partition CJK vs. non-CJK relative to the reader's active locale.
 * 3. Place Han script variants (`zh-Hans`, `zh-Hant`) before Japanese and Korean.
 * 4. Collate within each group by reader-localized display name.
 *
 * @public
 */
export function createLocaleCollator<T extends string>(
	activeLocale: Intl.UnicodeBCP47LocaleIdentifier,
	options: Intl.CollatorOptions = {}
): (a: LocaleDisplay<T>, b: LocaleDisplay<T>) => number {
	const activeIsCJK = isCJKLanguageTag(activeLocale)

	return ([aLocale, aName], [bLocale, bName]) => {
		if (activeLocale === aLocale) return -1

		if (activeLocale === bLocale) return 1

		const aIsCJK = isCJKLanguageTag(aLocale)
		const bIsCJK = isCJKLanguageTag(bLocale)

		if (aIsCJK !== bIsCJK) {
			return aIsCJK ? (activeIsCJK ? -1 : 1) : activeIsCJK ? 1 : -1
		}

		if (aIsCJK && bIsCJK) {
			const aIsHan = isHanLanguageTag(aLocale)
			const bIsHan = isHanLanguageTag(bLocale)

			if (aIsHan !== bIsHan) {
				return aIsHan ? -1 : 1
			}
		}

		return aName.localeCompare(bName, activeLocale, options)
	}
}

/**
 * Produces sorted `[locale, localizedDisplayName, relativeDisplayName]` triples for supported locales.
 *
 * Formats every display name for a reader using `activeLanguageTag`.
 *
 * @public
 */
export function formatLocaleDisplayNames<T extends string>(
	activeLanguageTag: Intl.UnicodeBCP47LocaleIdentifier | Intl.Locale,
	supportedLocales: readonly T[],
	{
		collatorOptions = {},
		languageNames,
		specialFallbacks = DEFAULT_SPECIAL_LOCALE_FALLBACKS,
	}: FormatLocaleDisplayOptions = {}
): LocaleDisplay<T>[] {
	const activeLocaleTag = typeof activeLanguageTag === "string" ? activeLanguageTag : activeLanguageTag.baseName
	const readerDisplayNames = languageNames ?? new Intl.DisplayNames(activeLocaleTag, { type: "language" })

	const usedLanguages = new Set<string>()
	const localizedNames = new Map<T, string>()

	for (const tag of supportedLocales) {
		const specialFallback = specialFallbacks.get(tag)

		if (specialFallback != null) {
			const localeID = isHanLanguageTag(tag) ? tag : getMinimizedLocaleID(tag)
			localizedNames.set(tag, formatDisplayName(localeID, specialFallback, readerDisplayNames))
		} else {
			const locale = safeParseLocale(tag)
			const language = locale?.language ?? tag.split(/[-_]/)[0]?.toLowerCase() ?? tag
			const localeID = usedLanguages.has(language) ? (locale?.baseName ?? tag) : language

			usedLanguages.add(language)
			localizedNames.set(tag, formatDisplayName(localeID, language, readerDisplayNames))
		}
	}

	const entries: LocaleDisplay<T>[] = Array.from(localizedNames, ([tag, localizedName]) => {
		const relativeNames = new Intl.DisplayNames(tag, { type: "language" })
		const relativeName = formatDisplayName(getDisplayLocaleID(tag), localizedName, relativeNames)

		return [tag, localizedName, relativeName]
	})

	return entries.toSorted(createLocaleCollator(activeLocaleTag, collatorOptions))
}

/**
 * Formats one locale entry as `"<autonym> (<localized name>)"`, collapsing duplicates.
 *
 * @public
 */
export function formatRelativeLocaleDisplayName(
	localizedDisplayName: string,
	relativeDisplayName: string,
	formatPair: (autonym: string, localized: string) => string = (autonym, localized) => `${autonym} (${localized})`
): string {
	const isSame =
		Boolean(relativeDisplayName) &&
		normalizeDisplayName(relativeDisplayName) === normalizeDisplayName(localizedDisplayName)

	return isSame ? localizedDisplayName : formatPair(relativeDisplayName, localizedDisplayName)
}
