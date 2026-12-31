// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * AFNOR NF Z 10-011 / La Poste SP 8855 postal standardization rules.
 *
 * Text folds to uppercase ASCII with explicit `Œ -> OE` and `Æ -> AE` ligature expansion.
 * `CEDEX` prints at the end of line 6.
 *
 * Progressive La Poste abbreviations run when a line exceeds 38 characters.
 * Overflows beyond 38 characters or 6 lines are reported in `issues`.
 */

import { ADDRESS_LAYOUTS, layoutForCountry } from "#address/layouts"
import { renderAddress, type ComponentDict } from "#address/render"
import type { ComponentTag } from "#component"
import { isCedex } from "#fr/cedex"
import { normalizeCodePostal } from "#fr/code-postal"

/**
 * AFNOR NF Z 10-011 maximum characters per postal address line.
 */
const AFNOR_MAX_LINE_LENGTH = 38

/**
 * AFNOR NF Z 10-011 maximum lines in a postal address block.
 */
const AFNOR_MAX_LINES = 6

/**
 * Stage 1 La Poste / NF Z 10-011 street-type (voie) abbreviations for lines over 38 chars.
 */
const LA_POSTE_VOIE_ABBREVIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
	[/\bROND POINT\b/gu, "RPT"],
	[/\bBOULEVARD\b/gu, "BD"],
	[/\bLOTISSEMENT\b/gu, "LOT"],
	[/\bESPLANADE\b/gu, "ESP"],
	[/\bPROMENADE\b/gu, "PROM"],
	[/\bRESIDENCE\b/gu, "RES"],
	[/\bCARREFOUR\b/gu, "CAR"],
	[/\bCHAUSSEE\b/gu, "CHS"],
	[/\bFAUBOURG\b/gu, "FG"],
	[/\bTRAVERSE\b/gu, "TRA"],
	[/\bIMPASSE\b/gu, "IMP"],
	[/\bPASSAGE\b/gu, "PAS"],
	[/\bSENTIER\b/gu, "SEN"],
	[/\bDOMAINE\b/gu, "DOM"],
	[/\bGALERIE\b/gu, "GAL"],
	[/\bAVENUE\b/gu, "AV"],
	[/\bCHEMIN\b/gu, "CHE"],
	[/\bALLEES\b/gu, "ALL"],
	[/\bALLEE\b/gu, "ALL"],
	[/\bHAMEAU\b/gu, "HAM"],
	[/\bMONTEE\b/gu, "MTE"],
	[/\bSQUARE\b/gu, "SQ"],
	[/\bPLACE\b/gu, "PL"],
	[/\bROUTE\b/gu, "RTE"],
	[/\bCOURS\b/gu, "CRS"],
	[/\bVILLA\b/gu, "VLA"],
	[/\bQUAI\b/gu, "QU"],
	[/\bVOIE\b/gu, "V"],
	[/\bRUE\b/gu, "R"],
]

/**
 * Stage 2 La Poste / SP 8855 interior, building, and special-distribution abbreviations.
 */
const LA_POSTE_UNIT_ABBREVIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
	[/\bZONE INDUSTRIELLE\b/gu, "ZI"],
	[/\bZONE ARTISANALE\b/gu, "ZA"],
	[/\bZONE ACTIVITE\b/gu, "ZA"],
	[/\bBOITE POSTALE\b/gu, "BP"],
	[/\bAPPARTEMENT\b/gu, "APP"],
	[/\bBATIMENT\b/gu, "BAT"],
	[/\bESCALIER\b/gu, "ESC"],
	[/\bIMMEUBLE\b/gu, "IMM"],
	[/\bLOGEMENT\b/gu, "LOG"],
	[/\bPAVILLON\b/gu, "PAV"],
	[/\bCOULOIR\b/gu, "CL"],
	[/\bENTREE\b/gu, "ENT"],
	[/\bETAGE\b/gu, "ETG"],
	[/\bPORTE\b/gu, "PTE"],
]

/**
 * Stage 3 La Poste / NF Z 10-011 title, honorific, and saint-name abbreviations.
 */
