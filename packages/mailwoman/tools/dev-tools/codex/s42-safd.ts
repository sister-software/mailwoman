// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure parser for `pdftotext -layout` text from public UPU S42 SAFD PDFs.
 *
 * Reads metadata, S42-to-national element mappings, and Section 3 address line structures
 * deterministically without running external commands or touching the filesystem.
 */

import type { S42LayoutRecord } from "@mailwoman/codex/address/layouts/s42"
import { TextSpliterator } from "spliterator"

const META_KEYS = [
	"S42 version",
	"PATDL version",
	"U-code version",
	"Mapping rules version",
	"Sample data version",
	"Tested by",
	"SAMPLE SIZE",
	"APPROVAL DATE",
	"LAST REVIEWED DATE",
	"LANGUAGES",
	"SCRIPTS",
	"REFERENCE DOCUMENT",
] as const

const BIDI_CONTROL_RE = /[\u202A-\u202E\u200E\u200F]/gu
const UCODE_RE = /\b(U\d{2}\.\d{2}\.\d{2}\.\d{2})\b/u
const SUBTEMPLATE_HEADER_RE = /^([a-z]{2,3})\s*,\s*([A-Za-z]{4})$/u
const INDENTED_CONTINUATION_RE = /^( {10,})(\S.*)$/u
const TWO_COLUMN_RE = /^(\S(?:.*?\S)?)( {2,})(\S.*)$/u
const TIGHT_CAPS_LINE_RE = /^([A-Z0-9][A-Z0-9_-]{8,}) ([a-z].*)$/u

const DANGLING_MODIFIER_RE =
	/\b(?:prec|succ|prim|sec|terti|lev|pos|part|del|serv|given|form|role|legal|org|supp|multi|intermediate|street|post)\s*$/iu

const DATE_VALUE_RE = /^\d{4}-\d{1,2}$/u
const POSTCODE_ELEMENT_RE = /^post ?code\b/iu

/**
 * Minimum leading-space indent in Section 2 that identifies a wrapped national-name continuation.
 */
const NATIONAL_CONTINUATION_INDENT = 20

/**
 * Maximum column offset from the modal right-column start when snapping a tight word boundary.
 */
const COLUMN_SNAP_TOLERANCE = 8

/**
 * Identity metadata for an input SAFD document.
 */
export interface SAFDDocumentIdentity {
	readonly iso2: string | null
	readonly iso3: string
	readonly filename: string
	readonly sha256: string
}

/**
 * Normalized header metadata read from the `METADATA` section of an SAFD.
 */
export interface SAFDMetadata {
	readonly s42Version: string | null
	readonly patdlVersion: string | null
	readonly approvedAt: string | null
	readonly reviewedAt: string | null
	readonly sampleSize: number
	readonly languages: string | null
	readonly scripts: string | null
	readonly testedBy: string | null
}

/**
 * One S42-to-national element mapping row from `MAPPING OF S42 ELEMENTS`.
 */
export interface SAFDElementMapping {
	readonly s42Name: string
	readonly ucode: string
	readonly national: string
}

/**
 * One token inside an SAFD Section 3 address line expression.
 */
export type SAFDLineToken =
	| { readonly kind: "element"; readonly name: string }
	| { readonly kind: "literal"; readonly value: string }

/**
 * One address line rule from `STRUCTURE OF ADDRESS LINES`.
 */
export interface SAFDLineStructure {
	readonly lineName: string
	readonly expression: string
	readonly tokens: readonly SAFDLineToken[]
}

/**
 * One `(language, script)` subtemplate in `STRUCTURE OF ADDRESS LINES`.
 */
export interface SAFDSubtemplate {
	readonly language: string
	readonly script: string
	readonly lines: readonly SAFDLineStructure[]
}

/**
 * Deterministic extraction record for one UPU S42 SAFD document.
 */
export interface ExtractedSAFD {
	readonly iso2: string | null
	readonly iso3: string
	readonly filename: string
	readonly sha256: string
	readonly metadata: SAFDMetadata
	readonly postcode: S42LayoutRecord["postcode"]
	readonly noMappings: boolean
	readonly mappings: readonly SAFDElementMapping[]
	readonly subtemplates: readonly SAFDSubtemplate[]
	readonly elements: readonly string[]
}

function stripBidiControls(text: string): string {
	return text.replaceAll(BIDI_CONTROL_RE, "")
}

function normalizeOptionalString(value: string | undefined): string | null {
	if (value == null) return null

	const trimmed = value.trim()

	return trimmed.length && trimmed !== "-" ? trimmed : null
}

