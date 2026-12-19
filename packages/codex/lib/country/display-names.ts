// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Lists country names in every language available in the runtime's ICU data through `Intl.DisplayNames`.
 *
 *   The gazetteer build decides which of these candidate names to store.
 */

/**
 * Locales selected for script coverage and distinct Latin-script exonyms.
 */
export const DISPLAY_NAME_LOCALES: readonly Intl.UnicodeBCP47LocaleIdentifier[] = [
	"en",
	"zh-Hans",
	"zh-Hant",
	"ja",
	"ko",
	"ar",
	"ru",
	"es",
	"fr",
	"de",
	"hi",
	"pt",
	"it",
	"nl",
	"pl",
	"tr",
	"vi",
	"th",
	"id",
	"fa",
	"he",
	"uk",
	"sv",
	"el",
]

/**
 * The ICU display styles to list.
 * Users type full, abbreviated and narrow forms.
 */
export const DISPLAY_NAME_STYLES = ["long", "short", "narrow"] as const

/**
 * A country name and the ICU locale that produced it.
 */
export interface CountryDisplayName {
	/**
	 * The ISO 3166-1 alpha-2 code.
	 */
	iso2: string
	/**
	 * The name exactly as ICU returns it.
	 * Consumers normalize it.
	 */
	name: string
	/**
	 * The BCP-47 locale that produced this name.
	 */
	locale: string
}

/**
 * Character codes for the AA to ZZ sweep.
 *
 * ICU returns an unknown code unchanged, so the sweep needs no separate region list.
 */
const ASCII_A = 65
const ASCII_Z = 90

/**
 * Returns true when ICU echoes the code, indicating that it has no display name for the region.
 */
function isEcho(code: string, rendered: string | null): boolean {
	return !rendered || rendered === code
}

const FORMATTER_CACHE = new Map<string, readonly Intl.DisplayNames[]>()

function formattersForLocale(locale: string): readonly Intl.DisplayNames[] {
	const cached = FORMATTER_CACHE.get(locale)

	if (cached) return cached

	const built = DISPLAY_NAME_STYLES.map((style) => {
		try {
			return new Intl.DisplayNames([locale], { type: "region", style })
		} catch {
			// The runtime doesn't support this locale.
			return null
		}
	}).filter((f): f is Intl.DisplayNames => f !== null)

	FORMATTER_CACHE.set(locale, built)

	return built
}

/**
 * Yields each distinct name for every code from AA to ZZ that ICU recognizes.
 *
 * Each name is attributed to the first locale that produced it.
 */
export function* enumerateCountryDisplayNames(
	locales: readonly string[] = DISPLAY_NAME_LOCALES
): Generator<CountryDisplayName> {
	const formatters = locales.flatMap((locale) =>
		formattersForLocale(locale).map((formatter) => ({ locale, formatter }))
	)

	for (let a = ASCII_A; a <= ASCII_Z; a++) {
		for (let b = ASCII_A; b <= ASCII_Z; b++) {
			const iso2 = String.fromCharCode(a, b)
			const seen = new Set<string>()

			for (const { locale, formatter } of formatters) {
				let rendered: string | null

				try {
					rendered = formatter.of(iso2) ?? null
				} catch {
					continue
				}

				if (isEcho(iso2, rendered) || seen.has(rendered!)) continue
				seen.add(rendered!)

				yield { iso2, name: rendered!, locale }
			}
		}
	}
}

/**
 * Returns every listed name for one country.
 */
export function countryDisplayNames(iso2: string, locales: readonly string[] = DISPLAY_NAME_LOCALES): string[] {
	const upper = iso2.trim().toUpperCase()

	if (!/^[A-Z]{2}$/u.test(upper)) return []

	const out: string[] = []
	const seen = new Set<string>()

	for (const locale of locales) {
		for (const formatter of formattersForLocale(locale)) {
			let rendered: string | null

			try {
				rendered = formatter.of(upper) ?? null
			} catch {
				continue
			}

			if (isEcho(upper, rendered) || seen.has(rendered!)) continue
			seen.add(rendered!)
			out.push(rendered!)
		}
	}

	return out
}
