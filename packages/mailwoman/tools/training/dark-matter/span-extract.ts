// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure gold-span extraction, postcode key normalization, and WOF candidate selection
 * helpers for dark-matter sidecar resolution.
 */

import { stripLocalityQualifier } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"

/**
 * Minimum length for an outward postal-code token before retaining it as a fallback lookup key.
 */
const MIN_OUTWARD_POSTCODE_LENGTH = 3

/**
 * Minimum length for the primary prefix of a hyphenated postcode (such as `90210-1234` -> `90210`).
 */
const MIN_HYPHEN_POSTCODE_PREFIX_LENGTH = 4

/**
 * Geographic spans extracted from one corpus row's labeled spans or BIO tags.
 */
export interface GoldSpanFields {
	readonly country: string
	readonly postcode?: string | null
	readonly district?: string | null
	readonly locality?: string | null
	readonly subregion?: string | null
	readonly region?: string | null
}

/**
 * Minimal parquet row shape accepted by {@link extractGoldSpansFromRow}.
 */
export interface GoldSpanRowInput {
	readonly country?: string | null
	readonly raw?: string | null
	readonly span_starts?: readonly number[] | null
	readonly span_ends?: readonly number[] | null
	readonly span_tags?: readonly string[] | null
	readonly tokens?: readonly string[] | null
	readonly labels?: readonly string[] | null
}

/**
 * One parsed candidate row from WOF `candidate.db`.
 */
export interface WOFCandidateRow {
	readonly regionID: number
	readonly placetype: string
	readonly lat: number
	readonly lon: number
	readonly population: number | null
	readonly isPrimary: boolean
	readonly negRank: number
}

/**
 * WOF placetypes accepted when matching first-level regions.
 */
export const REGION_PLACETYPES: ReadonlySet<string> = new Set(["region", "macroregion"])

/**
 * WOF placetypes accepted when matching districts and sub-localities.
 */
export const DISTRICT_PLACETYPES: ReadonlySet<string> = new Set([
	"microhood",
	"neighbourhood",
	"macrohood",
	"borough",
	"localadmin",
	"county",
	"locality",
])

/**
 * WOF placetypes accepted when matching localities and municipalities.
 *
 * Includes `"dependency"` and `"country"` at lowest priority so single-municipality
 * island collectivities and city-states whose locality name matches the territory
 * (such as Saint-Barthélemy or Saint-Martin) resolve without country branches.
 */
export const LOCALITY_PLACETYPES: ReadonlySet<string> = new Set([
	"locality",
	"borough",
	"localadmin",
	"county",
	"neighbourhood",
	"macrohood",
	"dependency",
	"country",
])

/**
 * WOF placetypes accepted when matching subregions and counties.
 */
export const SUBREGION_PLACETYPES: ReadonlySet<string> = new Set([
	"county",
	"localadmin",
	"macrocounty",
	"borough",
	"locality",
	"neighbourhood",
])

/**
 * Administrative type prefixes commonly embedded inside raw OSM locality spans
 * (such as Russian `городское поселение Углич` or `г. Москва`).
 */
const LEADING_ADMIN_PREFIX =
	/^(?:городское поселение|сельское поселение|городской округ|муниципальный район|рабочий поселок|рабочий посёлок|поселок городского типа|посёлок городского типа|поселок|посёлок|деревня|село|станица|хутор|город|г\.|с\.|д\.|п\.|пос\.|ст\.|р\.п\.)\s+/iu

function assignSpanSlot(
	slots: {
		postcode: string | null
		district: string | null
		locality: string | null
		subregion: string | null
		region: string | null
	},
	tag: string,
	value: string
): void {
	const trimmed = value.trim()

	if (!trimmed) return

	switch (tag) {
		case "postcode": {
			if (!slots.postcode) {
				slots.postcode = trimmed
			}

			break
		}

		case "district":
		case "dependent_locality":
		case "neighbourhood": {
			if (!slots.district) {
				slots.district = trimmed
			}

			break
		}

		case "locality":
		case "municipality": {
			if (!slots.locality) {
				slots.locality = trimmed
			}

			break
		}

		case "subregion":
		case "county": {
			if (!slots.subregion) {
				slots.subregion = trimmed
			}

			break
		}

		case "region":
		case "prefecture": {
			if (!slots.region) {
				slots.region = trimmed
			}

			break
		}

		default:
			break
	}
}