function normalizeDateField(value: string | undefined): string | null {
	const normalized = normalizeOptionalString(value)

	if (!normalized) return null

	return DATE_VALUE_RE.test(normalized) ? normalized : null
}

function parseMetadataBlock(block: string): SAFDMetadata {
	const raw: Record<string, string> = {}
	let currentKey: string | null = null

	for (const rawLine of TextSpliterator.from(block)) {
		const line = stripBidiControls(rawLine.replaceAll("\f", ""))

		if (!line.trim()) continue

		let matched = false

		for (const key of META_KEYS) {
			if (line.startsWith(key) && (line.length === key.length || line[key.length] === " ")) {
				raw[key] = line.slice(key.length).trim()
				currentKey = key
				matched = true

				break
			}
		}

		if (!matched && currentKey && /^\s{5,}/u.test(line)) {
			const previous = raw[currentKey] ?? ""

			raw[currentKey] = previous ? `${previous} ${line.trim()}` : line.trim()
		}
	}

	const parsedSampleSize = Number.parseInt(raw["SAMPLE SIZE"] ?? "0", 10)

	return {
		s42Version: normalizeOptionalString(raw["S42 version"]),
		patdlVersion: normalizeOptionalString(raw["PATDL version"]),
		approvedAt: normalizeDateField(raw["APPROVAL DATE"]),
		reviewedAt: normalizeDateField(raw["LAST REVIEWED DATE"]),
		sampleSize: Number.isNaN(parsedSampleSize) ? 0 : parsedSampleSize,
		languages: normalizeOptionalString(raw.LANGUAGES),
		scripts: normalizeOptionalString(raw.SCRIPTS),
		testedBy: normalizeOptionalString(raw["Tested by"]),
	}
}

function parseMappingsBlock(block: string): {
	noMappings: boolean
	mappings: SAFDElementMapping[]
} {
	const mappings: Array<{ s42Name: string; ucode: string; national: string }> = []
	let noMappings = false
	let headerSeen = false

	for (const rawLine of TextSpliterator.from(block)) {
		const line = stripBidiControls(rawLine.replaceAll("\f", ""))
		const trimmed = line.trim()

		if (!trimmed) continue

		if (/^MAPPING OF S42 ELEMENTS/iu.test(trimmed)) continue

		if (/^S42 Element Name\s+Ucode/iu.test(trimmed)) {
			headerSeen = true

			continue
		}

		if (headerSeen && !mappings.length && !noMappings && /\bName\b/u.test(trimmed) && !/U\d{2}\./u.test(trimmed)) {
			continue
		}

		if (/^No Map{2,3}ings\b/iu.test(trimmed)) {
			noMappings = true

			continue
		}

		const match = UCODE_RE.exec(line)

		if (match?.index != null) {
			const ucode = match[1]!
			const s42Name = line.slice(0, match.index).trim()
			const national = line.slice(match.index + ucode.length).trim()

			mappings.push({ s42Name, ucode, national })

			continue
		}

		const last = mappings.at(-1)

		if (!last) continue

		const leadingSpaces = line.length - line.trimStart().length

		if (leadingSpaces >= NATIONAL_CONTINUATION_INDENT) {
			last.national = `${last.national} ${trimmed}`.trim()
		} else if (/^[a-z0-9 ]+$/iu.test(trimmed) && !line.includes("  ")) {
			last.s42Name = `${last.s42Name} ${trimmed}`.trim()
		}
	}

	return { noMappings, mappings }
}

function splitPages(block: string): string[][] {
	const pages: string[][] = []
	let cursor = 0

	while (cursor <= block.length) {
		const ff = block.indexOf("\f", cursor)
		const pageChunk = ff === -1 ? block.slice(cursor) : block.slice(cursor, ff)
		const lines: string[] = []

		for (const rawLine of TextSpliterator.from(pageChunk)) {
			lines.push(stripBidiControls(rawLine))
		}

		pages.push(lines)

		if (ff === -1) break

		cursor = ff + 1
	}

	return pages
}

function tokenizeLineExpression(expression: string): SAFDLineToken[] {
	const parts: string[] = []
	let current = ""
	let inQuote = false

	for (const ch of expression) {
		if (ch === "'") {
			inQuote = !inQuote
			current += ch
		} else if (ch === "&" && !inQuote) {
			const trimmed = current.trim()

			if (trimmed) {
				parts.push(trimmed)
			}

			current = ""
		} else {
			current += ch
		}
	}

	const last = current.trim()

	if (last) {
		parts.push(last)
	}

	return parts.map((part) => {
		if (part.startsWith("'") && part.endsWith("'") && part.length >= 2) {
			return { kind: "literal", value: part.slice(1, -1) }
		}

		return { kind: "element", name: part.replaceAll(/\s+/gu, " ") }
	})
}

