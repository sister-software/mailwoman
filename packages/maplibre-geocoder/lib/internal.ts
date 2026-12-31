// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Self-contained runtime helpers for `@mailwoman/maplibre-geocoder`.
 *
 * Kept local so this `Apache-2.0` SDK ships zero runtime dependencies on dual-licensed workspaces.
 */

const ZH_REGION_TO_SCRIPT: ReadonlyMap<string, "Hans" | "Hant"> = new Map([
	["TW", "Hant"],
	["HK", "Hant"],
	["MO", "Hant"],
	["CN", "Hans"],
	["SG", "Hans"],
	["MY", "Hans"],
])

/**
 * Type guard that filters out `null` and `undefined` values.
 */
export function isNonNullishValue<T>(value: T | null | undefined): value is T {
	return value != null
}

/**
 * Serializes a value to JSON without depending on `@mailwoman/core`.
 */
export function encodeJSONString(value: unknown): string {
	return JSON.stringify(value)
}

/**
 * Parses a JSON string, returning `null` when the payload is malformed.
 */
export function parseJSONSafely(text: string): unknown {
	try {
		return JSON.parse(text) as unknown
	} catch {
		return null
	}
}

function parseLocaleTagSafely(candidate: string): Intl.Locale | null {
	try {
		return new Intl.Locale(candidate)
	} catch {
		return null
	}
}

function resolveHanScript(locale: Intl.Locale): "Hans" | "Hant" {
	if (locale.script === "Hant" || locale.script === "Hans") {
		return locale.script
	}

	const viaRegion = locale.region ? ZH_REGION_TO_SCRIPT.get(locale.region) : undefined

	if (viaRegion) return viaRegion

	try {
		const maximized = locale.maximize()

		if (maximized.script === "Hant" || maximized.script === "Hans") {
			return maximized.script
		}
	} catch {
		// `maximize()` unavailable for this tag.
	}

	return "Hans"
}

function resolveHanScriptFromRawTag(candidate: string): "Hans" | "Hant" {
	if (/[-_]hant\b/i.test(candidate)) return "Hant"

	if (/[-_]hans\b/i.test(candidate)) return "Hans"

	if (/[-_](?:tw|hk|mo)\b/i.test(candidate)) return "Hant"

	return "Hans"
}

/**
 * Matches a candidate BCP 47 locale tag against a list of bundled locale tags.
 */
export function resolveBestLocaleTag<T extends string>(candidate: string, supportedLocales: readonly T[]): T | null {
	const normalized = candidate.trim()

	if (!normalized) return null

	const exact = supportedLocales.find((tag) => tag.toLowerCase() === normalized.toLowerCase())

	if (exact) return exact

	const locale = parseLocaleTagSafely(normalized)
	const language = locale?.language ?? normalized.split(/[-_]/)[0]?.toLowerCase() ?? ""

	if (language === "zh") {
		const script = locale ? resolveHanScript(locale) : resolveHanScriptFromRawTag(normalized)
		const target = `zh-${script}`
		const matched = supportedLocales.find((tag) => tag.toLowerCase() === target.toLowerCase())

		if (matched) return matched
	}

	for (const tag of supportedLocales) {
		const parsed = parseLocaleTagSafely(tag)
		const tagLanguage = parsed?.language ?? tag.split(/[-_]/)[0]?.toLowerCase()

		if (tagLanguage === language) return tag
	}

	return null
}
