// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic token-span alignment for assigning exact `CORRUPTION` head labels.
 */

import { segmentByteUnits, type ByteUnit } from "@mailwoman/neural/input/byte-units"
import { CorruptionClass, isCorruptionErrorClass } from "@mailwoman/neural/mwn1/corruption"

import {
	ABBREVIATION_CANONICAL,
	ABBREVIATION_SHORT_FORMS,
	CJK_OR_KANA_RE,
	DIRECTIONAL_TOKENS,
	FULLWIDTH_ALNUM_OR_DASH_RE,
	HALFWIDTH_KATAKANA_RE,
	LATIN_ONLY_RE,
	LATIN_PHONETIC_RULES,
	LETTER_RE,
	NON_LATIN_ORTHOGRAPHIC_SLIPS,
	OCR_POSTCODE_TOKEN_RE,
	POSTCODE_TOKEN_RE,
	THOROUGHFARE_SUFFIX_TOKENS,
} from "#tools/eval-harness/correction/error/supervision/tables"
import {
	classifyAddressScript,
	type ExpectedComponents,
	foldCorrectionInputText,
} from "#tools/eval-harness/correction/schema"
import { isForeignScriptForCountry } from "#tools/eval-harness/correction/sources/repo"

/**
 * Minimum token character count for a two-edit substitution to score as phonetic similarity.
 */
const MIN_ALIGN_TWO_EDIT_LEN = 4

/**
 * Minimum consonant-skeleton length required to treat two spellings as phonetically aligned.
 */
const MIN_ALIGN_SKELETON_LEN = 3

/**
 * Minimum token length before measuring edit-distance ratio for adjacent-suburb substitution.
 */
const MIN_SUBURB_EDIT_LEN = 3

/**
 * Minimum token length for a two-edit substitution to classify as phonetic or orthographic.
 */
const MIN_PHONETIC_TWO_EDIT_LEN = 5

/**
 * Minimum normalized edit distance ratio separating a suburb swap from a local spelling slip.
 */
const ADJACENT_SUBURB_EDIT_RATIO = 0.5

/**
 * Input to {@linkcode alignCorruptionTokenLabels}.
 */
export interface AlignCorruptionInput {
	readonly cleanAddress: string
	readonly corruptedAddress: string
	readonly country: string
	readonly script?: string
	readonly expectedComponents?: ExpectedComponents | null
	readonly isValidExonymOrTransliteration?: boolean
}

/**
 * One token-level alignment entry aligned 1-to-1 with {@linkcode segmentByteUnits}.
 */
export interface AlignedCorruptionToken {
	readonly index: number
	readonly text: string
	readonly start: number
	readonly end: number
	readonly label: CorruptionClass
	readonly alignedCleanText: string | null
}

/**
 * Complete deterministic token-span alignment result for one `(cleanAddress, corruptedAddress)` pair.
 */
export interface AlignedCorruptionResult {
	readonly cleanAddress: string
	readonly corruptedAddress: string
	readonly country: string
	readonly script: string
	readonly tokens: readonly AlignedCorruptionToken[]
	readonly labels: readonly CorruptionClass[]
	readonly errorClassesPresent: readonly CorruptionClass[]
	readonly hasError: boolean
}

function isAdjacentTransposition(a: string, b: string): boolean {
	const ca = [...a.toLowerCase()]
	const cb = [...b.toLowerCase()]

	if (ca.length !== cb.length || ca.length < 2) return false

	const diffs: number[] = []

	for (let i = 0; i < ca.length; i++) {
		if (ca[i] !== cb[i]) {
			diffs.push(i)
		}
	}

	return (
		diffs.length === 2 &&
		diffs[1] === diffs[0]! + 1 &&
		ca[diffs[0]!] === cb[diffs[1]!] &&
		ca[diffs[1]!] === cb[diffs[0]!]
	)
}