/**
 * Extracts labeled geographic spans from a corpus parquet row.
 *
 * Character-level `(span_starts, span_ends, span_tags)` take priority over `raw` so unspaced
 * CJK addresses retain exact prefecture, municipality, district, and postcode boundaries.
 * BIO `(tokens, labels)` serve as fallback when span arrays are absent.
 */
export function extractGoldSpansFromRow(row: GoldSpanRowInput): GoldSpanFields {
	const country = (row.country ?? "ZZ").toUpperCase()

	const slots = {
		postcode: null as string | null,
		district: null as string | null,
		locality: null as string | null,
		subregion: null as string | null,
		region: null as string | null,
	}

	const raw = row.raw
	const starts = row.span_starts
	const ends = row.span_ends
	const tags = row.span_tags

	if (typeof raw === "string" && raw.length && starts != null && ends != null && tags?.length) {
		const count = Math.min(starts.length, ends.length, tags.length)

		for (let i = 0; i < count; i++) {
			const start = Number(starts[i])
			const end = Number(ends[i])
			const tag = tags[i]

			if (!tag || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue

			assignSpanSlot(slots, tag, raw.slice(start, end))
		}

		return { country, ...slots }
	}

	const tokens = row.tokens
	const labels = row.labels

	if (tokens?.length && labels != null) {
		const count = Math.min(tokens.length, labels.length)
		let activeTag: string | null = null
		let activeTokens: string[] = []

		const flush = () => {
			if (activeTag && activeTokens.length) {
				assignSpanSlot(slots, activeTag, activeTokens.join(" "))
			}

			activeTag = null
			activeTokens = []
		}

		for (let i = 0; i < count; i++) {
			const label = labels[i] ?? "O"
			const token = tokens[i] ?? ""

			if (label.startsWith("B-")) {
				flush()
				activeTag = label.slice(2)
				activeTokens = [token]
			} else if (label.startsWith("I-") && activeTag === label.slice(2)) {
				activeTokens.push(token)
			} else {
				flush()
			}
		}

		flush()
	}

	return { country, ...slots }
}

/**
 * Strips NFKC fullwidth symbols and leading postal markers (`〒`) from a raw postcode string.
 */
export function cleanPostcode(raw: string): string {
	return raw
		.normalize("NFKC")
		.replace(/^[〒\s]+/u, "")
		.trim()
}

/**
 * Builds ordered WOF `name_key` candidates for a raw postcode string.
 */
export function postcodeLookupKeys(raw: string): string[] {
	const cleaned = cleanPostcode(raw)

	if (!cleaned) return []

	const lowered = cleaned.toLowerCase().replaceAll(/\s+/g, " ")
	const compact = lowered.replaceAll(/[\s-]+/g, "")
	const keys = [lowered]

	if (compact && compact !== lowered) {
		keys.push(compact)
	}

	// Retain the outward prefix of spaced postal codes as a last resort.
	const firstPart = lowered.split(" ")[0]

	if (firstPart && firstPart !== lowered && firstPart.length >= MIN_OUTWARD_POSTCODE_LENGTH) {
		keys.push(firstPart)
	}

	// Retain the primary prefix of hyphenated postal codes (e.g. ZIP+4 `90210-1234` -> `90210`).
	const hyphenPrefix = lowered.split("-")[0]

	if (
		hyphenPrefix &&
		hyphenPrefix !== lowered &&
		hyphenPrefix.length >= MIN_HYPHEN_POSTCODE_PREFIX_LENGTH &&
		!keys.includes(hyphenPrefix)
	) {
		keys.push(hyphenPrefix)
	}

	return keys
}

/**
 * Normalizes a postcode to uppercase alphanumeric form for GeoNames and address-DB tables.
 */
export function normalizeLookupPostcode(raw: string): string {
	return cleanPostcode(raw)
		.toUpperCase()
		.replaceAll(/[\s-]+/g, "")
}

/**
 * Produces normalized query variants for an admin span by stripping administrative prefixes and qualifiers.
 */
export function lookupNameVariants(raw: string): string[] {
	const trimmed = raw.trim()

	if (!trimmed) return []

	const variants = [trimmed]
	const strippedPrefix = trimmed.replace(LEADING_ADMIN_PREFIX, "").trim()

	if (strippedPrefix && strippedPrefix !== trimmed) {
		variants.push(strippedPrefix)
	}

	const strippedQualifier = stripLocalityQualifier(trimmed).trim()

	if (strippedQualifier && strippedQualifier !== trimmed && !variants.includes(strippedQualifier)) {
		variants.push(strippedQualifier)
	}

	return variants
}

function placetypePriority(placetype: string, mode: "district" | "locality" | "subregion" | "region"): number {
	if (mode === "district") {
		switch (placetype) {
			case "microhood":
				return 7
			case "neighbourhood":
				return 6
			case "macrohood":
				return 5
			case "borough":
				return 4
			case "localadmin":
				return 3
			case "county":
				return 2
			case "locality":
				return 1
			default:
				return 0
		}
	}

	if (mode === "locality") {
		switch (placetype) {
			case "locality":
				return 6
			case "borough":
				return 5
			case "localadmin":
				return 4
			case "county":
				return 3
			case "neighbourhood":
				return 2
			case "macrohood":
				return 1
			case "dependency":
			case "country":
				return 0
			default:
				return -1
		}
	}

	if (mode === "subregion") {
		switch (placetype) {
			case "county":
				return 5
			case "localadmin":
				return 4
			case "borough":
				return 3
			case "macrocounty":
				return 2
			case "locality":
				return 1
			default:
				return 0
		}
	}

	switch (placetype) {
		case "region":
			return 3
		case "macroregion":
			return 2
		case "locality":
			return 1
		default:
			return 0
	}
}

/**
 * Selects the best WOF candidate row for a geographic slot, preferring region-scoped
 * granularity when `regionIDs` is present and population otherwise.
 */
export function pickBestWOFCandidate(
	rows: readonly WOFCandidateRow[],
	allowedPlacetypes: ReadonlySet<string>,
	mode: "district" | "locality" | "subregion" | "region",
	regionIDs?: ReadonlySet<number> | null
): WOFCandidateRow | null {
	let best: WOFCandidateRow | null = null
	let bestTypeScore = -1
	const hasRegionFilter = Boolean(regionIDs?.size)

	for (const row of rows) {
		if (!allowedPlacetypes.has(row.placetype)) continue

		if (hasRegionFilter && !regionIDs!.has(row.regionID)) continue

		const typeScore = placetypePriority(row.placetype, mode)

		if (!best) {
			best = row
			bestTypeScore = typeScore

			continue
		}

		// Within a matched region, finer granularity wins.
		// Across regions, population wins.
		if (hasRegionFilter && typeScore !== bestTypeScore) {
			if (typeScore > bestTypeScore) {
				best = row
				bestTypeScore = typeScore
			}

			continue
		}

		const popA = row.population ?? -1
		const popB = best.population ?? -1

		if (popA !== popB) {
			if (popA > popB) {
				best = row
				bestTypeScore = typeScore
			}

			continue
		}

		if (typeScore !== bestTypeScore) {
			if (typeScore > bestTypeScore) {
				best = row
				bestTypeScore = typeScore
			}

			continue
		}

		if (row.negRank !== best.negRank) {
			if (row.negRank < best.negRank) {
				best = row
				bestTypeScore = typeScore
			}

			continue
		}

		if (row.isPrimary && !best.isPrimary) {
			best = row
			bestTypeScore = typeScore
		}
	}

	return best
}