const LA_POSTE_TITLE_ABBREVIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
	[/\bNOTRE DAME\b/gu, "ND"],
	[/\bMADEMOISELLE\b/gu, "MLLE"],
	[/\bMONSEIGNEUR\b/gu, "MGR"],
	[/\bCOMMANDANT\b/gu, "CDT"],
	[/\bPROFESSEUR\b/gu, "PR"],
	[/\bLIEUTENANT\b/gu, "LT"],
	[/\bPRESIDENT\b/gu, "PDT"],
	[/\bCAPITAINE\b/gu, "CAPT"],
	[/\bMONSIEUR\b/gu, "M"],
	[/\bMARECHAL\b/gu, "MAL"],
	[/\bCARDINAL\b/gu, "CDL"],
	[/\bGENERAL\b/gu, "GAL"],
	[/\bDOCTEUR\b/gu, "DR"],
	[/\bCOLONEL\b/gu, "COL"],
	[/\bSAINTES\b/gu, "STES"],
	[/\bMADAME\b/gu, "MME"],
	[/\bMAITRE\b/gu, "ME"],
	[/\bAMIRAL\b/gu, "AM"],
	[/\bSAINTE\b/gu, "STE"],
	[/\bSAINTS\b/gu, "STS"],
	[/\bSAINT\b/gu, "ST"],
	[/\bABBE\b/gu, "AB"],
]

/**
 * Stage 4 French linking words dropped left-to-right when a line still exceeds 38 chars.
 */
const FRENCH_LINKING_WORDS: ReadonlySet<string> = new Set([
	"DE",
	"DU",
	"DES",
	"D",
	"LA",
	"LE",
	"LES",
	"L",
	"AU",
	"AUX",
	"A",
	"EN",
	"SUR",
	"SOUS",
	"ET",
])

/**
 * Folds text to AFNOR NF Z 10-011 uppercase ASCII with explicit `Œ -> OE` and `Æ -> AE` ligature folding.
 */
