// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * USPS Publication 28 postal standardization rules.
 *
 * Applies Appendix B state codes, Appendix C1 street suffixes (205 entries),
 * Appendix C2 secondary unit designators (24 entries), the 8 compass directionals
 * with primary-name protection (`NORTH AVE`, `BOULEVARD AVE`), `# 4` spacing,
 * PO Box normalization, Puerto Rico `URB` placement, and ZIP+4 hyphenation.
 */

import { addr, numberFirstStreet, SLOTS, type AddressLayout } from "#address/layout"
import { ADDRESS_LAYOUTS } from "#address/layouts"
import { dropAddressPunctuation } from "#address/postal-style"
import type { ComponentDict } from "#address/render"
import type { ComponentTag } from "#component"
import { normalizePOBox } from "#us/po-box"
import { lookupUSState, type USStateAbbreviation } from "#us/state"
import { lookupDirectional } from "#us/street/directional"
import { lookupStreetSuffix } from "#us/street/suffix"
import { lookupUnitDesignator, US_UNIT_DESIGNATOR_REQUIRES_RANGE } from "#us/unit/designator"
import { normalizeZIPCode } from "#us/zipcode"

const { attention, country, dependent_locality, locality, postcode, region, venue } = SLOTS

/**
 * USPS military two-letter state codes (Pub 28 Appendix B / Chapter 7).
 */
const MILITARY_STATE_CODES: ReadonlySet<string> = new Set(["AA", "AE", "AP"])

/**
 * Fewest tokens needed to extract a two-word intercardinal (`NORTH EAST`) while leaving
 * at least one primary street name token (`North East 5th` = 3 tokens).
 */
const MIN_TOKENS_FOR_TWO_WORD_DIRECTIONAL = 3

/**
 * Puerto Rico Pub 28 §291 layout.
 *
 * Urbanization (`dependent_locality`) prints on its own line above the street line.
 */
const PR_PUB28_LAYOUT: AddressLayout = addr`${attention}
${venue}
${dependent_locality}
${numberFirstStreet}
${locality} ${region}  ${postcode}
${country}`

/**
 * Standard USPS Pub 28 layout: no comma after locality and two spaces between state and ZIP Code.
 */
const US_PUB28_LAYOUT: AddressLayout = addr`${attention}
${venue}
${numberFirstStreet}
${locality} ${region}  ${postcode}
${country}`

/**
 * Puerto Rico urbanization and building indicators recognized above the street line (Pub 28 §291).
 */
const PR_URBANIZATION_PREFIXES: ReadonlyArray<readonly [RegExp, string]> = [
	[/^(?:URBANIZACI[OÓ]N|URBANIZACION|URB\.?)\s+/iu, "URB "],
	[/^(?:CONDOMINIO|COND\.?)\s+/iu, "COND "],
	[/^(?:RESIDENCIAL|RES\.?)\s+/iu, "RES "],
	[/^(?:BARRIO|BO\.?)\s+/iu, "BO "],
	[/^(?:EXTENSI[OÓ]N|EXTENSION|EXT\.?)\s+/iu, "EXT "],
	[/^(?:PARCELAS|PARC\.?)\s+/iu, "PARC "],
	[/^(?:SECTOR|SECT\.?)\s+/iu, "SECT "],
	[/^(?:MANSIONES|MANS\.?)\s+/iu, "MANS "],
	[/^(?:VILLAS|VILLA)\s+/iu, "VILLA "],
]

/**
 * Removes periods and commas, collapses dotted intercardinals (`N.W.` -> `NW`),
 * folds whitespace, and uppercases a US postal field.
 */
function cleanUSField(value: string): string {
	const collapsed = value.replaceAll(/\b([NS])\.\s*([EW])\./giu, "$1$2")

	return dropAddressPunctuation(collapsed).toUpperCase()
}

/**
 * Strips periods and commas from a token for directional or suffix lookup without losing hyphens.
 */
function lookupToken(raw: string): string {
	return raw.replaceAll(/[.,]/gu, "").trim()
}

/**
 * Matches a directional token, including dotted intercardinals such as `N.W.` or `S.E.`.
 */
function matchUSDirectionalToken(token: string): string | null {
	const cleaned = lookupToken(token)

	if (!cleaned) return null

	return lookupDirectional(cleaned)?.abbreviation ?? null
}

/**
 * Matches a two-token spaced intercardinal such as `North East` or `South West`.
 */
