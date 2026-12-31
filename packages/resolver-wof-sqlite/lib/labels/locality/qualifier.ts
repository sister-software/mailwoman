// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Structured locality-qualifier parsing for query-side exact retries.
 *
 * Extracts bilingual slash segments, German/DACH postal disambiguators, country-scoped
 * comma clauses, and Indian dependent-locality designators while preserving fuzzy bounds.
 */

// country-branch: DACH postal directories share German-language connector and regional disambiguators.
const GERMAN_POSTAL_COUNTRIES: ReadonlySet<string> = new Set(["DE", "AT", "CH"])

/**
 * German regional postal disambiguators mapped to an unambiguous Bundesland name
 * when the disambiguator lies inside one state, or `null` when it spans multiple states.
 */
const GERMAN_REGIONAL_DISAMBIGUATORS: ReadonlyMap<string, string | null> = new Map([
	["sachs", "Sachsen"],
	["erzgeb", "Sachsen"],
	["vogtl", "Sachsen"],
	["neiße", null],
	["neisse", null],
	["oberlausitz", "Sachsen"],
	["westf", "Nordrhein-Westfalen"],
	["holst", "Schleswig-Holstein"],
	["württ", "Baden-Württemberg"],
	["wuertt", "Baden-Württemberg"],
	["rheinl", null],
	["oberbay", "Bayern"],
	["niederbay", "Bayern"],
	["oberfr", "Bayern"],
	["unterfr", "Bayern"],
	["mittelfr", "Bayern"],
	["pfalz", "Rheinland-Pfalz"],
	["taunus", null],
	["harz", null],
	["saar", "Saarland"],
	["meckl", "Mecklenburg-Vorpommern"],
	["anhalt", "Sachsen-Anhalt"],
	["thür", "Thüringen"],
	["thuer", "Thüringen"],
	["brandenb", "Brandenburg"],
	["allgäu", null],
	["allgaeu", null],
	["schwarzwald", "Baden-Württemberg"],
	["odenw", null],
	["westerw", null],
	["eifel", null],
	["hunsrück", "Rheinland-Pfalz"],
	["hunsrueck", "Rheinland-Pfalz"],
])

/**
 * German prepositions that must not be stranded at the end of a stripped base name
 * (for example, stripping `Harz` from `Osterode am Harz` would leave `Osterode am`).
 */
const DANGLING_GERMAN_PREPOSITIONS: ReadonlySet<string> = new Set([
	"am",
	"an",
	"auf",
	"bei",
	"dem",
	"den",
	"der",
	"des",
	"im",
	"in",
	"ob",
	"unter",
	"vom",
	"von",
	"vor",
	"zum",
	"zur",
])

const GENERAL_ONE_WORD_CONNECTORS: ReadonlySet<string> = new Set(["im", "ob", "bei", "unter", "vor"])

const NORDIC_AND_DIRECTIONAL_SUFFIXES: ReadonlySet<string> = new Set([
	"S",
	"N",
	"E",
	"W",
	"V",
	"Ø",
	"Sø",
	"Fyn",
	"Thy",
	"Sjælland",
	"Jylland",
])

/**
 * Indian postal and sublocality suffixes stripped on country-scoped retries.
 */
const INDIAN_SUBLOCALITY_SUFFIXES: readonly (readonly string[])[] = [
	["bus", "stop"],
	["h", "o"],
	["h.", "o"],
	["h.", "o."],
	["h.o."],
	["h.o"],
	["junction"],
	["cantt"],
	["cant"],
	["camp"],
	["chowk"],
	["square"],
	["bridge"],
	["more"],
	["town"],
	["road"],
]

const MIN_STRUCTURED_BASE_LENGTH = 3

/**
 * Holds a parsed locality qualifier with its base name and extracted context.
 */
export interface ParsedLocalityQualifier {
	base: string
	placeQualifier: string | null
	regionName: string | null
	germanRegional: boolean
}

/**
 * Reports whether German postal disambiguator rules apply for `country`.
 *
 * Returns true when no country is supplied or when `country` is a DACH country.
 */
export function isGermanPostalCountry(country?: string | null): boolean {
	if (!country) return true

	return GERMAN_POSTAL_COUNTRIES.has(country.toUpperCase())
}