function detectRightColumnStart(lines: readonly string[]): number {
	const counts = new Map<number, number>()

	for (const line of lines) {
		const trimmed = line.trim()

		if (!trimmed) continue

		if (/^STRUCTURE OF ADDRESS LINES/iu.test(trimmed)) continue

		if (SUBTEMPLATE_HEADER_RE.test(trimmed)) continue

		const indented = INDENTED_CONTINUATION_RE.exec(line)

		if (indented) {
			const col = indented[1]!.length

			counts.set(col, (counts.get(col) ?? 0) + 2)
		}

		const twoCol = TWO_COLUMN_RE.exec(line)

		if (twoCol) {
			const col = twoCol[1]!.length + twoCol[2]!.length

			counts.set(col, (counts.get(col) ?? 0) + 1)
		}
	}

	if (!counts.size) return 25

	return [...counts.entries()].toSorted((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0]
}

function parseStructureBlock(block: string): SAFDSubtemplate[] {
	const pages = splitPages(block)

	const subtemplates: Array<{
		language: string
		script: string
		lines: Array<{ lineName: string; expression: string }>
	}> = []

	let currentSub: {
		language: string
		script: string
		lines: Array<{ lineName: string; expression: string }>
	} | null = null

	for (const pageLines of pages) {
		const splitCol = detectRightColumnStart(pageLines)

		for (const line of pageLines) {
			const trimmed = line.trim()

			if (!trimmed) continue

			if (/^STRUCTURE OF ADDRESS LINES/iu.test(trimmed)) continue

			const header = SUBTEMPLATE_HEADER_RE.exec(trimmed)

			if (header) {
				const language = header[1]!
				const script = header[2]!

				if (currentSub && currentSub.language === language && currentSub.script === script) {
					continue
				}

				currentSub = { language, script, lines: [] }
				subtemplates.push(currentSub)

				continue
			}

			if (!currentSub) {
				currentSub = { language: "unknown", script: "unknown", lines: [] }
				subtemplates.push(currentSub)
			}

			let left: string
			let right = ""
			const tightCaps = TIGHT_CAPS_LINE_RE.exec(line)

			if (
				tightCaps &&
				tightCaps[1]!.length + 1 <= splitCol + 2 &&
				tightCaps[1]!.length + 1 >= splitCol - COLUMN_SNAP_TOLERANCE
			) {
				left = tightCaps[1]!.trim()
				right = tightCaps[2]!.trim()
			} else if (line.length <= splitCol) {
				left = trimmed
			} else {
				let splitIndex = splitCol

				if (splitIndex > 0 && line[splitIndex - 1] !== " " && line[splitIndex] !== " ") {
					const spaceLeft = line.lastIndexOf(" ", splitIndex)
					const spaceRight = line.indexOf(" ", splitIndex)

					if (
						spaceLeft > 0 &&
						splitIndex - spaceLeft <= COLUMN_SNAP_TOLERANCE &&
						spaceLeft >= splitCol - COLUMN_SNAP_TOLERANCE
					) {
						splitIndex = spaceLeft + 1
					} else if (spaceRight !== -1 && spaceRight - splitIndex <= COLUMN_SNAP_TOLERANCE) {
						splitIndex = spaceRight + 1
					}
				}

				left = line.slice(0, splitIndex).trim()
				right = line.slice(splitIndex).trim()
			}

			const previous = currentSub.lines.at(-1)

			const wrapsBothColumns =
				Boolean(left && right && previous) &&
				(previous!.lineName.endsWith("-") || DANGLING_MODIFIER_RE.test(previous!.expression))

			if (wrapsBothColumns && previous) {
				const separator = previous.lineName.endsWith("-") ? "" : " "

				previous.lineName = `${previous.lineName}${separator}${left}`
				previous.expression = `${previous.expression} ${right}`
			} else if (left && right) {
				currentSub.lines.push({ lineName: left, expression: right })
			} else if (!left && right && previous) {
				previous.expression = `${previous.expression} ${right}`
			} else if (left && !right && previous) {
				const separator = previous.lineName.endsWith("-") ? "" : " "

				previous.lineName = `${previous.lineName}${separator}${left}`
			}
		}
	}

	return subtemplates.map((sub) => ({
		language: sub.language,
		script: sub.script,
		lines: sub.lines.map((line) => ({
			lineName: line.lineName,
			expression: line.expression,
			tokens: tokenizeLineExpression(line.expression),
		})),
	}))
}

function isPostcodeToken(name: string): boolean {
	return POSTCODE_ELEMENT_RE.test(name)
}

function isLocalityLineElement(name: string): boolean {
	const lowered = name.toLowerCase()

	return (
		lowered === "town" ||
		lowered === "del serv qualifier" ||
		lowered === "delivery service qualifier" ||
		lowered.startsWith("region")
	)
}

function inferPostcodePlacement(subtemplates: readonly SAFDSubtemplate[]): S42LayoutRecord["postcode"] {
	const primary = subtemplates[0]

	if (!primary) return "absent"

	// Check same-line postcode placement first, preferring non-Arabic fallback lines when both exist.
	const sameLinePositions: Array<{ postcodeIndex: number; localityIndex: number; isArabicBranch: boolean }> = []
	let firstPostcodeLine = -1
	let firstTownLine = -1
	let firstRegionLine = -1

	for (const [lineIndex, line] of primary.lines.entries()) {
		const elementNames = line.tokens.filter((token) => token.kind === "element").map((token) => token.name)
		const postcodeIndex = elementNames.findIndex(isPostcodeToken)

		if (postcodeIndex !== -1 && firstPostcodeLine === -1) {
			firstPostcodeLine = lineIndex
		}

		if (firstTownLine === -1 && elementNames.some((name) => name.toLowerCase() === "town")) {
			firstTownLine = lineIndex
		}

		if (firstRegionLine === -1 && elementNames.some((name) => name.toLowerCase().startsWith("region"))) {
			firstRegionLine = lineIndex
		}

		if (postcodeIndex === -1) continue

		const localityIndex = elementNames.findIndex(isLocalityLineElement)

		if (localityIndex !== -1) {
			sameLinePositions.push({
				postcodeIndex,
				localityIndex,
				isArabicBranch: /\bar\b/iu.test(line.lineName),
			})
		}
	}

	if (firstPostcodeLine === -1) return "absent"

	const preferredSameLine = sameLinePositions.find((entry) => !entry.isArabicBranch) ?? sameLinePositions[0]

	if (preferredSameLine) {
		return preferredSameLine.postcodeIndex < preferredSameLine.localityIndex ? "before-locality" : "after-locality"
	}

	const localityLine = firstTownLine !== -1 ? firstTownLine : firstRegionLine

	if (localityLine === -1) return "after-locality"

	return firstPostcodeLine < localityLine ? "before-locality" : "after-locality"
}

/**
 * Parses `pdftotext -layout` text from one UPU S42 SAFD into structured metadata.
 *
 * @throws When any of the four SAFD section headers (`METADATA`, `MAPPING OF S42 ELEMENTS`,
 * `STRUCTURE OF ADDRESS LINES`, `ADDRESS EXAMPLES:`) is absent.
 */
export function parseSAFDText(text: string, identity: SAFDDocumentIdentity): ExtractedSAFD {
	const metadataIndex = text.indexOf("METADATA")
	const mappingIndex = text.indexOf("MAPPING OF S42 ELEMENTS")
	const structureIndex = text.indexOf("STRUCTURE OF ADDRESS LINES")
	const examplesIndex = text.indexOf("ADDRESS EXAMPLES:")

	if (metadataIndex === -1 || mappingIndex === -1 || structureIndex === -1 || examplesIndex === -1) {
		throw new Error(
			`SAFD ${identity.filename} is missing a required section header ` +
				`(METADATA=${metadataIndex}, MAPPING=${mappingIndex}, STRUCTURE=${structureIndex}, EXAMPLES=${examplesIndex})`
		)
	}

	const metadata = parseMetadataBlock(text.slice(metadataIndex + "METADATA".length, mappingIndex))
	const { noMappings, mappings } = parseMappingsBlock(text.slice(mappingIndex, structureIndex))
	const subtemplates = parseStructureBlock(text.slice(structureIndex, examplesIndex))
	const postcode = inferPostcodePlacement(subtemplates)

	const elementSet = new Set<string>()

	for (const mapping of mappings) {
		if (mapping.s42Name) {
			elementSet.add(mapping.s42Name)
		}
	}

	for (const sub of subtemplates) {
		for (const line of sub.lines) {
			for (const token of line.tokens) {
				if (token.kind === "element") {
					elementSet.add(token.name)
				}
			}
		}
	}

	return {
		iso2: identity.iso2,
		iso3: identity.iso3,
		filename: identity.filename,
		sha256: identity.sha256,
		metadata,
		postcode,
		noMappings,
		mappings,
		subtemplates,
		elements: [...elementSet].toSorted(),
	}
}