function damerauLevenshtein(left: string, right: string): number {
	const a = [...left.toLowerCase()]
	const b = [...right.toLowerCase()]
	const m = a.length
	const n = b.length

	if (m === 0) return n

	if (n === 0) return m

	const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))

	for (let i = 0; i <= m; i++) {
		dp[i]![0] = i
	}

	for (let j = 0; j <= n; j++) {
		dp[0]![j] = j
	}

	for (let i = 1; i <= m; i++) {
		for (let j = 1; j <= n; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1

			let best = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost)

			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				best = Math.min(best, dp[i - 2]![j - 2]! + 1)
			}

			dp[i]![j] = best
		}
	}

	return dp[m]![n]!
}

function consonantSkeleton(text: string): string {
	return foldCorrectionInputText(text)
		.replaceAll(/[aeiouy\s]/gu, "")
		.replaceAll(/(.)\1+/gu, "$1")
}

function isAbbreviationEquivalent(left: string, right: string): boolean {
	const a = ABBREVIATION_CANONICAL[left.toLowerCase()]
	const b = ABBREVIATION_CANONICAL[right.toLowerCase()]

	return a != null && b != null && a === b
}

function isOCRPostcodeMutation(clean: string, corrupted: string): boolean {
	if (!POSTCODE_TOKEN_RE.test(clean)) return false

	if (OCR_POSTCODE_TOKEN_RE.test(corrupted)) return true

	if (/^\d{4,6}$/u.test(clean) && /^\d{4,6}$/u.test(corrupted) && clean !== corrupted) return true

	return false
}

function isJapaneseSlipPair(clean: string, corrupted: string): boolean {
	if (HALFWIDTH_KATAKANA_RE.test(corrupted) && !HALFWIDTH_KATAKANA_RE.test(clean)) return true

	if (FULLWIDTH_ALNUM_OR_DASH_RE.test(corrupted) && !FULLWIDTH_ALNUM_OR_DASH_RE.test(clean)) return true

	if (CJK_OR_KANA_RE.test(clean) && CJK_OR_KANA_RE.test(corrupted) && clean !== corrupted) return true

	return false
}

function baselineValidLabel(
	unit: ByteUnit,
	country: string,
	script: string,
	isExonymOrTranslit: boolean
): CorruptionClass {
	if (LETTER_RE.test(unit.text) && !LATIN_ONLY_RE.test(unit.text)) {
		return CorruptionClass.ValidNonLatin
	}

	if (ABBREVIATION_SHORT_FORMS.has(unit.text.toLowerCase())) {
		return CorruptionClass.ValidAbbreviation
	}

	if ((isExonymOrTranslit || isForeignScriptForCountry(country, script)) && LETTER_RE.test(unit.text)) {
		return CorruptionClass.ValidExonym
	}

	return CorruptionClass.Clean
}

/**
 * Extracts folded byte-unit tokens for one component key from expected parsed components.
 */
export function extractExpectedTokenSet(components: ExpectedComponents | null | undefined, key: string): Set<string> {
	const out = new Set<string>()

	if (components == null) return out

	const raw = components[key]

	if (raw == null) return out

	const text = Array.isArray(raw) ? raw.join(" ") : raw

	for (const unit of segmentByteUnits(text)) {
		const folded = foldCorrectionInputText(unit.text)

		if (folded.length) {
			out.add(folded)
		}
	}

	return out
}