/**
 * Normalizes a single token for lookup in {@link GERMAN_REGIONAL_DISAMBIGUATORS}.
 */
function normalizeRegionalToken(token: string): string {
	return token
		.trim()
		.replaceAll(/^,+|[,.;]+$/gu, "")
		.toLowerCase()
}

/**
 * Splits a trailing `, <German regional disambiguator>` off a connector's qualifier tail,
 * returning the place qualifier and optional unambiguous Bundesland name.
 */
function splitConnectorTail(
	tail: string,
	allowGerman: boolean
): { placeQualifier: string | null; regionName: string | null } {
	const trimmed = tail.trim()

	if (!trimmed) return { placeQualifier: null, regionName: null }

	if (allowGerman && trimmed.includes(",")) {
		const commaIndex = trimmed.lastIndexOf(",")
		const left = trimmed.slice(0, commaIndex).trim()
		const rightToken = normalizeRegionalToken(trimmed.slice(commaIndex + 1))

		if (left && GERMAN_REGIONAL_DISAMBIGUATORS.has(rightToken)) {
			return {
				placeQualifier: left,
				regionName: GERMAN_REGIONAL_DISAMBIGUATORS.get(rightToken) ?? null,
			}
		}
	}

	return { placeQualifier: trimmed, regionName: null }
}

/**
 * Extracts all non-empty `/`-separated segments from a bilingual or slash-qualified
 * locality name, preserving order and deduplicating trimmed segments.
 *
 * Returns an empty list when `locality` holds fewer than two non-empty segments.
 */
export function extractSlashSegments(locality: string): string[] {
	if (!locality.includes("/")) return []

	const seen = new Set<string>()
	const segments: string[] = []

	for (const part of locality.split("/")) {
		const trimmed = part.trim()

		if (!trimmed) continue

		const lowered = trimmed.toLowerCase()

		if (seen.has(lowered)) continue
		seen.add(lowered)
		segments.push(trimmed)
	}

	return segments.length >= 2 ? segments : []
}

/**
 * Parses a structured qualifier from `locality`.
 *
 * Slash splitting is handled separately by {@link extractSlashSegments}.
 * Returns `null` when no qualifier rule matches or when stripping would leave no text.
 */
export function parseLocalityQualifier(locality: string, country?: string | null): ParsedLocalityQualifier | null {
	const trimmed = locality.trim()

	if (!trimmed) return null

	const allowGerman = isGermanPostalCountry(country)
	const words = [...trimmed.matchAll(/\S+/gu)].map((match) => ({ value: match[0], index: match.index }))

	if (words.length < 2) return null

	for (let index = 1; index < words.length; index++) {
		const word = words[index]!
		const lower = word.value.toLowerCase()
		const first = word.value[0] ?? ""
		const nextLower = words[index + 1]?.value.toLowerCase()

		const oneWordConnector =
			GENERAL_ONE_WORD_CONNECTORS.has(lower) || (allowGerman && (lower === "b" || lower === "b." || lower === "a.d."))

		const twoWordConnector =
			(["an", "in"].includes(lower) && nextLower === "der") ||
			(allowGerman && (lower === "a" || lower === "a.") && (nextLower === "d" || nextLower === "d."))

		if (oneWordConnector && index + 1 < words.length) {
			const base = trimmed.slice(0, word.index).trimEnd().replace(/,+$/u, "").trim()

			if (!base) return null

			const tailRaw = trimmed.slice(words[index + 1]!.index)
			const tail = splitConnectorTail(tailRaw, allowGerman)

			return {
				base,
				placeQualifier: tail.placeQualifier,
				regionName: tail.regionName,
				germanRegional: false,
			}
		}

		if (twoWordConnector && index + 2 < words.length) {
			const base = trimmed.slice(0, word.index).trimEnd().replace(/,+$/u, "").trim()

			if (!base) return null

			const tailRaw = trimmed.slice(words[index + 2]!.index)
			const tail = splitConnectorTail(tailRaw, allowGerman)

			return {
				base,
				placeQualifier: tail.placeQualifier,
				regionName: tail.regionName,
				germanRegional: false,
			}
		}

		const abbreviated = /[a-zà-ÿ]/iu.test(first) && word.value[1] === "." && word.value.length > 2 && lower !== "a.d."

		if (abbreviated) {
			const base = trimmed.slice(0, word.index).trimEnd().replace(/,+$/u, "").trim()

			if (!base) return null

			const fused = lower.startsWith("a.d.") ? word.value.slice(4) : word.value.slice(2)
			const fusedTail = `${fused} ${trimmed.slice(word.index + word.value.length)}`.trim()
			const tail = splitConnectorTail(fusedTail, allowGerman)

			return {
				base,
				placeQualifier: tail.placeQualifier,
				regionName: tail.regionName,
				germanRegional: false,
			}
		}
	}

	const suffix = words.at(-1)!
	const prev = words.at(-2)!

	if (allowGerman) {
		const regionalToken = normalizeRegionalToken(suffix.value)
		const prevLower = prev.value.toLowerCase().replace(/,+$/u, "")

		if (GERMAN_REGIONAL_DISAMBIGUATORS.has(regionalToken) && !DANGLING_GERMAN_PREPOSITIONS.has(prevLower)) {
			const base = trimmed.slice(0, suffix.index).trimEnd().replace(/,+$/u, "").trim()

			if (base && base !== trimmed) {
				return {
					base,
					placeQualifier: null,
					regionName: GERMAN_REGIONAL_DISAMBIGUATORS.get(regionalToken) ?? null,
					germanRegional: true,
				}
			}
		}
	}

	if (NORDIC_AND_DIRECTIONAL_SUFFIXES.has(suffix.value) || /^[A-ZÅÄÖ]{2}$/u.test(suffix.value)) {
		const base = trimmed.slice(0, suffix.index).trimEnd().replace(/,+$/u, "").trim()

		if (base && base !== trimmed) {
			return {
				base,
				placeQualifier: null,
				regionName: null,
				germanRegional: false,
			}
		}
	}

	return null
}