export function foldAFNORLine(raw: string): string {
	return raw
		.replaceAll(/[Œœ]/gu, "OE")
		.replaceAll(/[Ææ]/gu, "AE")
		.replaceAll("ß", "SS")
		.normalize("NFD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toUpperCase()
		.replaceAll(/[^A-Z0-9\s]/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

/**
 * Applies progressive La Poste abbreviations to `line` until its length is at most 38 characters,
 * stopping immediately once within budget and never silently truncating remaining overflow.
 */
function abbreviateAFNORLine(line: string): string {
	if (line.length <= AFNOR_MAX_LINE_LENGTH) return line

	let current = line

	const stages = [LA_POSTE_VOIE_ABBREVIATIONS, LA_POSTE_UNIT_ABBREVIATIONS, LA_POSTE_TITLE_ABBREVIATIONS]

	for (const stage of stages) {
		for (const [pattern, replacement] of stage) {
			if (current.length <= AFNOR_MAX_LINE_LENGTH) return current

			const next = current.replace(pattern, replacement).replaceAll(/\s+/gu, " ").trim()

			if (next !== current) {
				current = next
			}
		}
	}

	if (current.length <= AFNOR_MAX_LINE_LENGTH) return current

	// Stage 4: Drop linking articles/prepositions left-to-right while keeping at least two tokens.
	const tokens = current.split(" ")

	for (let i = 0; i < tokens.length && tokens.join(" ").length > AFNOR_MAX_LINE_LENGTH; i++) {
		if (tokens.length <= 2) break

		if (FRENCH_LINKING_WORDS.has(tokens[i]!)) {
			tokens.splice(i, 1)
			i -= 1
		}
	}

	return tokens.join(" ")
}

/**
 * Normalizes a French `cedex` span to uppercase `"CEDEX"` or `"CEDEX NN"`.
 */
function normalizeAFNORCedex(raw: string): string {
	const folded = foldAFNORLine(raw)

	if (isCedex(folded)) return folded

	return folded
}

/**
 * Internal result of {@linkcode standardizeAFNOR}.
 */
export interface AFNORStandardizationResult {
	readonly components: ComponentDict
	readonly lines: readonly string[]
	readonly changes: ReadonlyArray<{
		readonly field: ComponentTag
		readonly before: string
		readonly after: string
		readonly reason: string
	}>
	readonly issues: ReadonlyArray<{
		readonly code: "line_length_exceeded" | "line_count_exceeded" | "unrecognized_postcode"
		readonly message: string
		readonly field?: ComponentTag
		readonly line?: number
		readonly maxLength?: number
		readonly actualLength?: number
		readonly maxLines?: number
		readonly actualLines?: number
	}>
}

/**
 * Applies AFNOR NF Z 10-011 / La Poste standardization rules to `components`.
 */
export function standardizeAFNOR(components: ComponentDict, countryCode: string): AFNORStandardizationResult {
	const out: ComponentDict = {}

	const changes: Array<{
		readonly field: ComponentTag
		readonly before: string
		readonly after: string
		readonly reason: string
	}> = []

	const issues: Array<{
		readonly code: "line_length_exceeded" | "line_count_exceeded" | "unrecognized_postcode"
		readonly message: string
		readonly field?: ComponentTag
		readonly line?: number
		readonly maxLength?: number
		readonly actualLength?: number
		readonly maxLines?: number
		readonly actualLines?: number
	}> = []

	const record = (field: ComponentTag, before: string, after: string, reason: string): void => {
		if (after) {
			out[field] = after
		}

		if (before.trim() !== after) {
			changes.push({ field, before: before.trim(), after, reason })
		}
	}

	for (const [key, rawValue] of Object.entries(components)) {
		if (!rawValue?.trim()) continue

		const tag = key as ComponentTag

		if (tag === "postcode") {
			const normalized = normalizeCodePostal(rawValue)

			if (normalized) {
				record(tag, rawValue, normalized, "afnor-nf-z-10-011-postcode")
			} else {
				const folded = foldAFNORLine(rawValue)

				record(tag, rawValue, folded, "afnor-nf-z-10-011-ascii")

				issues.push({
					code: "unrecognized_postcode",
					field: "postcode",
					message: `Unrecognized French five-digit code postal: "${rawValue.trim()}"`,
				})
			}

			continue
		}

		if (tag === "cedex") {
			record(tag, rawValue, normalizeAFNORCedex(rawValue), "afnor-nf-z-10-011-cedex")

			continue
		}

		record(tag, rawValue, foldAFNORLine(rawValue), "afnor-nf-z-10-011-ascii")
	}

	const code = countryCode.trim().toUpperCase()
	const layout = layoutForCountry(code) ?? ADDRESS_LAYOUTS["FR"]!
	const rendering = renderAddress(layout, out)

	// Split pieces into envelope lines so each line can be progressively abbreviated independently.
	const rawLines: string[] = []
	let currentParts: string[] = []

	for (const piece of rendering.pieces) {
		if (piece.tag === null && piece.text === "\n") {
			rawLines.push(currentParts.join("").replaceAll(/\s+/gu, " ").trim())
			currentParts = []

			continue
		}

		currentParts.push(piece.text)
	}

	if (currentParts.length) {
		rawLines.push(currentParts.join("").replaceAll(/\s+/gu, " ").trim())
	}

	const lines = rawLines.filter((line) => line.length > 0).map(abbreviateAFNORLine)

	if (lines.length > AFNOR_MAX_LINES) {
		issues.push({
			code: "line_count_exceeded",
			maxLines: AFNOR_MAX_LINES,
			actualLines: lines.length,
			message: `AFNOR NF Z 10-011 address exceeds ${AFNOR_MAX_LINES} lines (${lines.length} lines)`,
		})
	}

	for (const [index, line] of lines.entries()) {
		if (line.length > AFNOR_MAX_LINE_LENGTH) {
			issues.push({
				code: "line_length_exceeded",
				line: index + 1,
				maxLength: AFNOR_MAX_LINE_LENGTH,
				actualLength: line.length,
				message: `AFNOR NF Z 10-011 line ${index + 1} exceeds ${AFNOR_MAX_LINE_LENGTH} characters (${line.length} characters)`,
			})
		}
	}

	return { components: out, lines, changes, issues }
}