function substitutionCost(cleanText: string, corruptedText: string): number {
	if (cleanText === corruptedText) return 0

	if (cleanText.toLowerCase() === corruptedText.toLowerCase()) return 0.01

	if (isAbbreviationEquivalent(cleanText, corruptedText)) return 0.05

	if (foldCorrectionInputText(cleanText) === foldCorrectionInputText(corruptedText)) {
		if (HALFWIDTH_KATAKANA_RE.test(corruptedText) || FULLWIDTH_ALNUM_OR_DASH_RE.test(corruptedText)) {
			return 0.25
		}

		return 0.02
	}

	if (isAdjacentTransposition(cleanText, corruptedText)) return 0.3

	const dist = damerauLevenshtein(cleanText, corruptedText)

	if (dist === 1) return 0.4

	if (isOCRPostcodeMutation(cleanText, corruptedText)) return 0.45

	if (isJapaneseSlipPair(cleanText, corruptedText)) return 0.5

	const maxLen = Math.max([...cleanText].length, [...corruptedText].length)

	if (dist <= 2 && maxLen >= MIN_ALIGN_TWO_EDIT_LEN) return 0.65

	if (
		consonantSkeleton(cleanText).length >= MIN_ALIGN_SKELETON_LEN &&
		consonantSkeleton(cleanText) === consonantSkeleton(corruptedText)
	) {
		return 0.6
	}

	if (
		POSTCODE_TOKEN_RE.test(cleanText) &&
		(POSTCODE_TOKEN_RE.test(corruptedText) || OCR_POSTCODE_TOKEN_RE.test(corruptedText))
	) {
		return 0.7
	}

	if (LETTER_RE.test(cleanText) && LETTER_RE.test(corruptedText)) return 0.9

	return 1.25
}

type AlignOp =
	| { kind: "match" | "sub"; cleanIdx: number; corrIdx: number }
	| { kind: "del"; cleanIdx: number }
	| { kind: "ins"; corrIdx: number }

function alignUnitSequences(cleanUnits: readonly ByteUnit[], corrUnits: readonly ByteUnit[]): AlignOp[] {
	const m = cleanUnits.length
	const n = corrUnits.length
	const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
	const bt: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))

	for (let i = 1; i <= m; i++) {
		dp[i]![0] = i
		bt[i]![0] = 2
	}

	for (let j = 1; j <= n; j++) {
		dp[0]![j] = j
		bt[0]![j] = 3
	}

	for (let i = 1; i <= m; i++) {
		for (let j = 1; j <= n; j++) {
			const sub = dp[i - 1]![j - 1]! + substitutionCost(cleanUnits[i - 1]!.text, corrUnits[j - 1]!.text)
			const del = dp[i - 1]![j]! + 1
			const ins = dp[i]![j - 1]! + 1

			if (sub <= del && sub <= ins) {
				dp[i]![j] = sub
				bt[i]![j] = 1
			} else if (del <= ins) {
				dp[i]![j] = del
				bt[i]![j] = 2
			} else {
				dp[i]![j] = ins
				bt[i]![j] = 3
			}
		}
	}

	const ops: AlignOp[] = []
	let i = m
	let j = n

	while (i > 0 || j > 0) {
		const move = bt[i]![j]!

		if (move === 1) {
			const c = cleanUnits[i - 1]!.text
			const t = corrUnits[j - 1]!.text

			ops.push({ kind: c === t ? "match" : "sub", cleanIdx: i - 1, corrIdx: j - 1 })
			i -= 1
			j -= 1
		} else if (move === 2) {
			ops.push({ kind: "del", cleanIdx: i - 1 })
			i -= 1
		} else {
			ops.push({ kind: "ins", corrIdx: j - 1 })
			j -= 1
		}
	}

	ops.reverse()

	return ops
}