function matchTwoWordDirectional(first: string, second: string): string | null {
	const pair = `${lookupToken(first)} ${lookupToken(second)}`.trim()

	if (!pair.includes(" ")) return null

	return lookupDirectional(pair)?.abbreviation ?? null
}

/**
 * Matches an Appendix C1 street suffix token, ignoring trailing periods.
 */
function matchUSSuffixToken(token: string): string | null {
	const cleaned = lookupToken(token)

	if (!cleaned) return null

	return lookupStreetSuffix(cleaned)?.abbreviation ?? null
}

/**
 * Standardizes a USPS `street` value while protecting directional-as-street-name (`NORTH AVE`)
 * and dual-suffix (`BOULEVARD AVE`) primary names per Pub 28 §233–§234.
 */
function standardizeUSStreet(raw: string, hasSeparatePrefix: boolean, hasSeparateSuffix: boolean): string {
	const cleaned = cleanUSField(raw)

	if (!cleaned) return ""

	const tokens = cleaned.split(/\s+/u)

	if (tokens.length === 1) {
		return tokens[0]!
	}

	let end = tokens.length
	let postDirectional: string | null = null
	let trailingSuffix: string | null = null

	// Step 1: Extract trailing post-directional (Pub 28 §233.2) when at least one non-suffix
	// primary name token precedes it (`Pennsylvania Avenue North West` -> `PENNSYLVANIA AVE NW`,
	// while `Avenue North` keeps `NORTH` as the street name).
	if (end >= MIN_TOKENS_FOR_TWO_WORD_DIRECTIONAL) {
		const twoWordPost = matchTwoWordDirectional(tokens[end - 2]!, tokens[end - 1]!)

		if (twoWordPost) {
			const remaining = tokens.slice(0, end - 2)
			const onlySuffix = remaining.length === 1 && matchUSSuffixToken(remaining[0]!) !== null

			if (!onlySuffix) {
				postDirectional = twoWordPost
				end -= 2
			}
		}
	}

	if (!postDirectional && end >= 2) {
		const oneWordPost = matchUSDirectionalToken(tokens[end - 1]!)

		if (oneWordPost) {
			const remaining = tokens.slice(0, end - 1)
			const onlySuffix = remaining.length === 1 && matchUSSuffixToken(remaining[0]!) !== null

			if (!onlySuffix) {
				postDirectional = oneWordPost
				end -= 1
			}
		}
	}

	// Step 2: Extract trailing street suffix (Pub 28 §234) when no separate `street_suffix`
	// component is present and at least one primary street name token remains before it.
	// Dual suffixes such as `BOULEVARD AVE` abbreviate only the final token.
	if (!hasSeparateSuffix && end >= 2) {
		const suffixAbbr = matchUSSuffixToken(tokens[end - 1]!)

		if (suffixAbbr) {
			trailingSuffix = suffixAbbr
			end -= 1
		}
	}

	// Step 3: Extract leading pre-directional (Pub 28 §233.1) when a primary name follows.
	// `NORTH AVE` leaves `["NORTH"]`, so `NORTH` stays spelled out.
	// `SOUTH EAST ST` abbreviates only the first token (`S EAST ST`), while
	// `NORTH EAST 5TH AVE` abbreviates the two-word intercardinal (`NE 5TH AVE`).
	let start = 0
	let preDirectional: string | null = null

	if (!hasSeparatePrefix && end - start >= 2) {
		const twoWordPre =
			end - start >= MIN_TOKENS_FOR_TWO_WORD_DIRECTIONAL
				? matchTwoWordDirectional(tokens[start]!, tokens[start + 1]!)
				: null

		if (twoWordPre) {
			preDirectional = twoWordPre
			start += 2
		} else {
			const oneWordPre = matchUSDirectionalToken(tokens[start]!)

			if (oneWordPre) {
				preDirectional = oneWordPre
				start += 1
			}
		}
	}

	const parts: string[] = []

	if (preDirectional) {
		parts.push(preDirectional)
	}

	for (let i = start; i < end; i++) {
		parts.push(tokens[i]!)
	}

	if (trailingSuffix) {
		parts.push(trailingSuffix)
	}

	if (postDirectional) {
		parts.push(postDirectional)
	}

	return parts.join(" ")
}

/**
 * Standardizes a separate `street_suffix` component.
 *
 * Handles a suffix followed by a post-directional such as `"Ave. NW"`.
 */
