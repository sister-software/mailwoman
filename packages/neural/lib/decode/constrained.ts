// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Constrained joint Viterbi scoring for candidate ranking.
 *
 * Masks cached parse emissions to candidate fields without extra forward passes.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import {
	expandSaintAbbreviation,
	foldArabicPersian,
	foldJapaneseVariants,
	foldLatinNonNFKD,
} from "@mailwoman/codex/names/script-folds"

import { viterbi, type ViterbiInput } from "#decode/viterbi"
import { STAGE2_BIO_LABELS } from "#labels"

const MASKED_EMISSION = -1e9
const MAX_MULTI_TOKEN_SPAN = 8
const SENTENCEPIECE_SPACE = "\u2581"
const ASCII_MAX_CODE = 0x7f
const ASCII_DIGIT_ZERO = 48
const ASCII_DIGIT_NINE = 57
const ASCII_LOWER_A = 97
const ASCII_LOWER_Z = 122

/**
 * Component tags eligible for constrained candidate-field matching.
 *
 * @public
 */
export const CONSTRAINED_CANDIDATE_FIELD_TAGS = [
	"house_number",
	"street",
	"unit",
	"building_name",
	"venue",
	"dependent_locality",
	"locality",
	"subregion",
	"region",
	"postcode",
	"country",
] as const satisfies readonly ComponentTag[]

/**
 * Structured candidate field values accepted by {@link scoreConstrainedCandidateDecode}.
 *
 * @public
 */
export type ConstrainedDecodeFields = Readonly<Partial<Record<ComponentTag, string | readonly string[]>>>

/**
 * Lightweight read-only handle to a neural parse's cached Viterbi objective and unconstrained score.
 *
 * Held per request for opt-in constrained candidate scoring and never serialized into public geocode JSON.
 *
 * @public
 */
export interface CachedViterbiDecodeState {
	readonly viterbiInput: ViterbiInput
	readonly labels: readonly string[]
	readonly unconstrainedScore: number
	readonly tokens: readonly string[]
}

/**
 * Inputs for {@link scoreConstrainedCandidateDecode}.
 *
 * @public
 */
export interface ConstrainedDecodeInput {
	/**
	 * Cached Viterbi objective computed during neural parsing.
	 *
	 * The scorer reads this matrix without mutating it.
	 */
	readonly viterbiInput: ViterbiInput
	/**
	 * Label vocabulary index-aligned with columns of `viterbiInput.emissions`.
	 *
	 * Defaults to `STAGE2_BIO_LABELS` when omitted.
	 */
	readonly labels?: readonly string[]
	/**
	 * Unconstrained Viterbi score of the parse.
	 */
	readonly unconstrainedScore: number
	/**
	 * Token or piece strings index-aligned with rows of `viterbiInput.emissions`.
	 */
	readonly tokens: readonly string[]
	/**
	 * Candidate's normalized or raw field values keyed by `ComponentTag`.
	 */
	readonly candidateFields: ConstrainedDecodeFields
}

/**
 * Result of {@link scoreConstrainedCandidateDecode}.
 *
 * @public
 */
export interface ConstrainedDecodeScore {
	readonly constrainedScore: number
	readonly unconstrainedScore: number
	/**
	 * `Math.min(0, constrainedScore - unconstrainedScore)`, clamped at `0` against floating-point noise.
	 */
	readonly gap: number
	/**
	 * Number of token positions constrained by at least one matching candidate field.
	 */
	readonly constrainedTokenCount: number
	/**
	 * Number of distinct candidate fields matched by at least one input token.
	 */
	readonly matchedFieldCount: number
}

/**
 * BIO tag families admitted when a candidate asserts a canonical field tag.
 *
 * Street spans in Stage 3 models use `street_prefix`, `street_prefix_particle`,
 * and `street_suffix` alongside `street`.
 * East Asian models split admin rungs into `prefecture`, `municipality`, and `district`.
 */
const CONSTRAINED_TAG_FAMILIES: Readonly<Partial<Record<ComponentTag, readonly ComponentTag[]>>> = {
	street: ["street", "street_prefix", "street_prefix_particle", "street_suffix"],
	region: ["region", "prefecture"],
	locality: ["locality", "municipality"],
	dependent_locality: ["dependent_locality", "district"],
}

interface PreparedCandidateField {
	readonly tag: ComponentTag
	readonly fullValues: ReadonlySet<string>
	readonly compactValues: ReadonlySet<string>
	readonly wordTokens: ReadonlySet<string>
	readonly matchIndividualWords: boolean
}

function isPureASCII(text: string): boolean {
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i)

		if (code > ASCII_MAX_CODE) return false
	}

	return true
}

