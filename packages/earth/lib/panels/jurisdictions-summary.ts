// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact per-jurisdiction diagnostic summary generated beside `jurisdictions-v3.pmtiles`.
 *
 * Shared by the unified coverage hover card and the `ResolvedPlace` fallback strip.
 */

import rawSummary from "./jurisdictions-summary.json" with { type: "json" }

export interface JurisdictionSummaryRecord {
	name: string
	parser_familiarity: "familiar" | "thin" | "unfamiliar"
	draws: number
	street_draws: number
	shape_forms: number
	rooftop_layer: boolean
	street_layer: boolean
	postcode_grain: "unit" | "sub-district" | "area" | "none"
	poi_count: number
	landmark_count: number
	data_blocker: "none" | "data_residency" | "license_restricted" | "odbl_only" | "no_open_register"
	data_blocker_note?: string
	has_locale_fst: boolean
	local_script_share?: number
}

export interface MatchedJurisdictionSummary {
	iso2: string
	summary: JurisdictionSummaryRecord
}

const SUMMARIES = rawSummary as Record<string, JurisdictionSummaryRecord>

/**
 * Common WOF or English country names whose spelling differs from Natural Earth's `NAME` column.
 */
const COUNTRY_NAME_ALIASES: Record<string, string> = {
	"united states": "US",
	"united states of america": "US",
	usa: "US",
	uk: "GB",
	"united kingdom": "GB",
	"south korea": "KR",
	"republic of korea": "KR",
	"north korea": "KP",
	czechia: "CZ",
	"czech republic": "CZ",
	russia: "RU",
	"russian federation": "RU",
	china: "CN",
	"people's republic of china": "CN",
	taiwan: "TW",
	vietnam: "VN",
	tanzania: "TZ",
	"bosnia and herzegovina": "BA",
	"democratic republic of the congo": "CD",
	"republic of the congo": "CG",
	"ivory coast": "CI",
	"côte d'ivoire": "CI",
	"north macedonia": "MK",
	eswatini: "SZ",
	palestine: "PS",
	serbia: "RS",
	bahamas: "BS",
	"the bahamas": "BS",
	gambia: "GM",
	"the gambia": "GM",
	"hong kong": "HK",
	macau: "MO",
	macao: "MO",
	turkey: "TR",
	laos: "LA",
	syria: "SY",
	brunei: "BN",
	"vatican city": "VA",
	"cape verde": "CV",
	"east timor": "TL",
	"dr congo": "CD",
	kosovo: "XK",
}

const AMBIGUOUS_COMMA_PREFIXES = new Set(["korea", "congo", "virgin islands", "bonaire"])
const NAME_TO_ISO2 = new Map<string, string>()

for (const [iso2, entry] of Object.entries(SUMMARIES)) {
	const full = entry.name.toLowerCase()

	NAME_TO_ISO2.set(full, iso2)

	const commaIdx = full.indexOf(",")

	if (commaIdx > 0) {
		const prefix = full.slice(0, commaIdx).trim()

		if (!AMBIGUOUS_COMMA_PREFIXES.has(prefix) && !NAME_TO_ISO2.has(prefix)) {
			NAME_TO_ISO2.set(prefix, iso2)
		}
	}

	const parenIdx = full.indexOf("(")

	if (parenIdx > 0) {
		const prefix = full.slice(0, parenIdx).trim()

		if (prefix && !NAME_TO_ISO2.has(prefix)) {
			NAME_TO_ISO2.set(prefix, iso2)
		}
	}
}

/**
 * Looks up a jurisdiction summary by ISO-2 code.
 */
export function jurisdictionSummaryByISO2(iso2: string | null | undefined): MatchedJurisdictionSummary | null {
	if (!iso2) return null

	const code = iso2.trim().toUpperCase()
	const summary = SUMMARIES[code]

	return summary ? { iso2: code, summary } : null
}

/**
 * Looks up a jurisdiction summary by ISO-2 code or country name.
 */
export function jurisdictionSummaryByNameOrCode(
	nameOrCode: string | null | undefined
): MatchedJurisdictionSummary | null {
	if (!nameOrCode) return null

	const trimmed = nameOrCode.trim()

	if (!trimmed) return null

	if (trimmed.length === 2) {
		const byCode = jurisdictionSummaryByISO2(trimmed)

		if (byCode) return byCode
	}

	const lower = trimmed.toLowerCase()
	const iso2 = COUNTRY_NAME_ALIASES[lower] ?? NAME_TO_ISO2.get(lower)

	return iso2 ? jurisdictionSummaryByISO2(iso2) : null
}

/**
 * Formats a postcode granularity code for compact human-readable display.
 */
export function formatPostcodeGrain(grain: unknown): string {
	switch (grain) {
		case "unit":
			return "unit (~50–150 m)"
		case "sub-district":
			return "sub-district (~200–800 m)"
		case "area":
			return "area (~2–10 km)"
		default:
			return "none"
	}
}