/**
 * Strips a disambiguating qualifier from a locality name for a query-side retry,
 * returning an empty string when no text was stripped.
 */
export function stripLocalityQualifierForCountry(locality: string, country?: string | null): string {
	const original = locality.trim()

	if (!original) return ""

	let s = original

	if (s.includes("/")) {
		s = s.split("/")[0]!.trim()
	}

	const parsed = parseLocalityQualifier(s, country)

	if (parsed) {
		s = parsed.base
	}

	s = s.trim()

	return s === original ? "" : s
}

/**
 * Extracts comma-separated clauses from `locality` for country-scoped exact retries.
 *
 * Omits single-clause inputs and clauses shorter than three characters.
 */
export function extractCommaClauses(locality: string): string[] {
	if (!locality.includes(",")) return []

	const parts = locality.split(",")

	if (parts.length < 2) return []

	const seen = new Set<string>()
	const clauses: string[] = []

	for (const part of parts) {
		const trimmed = part.trim()

		if (trimmed.length < MIN_STRUCTURED_BASE_LENGTH) continue

		const lowered = trimmed.toLowerCase()

		if (seen.has(lowered)) continue
		seen.add(lowered)
		clauses.push(trimmed)
	}

	return clauses
}

/**
 * Strips one trailing Indian postal or sublocality designator from `locality`.
 *
 * Returns an empty string when no suffix matches or the base has fewer than three chars.
 */
export function stripIndianSublocalitySuffix(locality: string): string {
	const trimmed = locality.trim()

	if (!trimmed) return ""

	const words = [...trimmed.matchAll(/\S+/gu)].map((match) => ({ value: match[0], index: match.index }))

	if (words.length < 2) return ""

	for (const pattern of INDIAN_SUBLOCALITY_SUFFIXES) {
		if (words.length <= pattern.length) continue

		const startIndex = words.length - pattern.length
		let matched = true

		for (let offset = 0; offset < pattern.length; offset++) {
			const token = words[startIndex + offset]!.value.toLowerCase().replace(/,+$/u, "")

			if (token !== pattern[offset]) {
				matched = false

				break
			}
		}

		if (!matched) continue

		const base = trimmed.slice(0, words[startIndex]!.index).trimEnd().replace(/,+$/u, "").trim()

		return base.length >= MIN_STRUCTURED_BASE_LENGTH ? base : ""
	}

	return ""
}