function foldASCIIForConstrainedMatch(text: string): string {
	let lower = text.toLowerCase()

	if (lower.includes("st")) {
		lower = expandSaintAbbreviation(lower)
	}

	let out = ""
	let prevSpace = true

	for (let i = 0; i < lower.length; i++) {
		const c = lower.charCodeAt(i)
		const isAlnum = (c >= ASCII_DIGIT_ZERO && c <= ASCII_DIGIT_NINE) || (c >= ASCII_LOWER_A && c <= ASCII_LOWER_Z)

		if (isAlnum) {
			out += lower[i]!
			prevSpace = false
		} else if (!prevSpace) {
			out += " "
			prevSpace = true
		}
	}

	return prevSpace && out.length ? out.slice(0, -1) : out
}

function foldForConstrainedTokenMatch(text: string): string {
	if (isPureASCII(text)) {
		return foldASCIIForConstrainedMatch(text)
	}

	const cleaned = text.replaceAll(SENTENCEPIECE_SPACE, " ")

	if (isPureASCII(cleaned)) {
		return foldASCIIForConstrainedMatch(cleaned)
	}

	const expanded = expandSaintAbbreviation(cleaned.normalize("NFKC"))
	const folded = foldJapaneseVariants(foldArabicPersian(foldLatinNonNFKD(expanded)))

	return folded
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

function prepareCandidateFields(candidateFields: ConstrainedDecodeFields): PreparedCandidateField[] {
	const prepared: PreparedCandidateField[] = []

	for (const tag of CONSTRAINED_CANDIDATE_FIELD_TAGS) {
		const rawValue = candidateFields[tag]

		if (rawValue == null) continue

		const entries = typeof rawValue === "string" ? [rawValue] : rawValue
		const fullValues = new Set<string>()
		const compactValues = new Set<string>()
		const wordTokens = new Set<string>()

		for (const entry of entries) {
			const folded = foldForConstrainedTokenMatch(entry)

			if (!folded.length) continue

			fullValues.add(folded)

			const compact = folded.replaceAll(" ", "")

			if (compact.length) {
				compactValues.add(compact)
			}

			for (const word of folded.split(" ")) {
				if (word.length) {
					wordTokens.add(word)
				}
			}
		}

		if (!fullValues.size) continue

		// Multi-word country names such as "United States" or "New Zealand" match only as full phrases
		// so street or locality words like "United" or "New" do not force a country constraint.
		prepared.push({
			tag,
			fullValues,
			compactValues,
			wordTokens,
			matchIndividualWords: tag !== "country",
		})
	}

	return prepared
}

function labelIndicesForTag(tag: ComponentTag, labels: readonly string[], width: number): number[] {
	const family = CONSTRAINED_TAG_FAMILIES[tag] ?? [tag]
	const allowed = new Set<string>()

	for (const member of family) {
		allowed.add(`B-${member}`)
		allowed.add(`I-${member}`)
	}

	const indices: number[] = []
	const limit = Math.min(labels.length, width)

	for (let k = 0; k < limit; k++) {
		if (allowed.has(labels[k]!)) {
			indices.push(k)
		}
	}

	return indices
}

function addAllowedTag(
	allowedByToken: Array<Set<ComponentTag> | null>,
	matchedFields: Set<ComponentTag>,
	tokenIndex: number,
	tag: ComponentTag
): void {
	let set = allowedByToken[tokenIndex]

	if (!set) {
		set = new Set<ComponentTag>()
		allowedByToken[tokenIndex] = set
	}

	set.add(tag)
	matchedFields.add(tag)
}

function meanTagEmission(
	emissions: readonly (readonly number[])[],
	start: number,
	end: number,
	indices: readonly number[]
): number {
	let sum = 0

	for (let t = start; t <= end; t++) {
		const row = emissions[t]!
		let best = MASKED_EMISSION

		for (const idx of indices) {
			if (row[idx]! > best) {
				best = row[idx]!
			}
		}

		sum += best
	}

	return sum / (end - start + 1)
}

function selectBestSpan(
	emissions: readonly (readonly number[])[],
	spans: ReadonlyArray<readonly [number, number]>,
	indices: readonly number[]
): readonly [number, number] {
	if (spans.length === 1) return spans[0]!

	let bestSpan = spans[0]!
	let bestScore = meanTagEmission(emissions, bestSpan[0], bestSpan[1], indices)

	for (let i = 1; i < spans.length; i++) {
		const candidateSpan = spans[i]!
		const score = meanTagEmission(emissions, candidateSpan[0], candidateSpan[1], indices)

		if (score > bestScore) {
			bestScore = score
			bestSpan = candidateSpan
		}
	}

	return bestSpan
}

function collectFullPhraseMatches(
	seqLen: number,
	foldedTokens: readonly string[],
	compactTokens: readonly string[],
	startsWord: Uint8Array,
	activeFields: readonly PreparedCandidateField[]
): Map<ComponentTag, Array<readonly [number, number]>> {
	const fullMatchesByField = new Map<ComponentTag, Array<readonly [number, number]>>()
	const hasPostcodeField = activeFields.some((field) => field.tag === "postcode")

	const pushMatch = (tag: ComponentTag, start: number, end: number): void => {
		let list = fullMatchesByField.get(tag)

		if (!list) {
			list = []
			fullMatchesByField.set(tag, list)
		}

		list.push([start, end])
	}

	for (let start = 0; start < seqLen; start++) {
		const firstFolded = foldedTokens[start]!

		if (!firstFolded.length) continue

		const firstCompact = compactTokens[start]!

		for (const field of activeFields) {
			if (field.fullValues.has(firstFolded) || (firstCompact.length && field.compactValues.has(firstCompact))) {
				pushMatch(field.tag, start, start)
			}
		}

		const mayExpandSaint = firstFolded === "st" || firstFolded === "ste"
		let joinedSpaced = firstFolded
		let joinedCompact = firstCompact
		let compactContiguous = true
		const maxLen = Math.min(MAX_MULTI_TOKEN_SPAN, seqLen - start)

		for (let len = 2; len <= maxLen; len++) {
			const end = start + len - 1
			const pieceFolded = foldedTokens[end]!

			if (!pieceFolded.length) break

			joinedSpaced += ` ${pieceFolded}`

			if (startsWord[end] === 1) {
				compactContiguous = false
			} else if (compactContiguous) {
				joinedCompact += compactTokens[end]!
			}

			const expandedSpaced = mayExpandSaint ? expandSaintAbbreviation(joinedSpaced) : joinedSpaced
			const spacedCompact = hasPostcodeField ? expandedSpaced.replaceAll(" ", "") : ""

			for (const field of activeFields) {
				const compactHit = compactContiguous && joinedCompact.length > 0 && field.compactValues.has(joinedCompact)

				const phraseHit =
					field.fullValues.has(joinedSpaced) ||
					(mayExpandSaint && field.fullValues.has(expandedSpaced)) ||
					(field.tag === "postcode" && field.compactValues.has(spacedCompact))

				if (compactHit || phraseHit) {
					pushMatch(field.tag, start, end)
				}
			}
		}
	}

	return fullMatchesByField
}

function collectWordTokenSpans(
	seqLen: number,
	foldedTokens: readonly string[],
	compactTokens: readonly string[],
	startsWord: Uint8Array,
	field: PreparedCandidateField
): Map<string, Array<readonly [number, number]>> {
	const spansByWord = new Map<string, Array<readonly [number, number]>>()

	const recordWordSpan = (word: string, start: number, end: number): void => {
		let list = spansByWord.get(word)

		if (!list) {
			list = []
			spansByWord.set(word, list)
		}

		list.push([start, end])
	}

	for (let start = 0; start < seqLen; start++) {
		const folded = foldedTokens[start]!

		if (!folded.length) continue

		if (field.wordTokens.has(folded)) {
			recordWordSpan(folded, start, start)
		}

		let joinedCompact = compactTokens[start]!
		const maxLen = Math.min(MAX_MULTI_TOKEN_SPAN, seqLen - start)

		for (let len = 2; len <= maxLen; len++) {
			const end = start + len - 1

			if (startsWord[end] === 1 || !foldedTokens[end]!.length) break

			joinedCompact += compactTokens[end]!

			if (field.wordTokens.has(joinedCompact)) {
				recordWordSpan(joinedCompact, start, end)
			}
		}
	}

	return spansByWord
}

/**
 * Scores a candidate by running one constrained Viterbi pass over cached parse emissions.
 *
 * Tokens matching at least one candidate field are restricted to `B-<tag>` and `I-<tag>`
 * for the matching field tags by writing `-1e9` over disallowed cells on a scratch copy.
 * Tokens matching zero candidate fields remain unconstrained so stray punctuation,
 * apartment words, and unindexed modifiers do not collapse the path score.
 *
 * @public
 */
export function scoreConstrainedCandidateDecode(input: ConstrainedDecodeInput): ConstrainedDecodeScore {
	const { viterbiInput, unconstrainedScore, tokens, candidateFields } = input
	const labels = input.labels ?? STAGE2_BIO_LABELS
	const seqLen = Math.min(tokens.length, viterbiInput.emissions.length)

	if (seqLen === 0) {
		return {
			constrainedScore: unconstrainedScore,
			unconstrainedScore,
			gap: 0,
			constrainedTokenCount: 0,
			matchedFieldCount: 0,
		}
	}

	const preparedFields = prepareCandidateFields(candidateFields)

	if (!preparedFields.length) {
		return {
			constrainedScore: unconstrainedScore,
			unconstrainedScore,
			gap: 0,
			constrainedTokenCount: 0,
			matchedFieldCount: 0,
		}
	}

	const numLabels = viterbiInput.emissions[0]?.length ?? 0

	if (numLabels === 0) {
		return {
			constrainedScore: unconstrainedScore,
			unconstrainedScore,
			gap: 0,
			constrainedTokenCount: 0,
			matchedFieldCount: 0,
		}
	}

	const indicesByTag = new Map<ComponentTag, readonly number[]>()
	const activeFields: PreparedCandidateField[] = []

	for (const field of preparedFields) {
		const indices = labelIndicesForTag(field.tag, labels, numLabels)

		if (indices.length) {
			indicesByTag.set(field.tag, indices)
			activeFields.push(field)
		}
	}

	if (!activeFields.length) {
		return {
			constrainedScore: unconstrainedScore,
			unconstrainedScore,
			gap: 0,
			constrainedTokenCount: 0,
			matchedFieldCount: 0,
		}
	}

	const foldedTokens = new Array<string>(seqLen)
	const compactTokens = new Array<string>(seqLen)
	const startsWord = new Uint8Array(seqLen)

	for (let t = 0; t < seqLen; t++) {
		const raw = tokens[t]!
		startsWord[t] = raw.startsWith(SENTENCEPIECE_SPACE) ? 1 : 0
		const folded = foldForConstrainedTokenMatch(raw)
		foldedTokens[t] = folded
		compactTokens[t] = folded.replaceAll(" ", "")
	}

	const allowedByToken = new Array<Set<ComponentTag> | null>(seqLen).fill(null)
	const matchedFields = new Set<ComponentTag>()

	const fullMatchesByField = collectFullPhraseMatches(seqLen, foldedTokens, compactTokens, startsWord, activeFields)

	// Prefer the highest-emission full-phrase match when a field name repeats across spans.
	// Fall back to word-token matching only when no full-phrase occurrence matched the field.
	for (const field of activeFields) {
		const indices = indicesByTag.get(field.tag)!
		const fullSpans = fullMatchesByField.get(field.tag)

		if (fullSpans?.length) {
			const [bestStart, bestEnd] = selectBestSpan(viterbiInput.emissions, fullSpans, indices)

			for (let i = bestStart; i <= bestEnd; i++) {
				addAllowedTag(allowedByToken, matchedFields, i, field.tag)
			}

			continue
		}

		if (!field.matchIndividualWords) continue

		const spansByWord = collectWordTokenSpans(seqLen, foldedTokens, compactTokens, startsWord, field)

		for (const spans of spansByWord.values()) {
			const [bestStart, bestEnd] = selectBestSpan(viterbiInput.emissions, spans, indices)

			for (let i = bestStart; i <= bestEnd; i++) {
				addAllowedTag(allowedByToken, matchedFields, i, field.tag)
			}
		}
	}

	let constrainedTokenCount = 0

	for (let t = 0; t < seqLen; t++) {
		if (allowedByToken[t] != null) {
			constrainedTokenCount += 1
		}
	}

	if (constrainedTokenCount === 0) {
		return {
			constrainedScore: unconstrainedScore,
			unconstrainedScore,
			gap: 0,
			constrainedTokenCount: 0,
			matchedFieldCount: 0,
		}
	}

	const totalRows = viterbiInput.emissions.length
	const maskedEmissions = new Array<number[]>(totalRows)
	const allowedMask = new Uint8Array(numLabels)

	for (let t = 0; t < totalRows; t++) {
		const origRow = viterbiInput.emissions[t]!
		const allowedTags = t < seqLen ? allowedByToken[t] : null

		if (!allowedTags) {
			maskedEmissions[t] = origRow

			continue
		}

		allowedMask.fill(0)

		for (const tag of allowedTags) {
			const indices = indicesByTag.get(tag)

			if (!indices) continue

			for (const idx of indices) {
				allowedMask[idx] = 1
			}
		}

		const maskedRow = new Array<number>(numLabels)

		for (let k = 0; k < numLabels; k++) {
			maskedRow[k] = allowedMask[k] === 1 ? origRow[k]! : MASKED_EMISSION
		}

		maskedEmissions[t] = maskedRow
	}

	const constrainedScore = viterbi({
		...viterbiInput,
		emissions: maskedEmissions,
	}).score

	const rawGap = constrainedScore - unconstrainedScore
	const gap = Math.min(0, rawGap)

	return {
		constrainedScore,
		unconstrainedScore,
		gap: gap === 0 ? 0 : gap,
		constrainedTokenCount,
		matchedFieldCount: matchedFields.size,
	}
}