function classifySubstitution(params: {
	cleanText: string
	corrText: string
	cleanIdx: number
	cleanLen: number
	country: string
	script: string
	isExonymOrTranslit: boolean
	postcodeTokens: ReadonlySet<string>
	localityTokens: ReadonlySet<string>
	corrUnit: ByteUnit
}): CorruptionClass {
	const { cleanText, corrText } = params

	if (cleanText.toLowerCase() === corrText.toLowerCase()) {
		return baselineValidLabel(params.corrUnit, params.country, params.script, params.isExonymOrTranslit)
	}

	// Valid postal abbreviation pairs (such as Street and St) stay in valid_abbreviation.
	if (isAbbreviationEquivalent(cleanText, corrText)) {
		return CorruptionClass.ValidAbbreviation
	}

	if (params.isExonymOrTranslit) {
		return baselineValidLabel(params.corrUnit, params.country, params.script, true)
	}

	if (
		(HALFWIDTH_KATAKANA_RE.test(corrText) && !HALFWIDTH_KATAKANA_RE.test(cleanText)) ||
		(FULLWIDTH_ALNUM_OR_DASH_RE.test(corrText) && !FULLWIDTH_ALNUM_OR_DASH_RE.test(cleanText))
	) {
		return CorruptionClass.PhoneticOrOrthographic
	}

	const cleanFolded = foldCorrectionInputText(cleanText)
	const corrFolded = foldCorrectionInputText(corrText)

	if (cleanFolded.length && cleanFolded === corrFolded) {
		return baselineValidLabel(params.corrUnit, params.country, params.script, false)
	}

	if (
		params.postcodeTokens.has(cleanFolded) ||
		isOCRPostcodeMutation(cleanText, corrText) ||
		(POSTCODE_TOKEN_RE.test(cleanText) && (POSTCODE_TOKEN_RE.test(corrText) || OCR_POSTCODE_TOKEN_RE.test(corrText)))
	) {
		return CorruptionClass.WrongPostcode
	}

	if (isAdjacentTransposition(cleanText, corrText)) {
		return CorruptionClass.Transposition
	}

	if (isJapaneseSlipPair(cleanText, corrText)) {
		return CorruptionClass.PhoneticOrOrthographic
	}

	const dist = damerauLevenshtein(cleanText, corrText)
	const maxLen = Math.max([...cleanText].length, [...corrText].length)
	const inLocality = params.localityTokens.has(cleanFolded)
	const highEditRatio = maxLen >= MIN_SUBURB_EDIT_LEN && dist / maxLen >= ADJACENT_SUBURB_EDIT_RATIO

	if (inLocality && highEditRatio && LETTER_RE.test(corrText)) {
		return CorruptionClass.AdjacentSuburb
	}

	// Check phonetic rules, consonant skeletons, and non-Latin orthographic pairs.
	const sameSkeleton =
		consonantSkeleton(cleanText).length >= 2 && consonantSkeleton(cleanText) === consonantSkeleton(corrText)

	const isPhoneticRuleHit = LATIN_PHONETIC_RULES.some(
		([pattern, repl]) =>
			cleanText.toLowerCase().replace(pattern, repl) === corrText.toLowerCase() ||
			corrText.toLowerCase().replace(pattern, repl) === cleanText.toLowerCase()
	)

	const isNonLatinOrtho = NON_LATIN_ORTHOGRAPHIC_SLIPS.some(
		([from, to]) =>
			(cleanText.includes(from) && cleanText.replace(from, to) === corrText) ||
			(cleanText.includes(to) && cleanText.replace(to, from) === corrText)
	)

	if (isPhoneticRuleHit || isNonLatinOrtho) {
		return CorruptionClass.PhoneticOrOrthographic
	}

	if (dist === 1) {
		return CorruptionClass.TypoEdit1
	}

	if (sameSkeleton || (dist === 2 && maxLen >= MIN_PHONETIC_TWO_EDIT_LEN)) {
		return CorruptionClass.PhoneticOrOrthographic
	}

	if (
		LETTER_RE.test(cleanText) &&
		LETTER_RE.test(corrText) &&
		params.cleanIdx >= Math.floor(params.cleanLen / 2) &&
		highEditRatio
	) {
		return CorruptionClass.AdjacentSuburb
	}

	return CorruptionClass.MalformedOrAmbiguous
}

function findNearestCorruptedAnchor(
	ops: readonly AlignOp[],
	opIndex: number,
	corrUnits: readonly ByteUnit[]
): number | null {
	for (let offset = 1; offset < ops.length; offset++) {
		const left = opIndex - offset

		if (left >= 0) {
			const op = ops[left]!

			if (
				(op.kind === "match" || op.kind === "sub" || op.kind === "ins") &&
				LETTER_RE.test(corrUnits[op.corrIdx]!.text)
			) {
				return op.corrIdx
			}
		}

		const right = opIndex + offset

		if (right < ops.length) {
			const op = ops[right]!

			if (
				(op.kind === "match" || op.kind === "sub" || op.kind === "ins") &&
				LETTER_RE.test(corrUnits[op.corrIdx]!.text)
			) {
				return op.corrIdx
			}
		}
	}

	for (let offset = 1; offset < ops.length; offset++) {
		const left = opIndex - offset

		if (left >= 0) {
			const op = ops[left]!

			if (op.kind === "match" || op.kind === "sub" || op.kind === "ins") return op.corrIdx
		}

		const right = opIndex + offset

		if (right < ops.length) {
			const op = ops[right]!

			if (op.kind === "match" || op.kind === "sub" || op.kind === "ins") return op.corrIdx
		}
	}

	return null
}