function standardizeUSStreetSuffix(raw: string): string {
	const cleaned = cleanUSField(raw)

	if (!cleaned) return ""

	const tokens = cleaned.split(/\s+/u)

	if (tokens.length === 1) {
		return matchUSSuffixToken(tokens[0]!) ?? tokens[0]!
	}

	const firstSuffix = matchUSSuffixToken(tokens[0]!)

	if (firstSuffix) {
		const rest = tokens.slice(1).join(" ")
		const dir = lookupDirectional(rest)?.abbreviation

		if (dir) return `${firstSuffix} ${dir}`
	}

	return tokens.map((token) => matchUSSuffixToken(token) ?? matchUSDirectionalToken(token) ?? token).join(" ")
}

/**
 * Standardizes a USPS secondary unit string per Appendix C2 and Pub 28 §213.
 *
 * Abbreviates recognized designators, inserts a single space after `#` (`#4` -> `# 4`),
 * omits `#` immediately after a recognized designator (`Apt #4` -> `APT 4`), and reports
 * when a range-requiring designator appears without an identifier.
 */
function standardizeUSUnit(raw: string): { value: string; missingRangeDesignator: string | null } {
	// Normalize `#4` -> `# 4` before splitting tokens so `#` is handled uniformly.
	const spacedHash = raw.replaceAll(/#(?=\S)/gu, "# ")
	const cleaned = cleanUSField(spacedHash)

	if (!cleaned) return { value: "", missingRangeDesignator: null }

	const tokens = cleaned.split(/\s+/u)
	const out: string[] = []
	let missingRangeDesignator: string | null = null

	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i]!
		const match = lookupUnitDesignator(token)

		if (match) {
			out.push(match.abbreviation)

			// Pub 28 §213.2: omit `#` immediately following a recognized unit designator (`APT # 4` -> `APT 4`).
			let nextIndex = i + 1

			if (tokens[nextIndex] === "#") {
				i += 1
				nextIndex += 1
			}

			const nextToken = tokens[nextIndex]
			const nextIsDesignator = nextToken != null && lookupUnitDesignator(nextToken) !== null

			if (US_UNIT_DESIGNATOR_REQUIRES_RANGE[match.designator] && (nextToken == null || nextIsDesignator)) {
				missingRangeDesignator = match.abbreviation
			}

			continue
		}

		out.push(token)
	}

	return { value: out.join(" "), missingRangeDesignator }
}

/**
 * Normalizes a US ZIP Code or ZIP+4 to `NNNNN` or `NNNNN-NNNN`.
 */
function standardizeUSPostcode(raw: string, state: USStateAbbreviation | null): string | null {
	const trimmed = raw.trim().replace(/\.0+$/u, "")

	if (!trimmed) return null

	// Convert space-separated ZIP+4 (`20500 0003`) into hyphenated ZIP+4 (`20500-0003`).
	const spacedPlus4 = /^(\d{5})\s+(\d{4})$/u.exec(trimmed)

	if (spacedPlus4) return `${spacedPlus4[1]!}-${spacedPlus4[2]!}`

	if (/^\d{5}-\d{4}$/u.test(trimmed)) return trimmed

	if (/^\d{9}$/u.test(trimmed)) return `${trimmed.slice(0, 5)}-${trimmed.slice(5)}`

	if (/^\d{5}$/u.test(trimmed)) return trimmed

	if (state) {
		const normalized = normalizeZIPCode(trimmed, state)

		if (normalized) return normalized.replace(/\s+/u, "-")
	}

	return null
}

/**
 * Standardizes a Puerto Rico `dependent_locality` urbanization line per Pub 28 §291.
 */
function standardizePRUrbanization(raw: string): string {
	const cleaned = cleanUSField(raw)

	if (!cleaned) return ""

	for (const [pattern, canonical] of PR_URBANIZATION_PREFIXES) {
		if (pattern.test(cleaned)) {
			return cleaned.replace(pattern, canonical).replaceAll(/\s+/gu, " ").trim()
		}
	}

	return `URB ${cleaned}`
}

/**
 * Internal result of {@linkcode standardizeUSPSPub28}.
 */
export interface USPSStandardizationResult {
	readonly components: ComponentDict
	readonly layout: AddressLayout
	readonly changes: ReadonlyArray<{
		readonly field: ComponentTag
		readonly before: string
		readonly after: string
		readonly reason: string
	}>
	readonly issues: ReadonlyArray<{
		readonly code: "unrecognized_postcode" | "unrecognized_state" | "missing_secondary_range"
		readonly field: ComponentTag
		readonly message: string
	}>
}

/**
 * Applies USPS Publication 28 standardization rules to `components`.
 */