/**
 * Programmatically aligns token spans between `cleanAddress` and `corruptedAddress`.
 *
 * Assigns exact {@linkcode CorruptionClass} labels to every segmented byte unit.
 * Preserves valid cross-script, exonym, and abbreviation inputs as non-error classes.
 */
export function alignCorruptionTokenLabels(input: AlignCorruptionInput): AlignedCorruptionResult {
	const cleanAddress = input.cleanAddress.trim()
	const corruptedAddress = input.corruptedAddress.trim()
	const country = input.country.trim().toUpperCase() || "ZZ"
	const script = input.script ?? classifyAddressScript(corruptedAddress)
	const isExonymOrTranslit = input.isValidExonymOrTransliteration === true

	const cleanUnits = segmentByteUnits(cleanAddress)
	const corrUnits = segmentByteUnits(corruptedAddress)

	const labels: CorruptionClass[] = corrUnits.map((unit) =>
		baselineValidLabel(unit, country, script, isExonymOrTranslit)
	)

	const alignedClean: Array<string | null> = corrUnits.map(() => null)

	if (!corrUnits.length) {
		return {
			cleanAddress,
			corruptedAddress,
			country,
			script,
			tokens: [],
			labels: [],
			errorClassesPresent: [],
			hasError: false,
		}
	}

	if (cleanAddress === corruptedAddress || !cleanUnits.length) {
		const tokens: AlignedCorruptionToken[] = corrUnits.map((unit, index) => ({
			index,
			text: unit.text,
			start: unit.start,
			end: unit.end,
			label: labels[index]!,
			alignedCleanText: cleanUnits[index]?.text ?? null,
		}))

		return {
			cleanAddress,
			corruptedAddress,
			country,
			script,
			tokens,
			labels,
			errorClassesPresent: [],
			hasError: false,
		}
	}

	const postcodeTokens = extractExpectedTokenSet(input.expectedComponents, "postcode")
	const localityTokens = extractExpectedTokenSet(input.expectedComponents, "locality")

	for (const dep of extractExpectedTokenSet(input.expectedComponents, "dependent_locality")) {
		localityTokens.add(dep)
	}

	const ops = alignUnitSequences(cleanUnits, corrUnits)

	// Pass 1: exact matches and substitutions.
	for (const op of ops) {
		if (op.kind === "match") {
			alignedClean[op.corrIdx] = cleanUnits[op.cleanIdx]!.text

			continue
		}

		if (op.kind === "sub") {
			const cleanText = cleanUnits[op.cleanIdx]!.text
			const corrUnit = corrUnits[op.corrIdx]!

			alignedClean[op.corrIdx] = cleanText

			labels[op.corrIdx] = classifySubstitution({
				cleanText,
				corrText: corrUnit.text,
				cleanIdx: op.cleanIdx,
				cleanLen: cleanUnits.length,
				country,
				script,
				isExonymOrTranslit,
				postcodeTokens,
				localityTokens,
				corrUnit,
			})
		}
	}

	// Pass 2: deletions (omitted suffix, omitted directional, merged tokens, omitted postcode).
	for (let opIdx = 0; opIdx < ops.length; opIdx++) {
		const op = ops[opIdx]!

		if (op.kind !== "del") continue

		const deletedText = cleanUnits[op.cleanIdx]!.text
		const deletedLower = deletedText.toLowerCase()
		const deletedFolded = foldCorrectionInputText(deletedText)

		// Pure punctuation omission such as dropping a comma is formatting and stays clean.
		if (!LETTER_RE.test(deletedText) && !/\d/u.test(deletedText)) continue

		const anchorIdx = findNearestCorruptedAnchor(ops, opIdx, corrUnits)

		if (anchorIdx == null) continue

		const anchorText = corrUnits[anchorIdx]!.text.toLowerCase()
		const anchorWasModified = alignedClean[anchorIdx] != null && alignedClean[anchorIdx]!.toLowerCase() !== anchorText

		if (
			anchorWasModified &&
			deletedLower.length >= 2 &&
			anchorText.length > deletedLower.length &&
			(anchorText.includes(deletedLower) || foldCorrectionInputText(anchorText).includes(deletedFolded))
		) {
			labels[anchorIdx] = CorruptionClass.MalformedOrAmbiguous

			continue
		}

		if (
			labels[anchorIdx] === CorruptionClass.PhoneticOrOrthographic ||
			labels[anchorIdx] === CorruptionClass.AdjacentSuburb ||
			labels[anchorIdx] === CorruptionClass.WrongPostcode
		) {
			continue
		}

		if (DIRECTIONAL_TOKENS.has(deletedLower)) {
			labels[anchorIdx] = CorruptionClass.OmittedDirectional
		} else if (THOROUGHFARE_SUFFIX_TOKENS.has(deletedLower)) {
			labels[anchorIdx] = CorruptionClass.OmittedSuffix
		} else if (postcodeTokens.has(deletedFolded) || POSTCODE_TOKEN_RE.test(deletedText)) {
			labels[anchorIdx] = CorruptionClass.WrongPostcode
		} else if (!isExonymOrTranslit) {
			labels[anchorIdx] = CorruptionClass.MalformedOrAmbiguous
		}
	}

	// Pass 3: inherit class across contiguous edit hunks, or flag malformed insertions.
	for (let opIdx = 0; opIdx < ops.length; opIdx++) {
		const op = ops[opIdx]!

		if (op.kind !== "ins") continue

		const corrUnit = corrUnits[op.corrIdx]!

		if (isExonymOrTranslit) continue

		let inherited: CorruptionClass | null = null

		for (let k = opIdx - 1; k >= 0; k--) {
			const candidate = ops[k]!

			if (candidate.kind === "match") break

			if (candidate.kind !== "del") {
				const cls = labels[candidate.corrIdx]!

				if (isCorruptionErrorClass(cls)) {
					inherited = cls

					break
				}
			}
		}

		if (inherited == null) {
			for (let k = opIdx + 1; k < ops.length; k++) {
				const candidate = ops[k]!

				if (candidate.kind === "match") break

				if (candidate.kind !== "del") {
					const cls = labels[candidate.corrIdx]!

					if (isCorruptionErrorClass(cls)) {
						inherited = cls

						break
					}
				}
			}
		}

		if (
			inherited === CorruptionClass.PhoneticOrOrthographic ||
			inherited === CorruptionClass.AdjacentSuburb ||
			inherited === CorruptionClass.WrongPostcode
		) {
			labels[op.corrIdx] = inherited

			continue
		}

		if (HALFWIDTH_KATAKANA_RE.test(corrUnit.text) || FULLWIDTH_ALNUM_OR_DASH_RE.test(corrUnit.text)) {
			labels[op.corrIdx] = CorruptionClass.PhoneticOrOrthographic

			continue
		}

		labels[op.corrIdx] = CorruptionClass.MalformedOrAmbiguous
	}

	const errorSet = new Set<CorruptionClass>()

	for (const label of labels) {
		if (isCorruptionErrorClass(label)) {
			errorSet.add(label)
		}
	}

	const tokens: AlignedCorruptionToken[] = corrUnits.map((unit, index) => ({
		index,
		text: unit.text,
		start: unit.start,
		end: unit.end,
		label: labels[index]!,
		alignedCleanText: alignedClean[index] ?? null,
	}))

	return {
		cleanAddress,
		corruptedAddress,
		country,
		script,
		tokens,
		labels,
		errorClassesPresent: [...errorSet].toSorted(),
		hasError: errorSet.size > 0,
	}
}