export function standardizeUSPSPub28(components: ComponentDict, countryCode: string): USPSStandardizationResult {
	const out: ComponentDict = {}

	const changes: Array<{
		readonly field: ComponentTag
		readonly before: string
		readonly after: string
		readonly reason: string
	}> = []

	const issues: Array<{
		readonly code: "unrecognized_postcode" | "unrecognized_state" | "missing_secondary_range"
		readonly field: ComponentTag
		readonly message: string
	}> = []

	const record = (field: ComponentTag, before: string, after: string, reason: string): void => {
		if (after) {
			out[field] = after
		}

		if (before.trim() !== after) {
			changes.push({ field, before: before.trim(), after, reason })
		}
	}

	const code = countryCode.trim().toUpperCase()
	const hasSeparatePrefix = Boolean(components.street_prefix?.trim())
	const hasSeparateSuffix = Boolean(components.street_suffix?.trim())

	// Resolve state first so postcode padding and PR urbanization rules can read it.
	let resolvedState: USStateAbbreviation | null = null

	if (components.region?.trim()) {
		const rawRegion = components.region.trim()
		const stateCode = lookupUSState(rawRegion)
		const upper = cleanUSField(rawRegion)

		if (stateCode) {
			resolvedState = stateCode
			record("region", rawRegion, stateCode, "usps-pub28-state")
		} else if (MILITARY_STATE_CODES.has(upper)) {
			record("region", rawRegion, upper, "usps-pub28-state")
		} else {
			record("region", rawRegion, upper, "usps-pub28-casing")

			issues.push({
				code: "unrecognized_state",
				field: "region",
				message: `Unrecognized USPS state or territory code: "${rawRegion}"`,
			})
		}
	} else if (code === "PR") {
		resolvedState = "PR"
		out.region = "PR"
	}

	const isPuertoRico = code === "PR" || resolvedState === "PR"

	for (const [key, rawValue] of Object.entries(components)) {
		if (!rawValue?.trim()) continue

		const tag = key as ComponentTag

		if (tag === "region") continue

		switch (tag) {
			case "street_prefix": {
				const cleaned = cleanUSField(rawValue)
				const abbr = matchUSDirectionalToken(cleaned) ?? lookupDirectional(cleaned)?.abbreviation

				record(tag, rawValue, abbr ?? cleaned, abbr ? "usps-pub28-directional" : "usps-pub28-casing")

				break
			}

			case "street": {
				const standardized = standardizeUSStreet(rawValue, hasSeparatePrefix, hasSeparateSuffix)

				record(tag, rawValue, standardized, "usps-pub28-street")

				break
			}

			case "street_suffix": {
				const standardized = standardizeUSStreetSuffix(rawValue)

				record(tag, rawValue, standardized, "usps-pub28-suffix")

				break
			}

			case "unit": {
				const { value, missingRangeDesignator } = standardizeUSUnit(rawValue)

				record(tag, rawValue, value, "usps-pub28-unit")

				if (missingRangeDesignator) {
					issues.push({
						code: "missing_secondary_range",
						field: "unit",
						message: `USPS Pub 28 Appendix C2 designator "${missingRangeDesignator}" requires a secondary range identifier`,
					})
				}

				break
			}

			case "po_box": {
				const normalized = normalizePOBox(rawValue.trim())
				const cleaned = cleanUSField(normalized)

				record(tag, rawValue, cleaned, "usps-pub28-po-box")

				break
			}

			case "postcode": {
				const normalized = standardizeUSPostcode(rawValue, resolvedState)

				if (normalized) {
					record(tag, rawValue, normalized, "usps-pub28-zip")
				} else {
					const fallback = cleanUSField(rawValue)

					record(tag, rawValue, fallback, "usps-pub28-casing")

					issues.push({
						code: "unrecognized_postcode",
						field: "postcode",
						message: `Unrecognized USPS ZIP Code format: "${rawValue.trim()}"`,
					})
				}

				break
			}

			case "dependent_locality": {
				if (isPuertoRico) {
					record(tag, rawValue, standardizePRUrbanization(rawValue), "usps-pub28-pr-urb")
				} else {
					record(tag, rawValue, cleanUSField(rawValue), "usps-pub28-casing")
				}

				break
			}

			default: {
				record(tag, rawValue, cleanUSField(rawValue), "usps-pub28-casing")

				break
			}
		}
	}

	const layout = isPuertoRico ? PR_PUB28_LAYOUT : (US_PUB28_LAYOUT ?? ADDRESS_LAYOUTS["US"]!)

	return { components: out, layout, changes, issues }
}
